import type { ModelMessage } from 'ai';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbStories from '#lib/db/stories.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import * as dbMessages from '#lib/db/messages.ts';
import * as dbDirectorNotes from '#lib/db/director-notes.ts';
import { getProfilesAtScene, type CharacterProfileEntity } from '#lib/db/character-profiles.ts';
import type {
	ReliveCompiledOutput,
	ReliveOriginalScene,
	ReliveSessionRecord,
	ReliveSessionStatus,
	ReliveTurn,
} from '#lib/db/relive-sessions.ts';
import { traceActLineChain } from '#lib/db/acts.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/ensure-world-file.ts';
import { readActPlotIfExists } from '#lib/ai/act-plot/index.ts';
import { loadActLineMessagesFromDB } from '#lib/ai/chat/persistence.ts';
import { resolveSummariesSnapshot } from '#lib/ai/pipeline/summarization-point.ts';
import { buildScenesSections } from '#lib/ai/pipeline/scenes-builder.ts';
import { formatCharacterProfilesSection } from '#lib/definitions/pipeline-sections.ts';
import { playerResponseHeader } from '#lib/definitions/common-headers.ts';
import { reliveCompilePromptLoader } from '#lib/fs/prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { setActiveLocale } from '#lib/fs/prompt-loader.ts';
import { isDirectorModeEnabled, settings } from '#lib/stores/settings.svelte.ts';
import { log } from '#lib/logging/logger.ts';
import { applyReliveToLatestScene } from '#lib/ai/chat.svelte.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { ReliveReconciliationPayload } from '#lib/ai/pipeline/types.ts';
import { t } from '#lib/i18n/index.ts';
import { isAbortLikeError } from '#lib/utils/async.ts';
import { getUserFacingErrorMessage } from '#lib/utils/error-handling.ts';
import {
	buildReliveInitialMessages,
	buildReliveTurnDirectorNoteMessage,
	resolveRelivePromptHeaders,
	type RelivePreviousActSummary,
} from './relive-context.ts';
import { buildReliveActiveTools, buildReliveCompileTools } from './relive-tools.ts';
import { createToolResultMessage, runReliveCompile, runReliveTurn } from './relive-stream.ts';
import { getIsActLineEligibleForRelive } from './relive-eligibility.ts';

export { getIsActLineEligibleForRelive };

export interface StartReliveSessionParams {
	actLineId: string;
	storyId: string;
	message: UIMessage;
	quotedExcerpt?: string | null;
}

let isActive = $state(false);
let actLineId = $state<string | null>(null);
let storyId = $state<string | null>(null);
let targetMessageId = $state<string | null>(null);
let originalScene = $state<ReliveOriginalScene | null>(null);
let quotedExcerpt = $state<string | null>(null);
let status = $state<ReliveSessionStatus>('active');
let turns = $state<ReliveTurn[]>([]);
let isStreaming = $state(false);
let streamingText = $state('');
let streamingReasoning = $state('');
let error = $state<string | null>(null);
let compiledOutput = $state<ReliveCompiledOutput | null>(null);
let inputDraft = $state('');
let turnDirectorNote = $state('');
let pausedSession = $state<ReliveSessionRecord | null>(null);
let pausedSessionActId: string | null = null;

let modelMessages: ModelMessage[] = [];
let modelMessageCountBeforeCompile: number | null = null;
let lastCompileEarly = false;
let createdAt = 0;
let updatedAt = 0;
let abortController: AbortController | null = null;
let sessionGeneration = 0;
let currentActId = '';
let storyName: string | null = null;
let currentSceneNumber: number | null = null;
let pausedSessionSyncId = 0;

// --- Getters ---

export function getIsReliveActive(): boolean {
	return isActive;
}
export function getReliveActLineId(): string | null {
	return actLineId;
}
export function getReliveStoryId(): string | null {
	return storyId;
}
export function getReliveTargetMessageId(): string | null {
	return targetMessageId;
}
export function getReliveOriginalScene(): ReliveOriginalScene | null {
	return originalScene;
}
export function getReliveQuotedExcerpt(): string | null {
	return quotedExcerpt;
}
export function getReliveStatus(): ReliveSessionStatus {
	return status;
}
export function getReliveTurns(): ReliveTurn[] {
	return turns;
}
export function getIsReliveStreaming(): boolean {
	return isStreaming;
}
export function getReliveStreamingText(): string {
	return streamingText;
}
export function getReliveStreamingReasoning(): string {
	return streamingReasoning;
}
export function getReliveError(): string | null {
	return error;
}
export function getReliveCompiledOutput(): ReliveCompiledOutput | null {
	return compiledOutput;
}
export function getReliveInputDraft(): string {
	return inputDraft;
}
export function setReliveInputDraft(value: string): void {
	inputDraft = value;
}
export function getReliveTurnDirectorNote(): string {
	return turnDirectorNote;
}
export function setReliveTurnDirectorNote(value: string): void {
	turnDirectorNote = value;
}
export function clearReliveTurnDirectorNote(): void {
	turnDirectorNote = '';
}
export function getPausedReliveSession(): ReliveSessionRecord | null {
	return pausedSession;
}

export function getCanSubmitReliveResponse(): boolean {
	const lastTurn = turns[turns.length - 1];
	return status === 'active' && !isStreaming && lastTurn?.role === 'narrator' && Boolean(lastTurn?.toolCallId);
}

export function getReliveCurrentChoices(): string[] {
	if (status !== 'active' || isStreaming) return [];
	const lastTurn = turns[turns.length - 1];
	if (!lastTurn || lastTurn.role !== 'narrator' || lastTurn.endingOutcome) return [];
	return lastTurn.choices ? [...lastTurn.choices] : [];
}

export function getCanFinishReliveEarly(): boolean {
	if (status !== 'active' || isStreaming) return false;
	return turns.some((turn) => turn.role === 'narrator');
}

export function getCanCompileFinishedRelive(): boolean {
	if (status !== 'active' || isStreaming) return false;
	for (let i = turns.length - 1; i >= 0; i--) {
		if (turns[i].role === 'narrator') return Boolean(turns[i].endingOutcome);
	}
	return false;
}

export function getCanManageLastReliveTurn(): boolean {
	return status === 'active' && !isStreaming && turns.length > 0;
}

// --- Internal helpers ---

function clonePlain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export function shuffleChoices(choices: readonly string[], random: () => number = Math.random): string[] {
	const shuffled = [...choices];
	for (let i = shuffled.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
	}
	return shuffled;
}

function canBuildSessionRecord(): boolean {
	return Boolean(actLineId && storyId && targetMessageId && originalScene);
}

function buildSessionRecord(): ReliveSessionRecord {
	return {
		actLineId: actLineId as string,
		storyId: storyId as string,
		targetMessageId: targetMessageId as string,
		quotedExcerpt,
		originalScene: clonePlain(originalScene as ReliveOriginalScene),
		status,
		modelMessages: clonePlain(modelMessages),
		turns: clonePlain(turns),
		compiledOutput: compiledOutput ? clonePlain(compiledOutput) : null,
		createdAt,
		updatedAt,
	};
}

async function persistSession(): Promise<void> {
	if (!canBuildSessionRecord()) return;
	updatedAt = Date.now();
	await dbReliveSessions.upsertReliveSession(buildSessionRecord());
}

function abortLiveStream(): void {
	const controller = abortController;
	abortController = null;
	if (controller) {
		try {
			controller.abort();
		} catch {
			// ignore already-aborted controllers
		}
	}
	isStreaming = false;
	streamingText = '';
	streamingReasoning = '';
}

function clearPausedSession(): void {
	pausedSession = null;
	pausedSessionActId = null;
}

function resetActiveSessionState(): void {
	pausedSessionSyncId += 1;
	sessionGeneration += 1;
	abortLiveStream();
	isActive = false;
	actLineId = null;
	storyId = null;
	targetMessageId = null;
	originalScene = null;
	quotedExcerpt = null;
	status = 'active';
	turns = [];
	isStreaming = false;
	streamingText = '';
	streamingReasoning = '';
	error = null;
	compiledOutput = null;
	inputDraft = '';
	turnDirectorNote = '';
	modelMessages = [];
	modelMessageCountBeforeCompile = null;
	lastCompileEarly = false;
	createdAt = 0;
	updatedAt = 0;
	currentActId = '';
	storyName = null;
	currentSceneNumber = null;
}

export function clearReliveStateForDeletedTarget(target: { type: 'story' | 'act' | 'actLine'; id: string }): void {
	const matchesPaused =
		pausedSession !== null &&
		((target.type === 'actLine' && pausedSession.actLineId === target.id) ||
			(target.type === 'story' && pausedSession.storyId === target.id) ||
			(target.type === 'act' && pausedSessionActId === target.id));
	if (matchesPaused) clearPausedSession();
	if (!isActive) return;
	const matchesActive =
		(target.type === 'story' && storyId === target.id) ||
		(target.type === 'act' && currentActId === target.id) ||
		(target.type === 'actLine' && actLineId === target.id);
	if (matchesActive) resetActiveSessionState();
}

dbReliveSessions.onReliveSessionDeleted((target) => {
	if (target.type === 'actLine') {
		if (pausedSession?.actLineId === target.id) clearPausedSession();
		return;
	}
	clearReliveStateForDeletedTarget(target);
});

function getSystemMessage(): ModelMessage | null {
	const first = modelMessages[0];
	return first && first.role === 'system' ? first : null;
}

function getSystemPrompt(): string {
	const first = modelMessages[0];
	return first && first.role === 'system' && typeof first.content === 'string' ? first.content : '';
}

function getConversationMessages(): ModelMessage[] {
	const first = modelMessages[0];
	return first && first.role === 'system' ? modelMessages.slice(1) : [...modelMessages];
}

function appendMissingToolResults(messages: ModelMessage[], output: string): ModelMessage[] {
	let assistantIdx = messages.length - 1;
	while (assistantIdx >= 0 && messages[assistantIdx].role === 'tool') assistantIdx--;
	if (assistantIdx < 0) return messages;
	const assistant = messages[assistantIdx];
	if (assistant.role !== 'assistant' || typeof assistant.content === 'string' || !Array.isArray(assistant.content)) return messages;

	const answeredCallIds: string[] = [];
	for (let i = assistantIdx + 1; i < messages.length; i++) {
		const message = messages[i];
		if (message.role !== 'tool' || typeof message.content === 'string' || !Array.isArray(message.content)) continue;
		for (const part of message.content as unknown as Array<Record<string, unknown>>) {
			if (part?.type === 'tool-result' && typeof part.toolCallId === 'string') answeredCallIds.push(part.toolCallId);
		}
	}

	const content = assistant.content as unknown as Array<Record<string, unknown>>;
	const toolCalls = content.filter(
		(part) =>
			part?.type === 'tool-call' &&
			typeof part.toolCallId === 'string' &&
			typeof part.toolName === 'string' &&
			!answeredCallIds.includes(part.toolCallId)
	);
	if (toolCalls.length === 0) return messages;
	return [...messages, ...toolCalls.map((call) => createToolResultMessage(call.toolCallId as string, call.toolName as string, output))];
}

async function buildCompileInstruction(early: boolean): Promise<string> {
	let compilePrompt = '';
	const loadDefault = async () => {
		if (compilePrompt) return;
		try {
			compilePrompt = await reliveCompilePromptLoader.loadDefault();
		} catch (err) {
			await log.warn('relive', `Failed to load relive compile prompt default: ${err}`);
		}
	};
	if (storyId && storyName) {
		try {
			compilePrompt = await reliveCompilePromptLoader.loadByStory(storyId, storyName);
		} catch (err) {
			await log.warn('relive', `Failed to load story relive compile prompt: ${err}`);
		}
	}
	await loadDefault();
	const instruction = ls(early ? 'relive.compile.instructions.finishEarly' : 'relive.compile.instructions.afterEnding');
	const resolvedPrompt = resolveRelivePromptHeaders(compilePrompt);
	return [resolvedPrompt.trim(), instruction.trim()].filter(Boolean).join('\n\n');
}

function resolveCompileBoundary(): number {
	if (
		modelMessageCountBeforeCompile !== null &&
		modelMessageCountBeforeCompile >= 0 &&
		modelMessageCountBeforeCompile <= modelMessages.length
	) {
		return modelMessageCountBeforeCompile;
	}
	const lastTurn = turns[turns.length - 1];
	if (lastTurn?.role === 'player') {
		return Math.min(lastTurn.modelMessageCountBeforeTurn + 1, modelMessages.length);
	}
	for (let i = modelMessages.length - 1; i >= 0; i--) {
		const message = modelMessages[i];
		if (message.role !== 'assistant' || typeof message.content === 'string' || !Array.isArray(message.content)) continue;
		const content = message.content as unknown as Array<Record<string, unknown>>;
		const hasActiveToolCall = content.some(
			(part) => part?.type === 'tool-call' && (part.toolName === 'present_turn' || part.toolName === 'finish_relive')
		);
		if (!hasActiveToolCall) continue;
		const nonTerminatingCallIds: string[] = [];
		for (const part of content) {
			if (
				part?.type === 'tool-call' &&
				typeof part.toolCallId === 'string' &&
				part.toolName !== 'present_turn' &&
				part.toolName !== 'finish_relive'
			) {
				nonTerminatingCallIds.push(part.toolCallId);
			}
		}
		let boundary = i + 1;
		while (boundary < modelMessages.length) {
			const next = modelMessages[boundary];
			if (next.role !== 'tool' || typeof next.content === 'string' || !Array.isArray(next.content)) break;
			const matchesNonTerminatingCall = (next.content as unknown as Array<Record<string, unknown>>).some(
				(part) => part?.type === 'tool-result' && typeof part.toolCallId === 'string' && nonTerminatingCallIds.includes(part.toolCallId)
			);
			if (!matchesNonTerminatingCall) break;
			boundary++;
		}
		return boundary;
	}
	return modelMessages.length;
}

async function loadStoryContext(storyIdValue: string): Promise<void> {
	try {
		const story = await dbStories.getStory(storyIdValue);
		if (!story) return;
		storyName = story.name;
		try {
			setActiveLocale(story.locale || 'en');
			await loadLocaleStrings(story.locale || 'en', story.id, story.name);
		} catch (err) {
			await log.warn('relive', `Failed to load story locale strings for relive: ${err}`);
		}
	} catch (err) {
		await log.warn('relive', `Failed to load story for relive: ${err}`);
	}
}

async function loadWorldForRelive(storyIdValue: string, storyNameValue: string | undefined, signal: AbortSignal): Promise<string> {
	try {
		return await ensureWorldFile(storyIdValue, storyNameValue, signal);
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `World document unavailable, starting relive without it: ${err}`);
		}
		return '';
	}
}

async function loadActPlotForRelive(
	story: { id: string; name: string } | null,
	actLineMeta: { id: string; actId: string; isMainLine: boolean } | null,
	actNumber: number
): Promise<string> {
	if (!story || !actLineMeta) return '';
	try {
		return await readActPlotIfExists(story, actLineMeta, actNumber);
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `Act plot unavailable for relive: ${err}`);
		}
		return '';
	}
}

async function loadPreviousActSummariesForRelive(actLineIdValue: string): Promise<RelivePreviousActSummary[]> {
	const previousActSummaries: RelivePreviousActSummary[] = [];
	try {
		const chain = await traceActLineChain(actLineIdValue);
		for (const ancestor of chain.slice(0, -1)) {
			const summary = await dbActLines.getActShortSummary(ancestor.actLineId);
			if (summary) previousActSummaries.push({ actNumber: ancestor.actNumber, summary });
		}
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `Previous act summaries unavailable for relive: ${err}`);
		}
	}
	return previousActSummaries;
}

async function loadLineMessagesForRelive(actLineIdValue: string): Promise<UIMessage[]> {
	try {
		return await loadActLineMessagesFromDB(actLineIdValue);
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `Act line messages unavailable for relive: ${err}`);
		}
		return [];
	}
}

async function loadProfilesForRelive(actLineIdValue: string, sceneNumber: number): Promise<CharacterProfileEntity[]> {
	try {
		return await getProfilesAtScene(actLineIdValue, Math.max(0, sceneNumber - 1));
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `Character profiles unavailable for relive: ${err}`);
		}
		return [];
	}
}

async function loadDirectorNotesForRelive(actLineIdValue: string, sceneNumber: number): Promise<string> {
	if (!isDirectorModeEnabled()) return '';
	try {
		const notes = await dbDirectorNotes.getDirectorNotes(actLineIdValue);
		return dbDirectorNotes.formatActiveDirectorNotes(notes, sceneNumber);
	} catch (err) {
		if (!isAbortLikeError(err)) {
			await log.warn('relive', `Director notes unavailable for relive: ${err}`);
		}
		return '';
	}
}

// --- Active turn + compile flows ---

async function runActiveTurn(): Promise<void> {
	const generation = sessionGeneration;
	const activeActLineId = actLineId;
	const activeStoryId = storyId;
	if (!activeActLineId || !activeStoryId) return;

	const controller = new AbortController();
	abortController = controller;
	isStreaming = true;
	streamingText = '';
	streamingReasoning = '';
	error = null;
	const modelMessageCountBeforeTurn = modelMessages.length;

	let shouldAutoCompile = false;
	try {
		const allowFinish = turns.some((turn) => turn.role === 'player');
		const tools = await buildReliveActiveTools(
			{
				storyId: activeStoryId,
				actLine: { id: activeActLineId, actId: currentActId },
				currentSceneNumber,
			},
			{ allowFinish }
		);
		if (generation !== sessionGeneration || controller.signal.aborted) return;

		const baseMessages = getConversationMessages();
		const activeTurnNote = isDirectorModeEnabled() ? turnDirectorNote.trim() : '';
		const requestMessages: ModelMessage[] = activeTurnNote
			? [...baseMessages, { role: 'user', content: buildReliveTurnDirectorNoteMessage(activeTurnNote) }]
			: baseMessages;

		const result = await runReliveTurn({
			systemPrompt: getSystemPrompt(),
			messages: requestMessages,
			tools,
			abortSignal: controller.signal,
			callbacks: {
				onTextDelta: (text) => {
					if (generation === sessionGeneration && abortController === controller) streamingText += text;
				},
				onReasoningDelta: (text) => {
					if (generation === sessionGeneration && abortController === controller) streamingReasoning += text;
				},
				onTextReset: () => {
					if (generation === sessionGeneration && abortController === controller) {
						streamingText = '';
						streamingReasoning = '';
					}
				},
			},
		});
		if (generation !== sessionGeneration || controller.signal.aborted) return;

		const systemMessage = getSystemMessage();
		const responseMessages = result.modelMessages.slice(requestMessages.length);
		const nextConversationMessages = [...baseMessages, ...responseMessages];
		modelMessages = systemMessage ? [systemMessage, ...nextConversationMessages] : nextConversationMessages;

		const turn: ReliveTurn = {
			id: crypto.randomUUID(),
			role: 'narrator',
			text: result.toolName === 'present_turn' ? result.input.narrativeSegment : result.input.endingSegment,
			...(result.toolName === 'present_turn'
				? { choices: shuffleChoices(result.input.choices), toolCallId: result.toolCallId }
				: { endingOutcome: result.input.outcome }),
			reasoning: streamingReasoning,
			metadata: result.metadata,
			modelMessageCountBeforeTurn,
		};
		turns = [...turns, turn];
		error = null;
		await persistSession();
		if (generation !== sessionGeneration) return;
		if (activeTurnNote && turnDirectorNote.trim() === activeTurnNote) turnDirectorNote = '';
		if (result.toolName === 'finish_relive') shouldAutoCompile = true;
	} catch (err) {
		if (generation !== sessionGeneration) return;
		if (controller.signal.aborted || isAbortLikeError(err)) return;
		error = getUserFacingErrorMessage(err);
	} finally {
		if (abortController === controller) abortController = null;
		if (generation === sessionGeneration) {
			isStreaming = false;
			streamingText = '';
			streamingReasoning = '';
		}
	}

	if (shouldAutoCompile && generation === sessionGeneration) {
		await requestCompileRelive(false);
	}
}

async function runCompileFlow(early: boolean): Promise<void> {
	const generation = sessionGeneration;
	const activeActLineId = actLineId;
	const activeStoryId = storyId;
	if (!activeActLineId || !activeStoryId) return;

	const controller = new AbortController();
	abortController = controller;
	isStreaming = true;
	streamingText = '';
	streamingReasoning = '';
	error = null;

	try {
		const tools = await buildReliveCompileTools({
			storyId: activeStoryId,
			actLine: { id: activeActLineId, actId: currentActId },
			currentSceneNumber,
		});
		if (generation !== sessionGeneration || controller.signal.aborted) return;

		const systemMessage = getSystemMessage();
		const compileToolResult = early ? ls('relive.compile.toolResults.finishEarly') : ls('relive.compile.toolResults.afterEnding');
		let compileMessages = appendMissingToolResults(getConversationMessages(), compileToolResult);
		const instruction = await buildCompileInstruction(early);
		if (generation !== sessionGeneration || controller.signal.aborted) return;
		compileMessages = [...compileMessages, { role: 'user', content: instruction }];

		const result = await runReliveCompile({
			systemPrompt: getSystemPrompt(),
			messages: compileMessages,
			tools,
			abortSignal: controller.signal,
			callbacks: {
				onTextDelta: (text) => {
					if (generation === sessionGeneration && abortController === controller) streamingText += text;
				},
				onReasoningDelta: (text) => {
					if (generation === sessionGeneration && abortController === controller) streamingReasoning += text;
				},
				onTextReset: () => {
					if (generation === sessionGeneration && abortController === controller) {
						streamingText = '';
						streamingReasoning = '';
					}
				},
			},
		});
		if (generation !== sessionGeneration || controller.signal.aborted) return;

		compiledOutput = { narrativeBody: result.input.narrativeBody, cg: result.input.cg };
		modelMessages = systemMessage ? [systemMessage, ...result.modelMessages] : [...result.modelMessages];
		status = 'preview';
		error = null;
		await persistSession();
	} catch (err) {
		if (generation !== sessionGeneration) return;
		if (controller.signal.aborted || isAbortLikeError(err)) {
			status = 'active';
			error = null;
			await persistSession();
			return;
		}
		error = getUserFacingErrorMessage(err);
	} finally {
		if (abortController === controller) abortController = null;
		if (generation === sessionGeneration) {
			isStreaming = false;
			streamingText = '';
			streamingReasoning = '';
		}
	}
}

// --- Public actions ---

export async function syncPausedReliveSession(actLineIdValue: string | null): Promise<void> {
	const requestId = ++pausedSessionSyncId;
	if (!actLineIdValue) {
		clearPausedSession();
		return;
	}
	const session = await dbReliveSessions.getReliveSessionForActLine(actLineIdValue);
	if (requestId !== pausedSessionSyncId) return;
	if (!session) {
		clearPausedSession();
		return;
	}
	const [eligible, actLineMeta] = await Promise.all([
		getIsActLineEligibleForRelive(actLineIdValue, session.targetMessageId),
		dbActLines.getActLine(actLineIdValue).catch(() => null),
	]);
	if (requestId !== pausedSessionSyncId) return;
	if (!eligible) {
		try {
			await dbReliveSessions.deleteReliveSessionForActLine(actLineIdValue);
		} catch (err) {
			await log.error('relive', 'Failed to delete stale relive session', err);
		}
		if (requestId !== pausedSessionSyncId) return;
		clearPausedSession();
		return;
	}
	pausedSession = session;
	pausedSessionActId = actLineMeta?.actId ?? null;
}

export async function startReliveSession(params: StartReliveSessionParams): Promise<void> {
	pausedSessionSyncId += 1;
	abortLiveStream();
	const generation = ++sessionGeneration;

	const sceneNumber = params.message.sceneNumber || 1;
	currentSceneNumber = sceneNumber;

	isActive = true;
	actLineId = params.actLineId;
	storyId = params.storyId;
	targetMessageId = params.message.id;
	originalScene = {
		sceneTitle: params.message.variables?.sceneTitle ?? '',
		background: params.message.variables?.background ?? '',
		narrativeBody: params.message.variables?.narrativeBody?.trim() || params.message.content,
		cg: params.message.variables?.cg ?? '',
	};
	quotedExcerpt = params.quotedExcerpt ?? null;
	status = 'active';
	turns = [];
	compiledOutput = null;
	error = null;
	inputDraft = '';
	turnDirectorNote = '';
	isStreaming = false;
	streamingText = '';
	streamingReasoning = '';
	clearPausedSession();
	modelMessages = [];
	modelMessageCountBeforeCompile = null;
	lastCompileEarly = false;
	currentActId = '';
	storyName = null;
	createdAt = Date.now();
	updatedAt = createdAt;

	const buildController = new AbortController();
	abortController = buildController;

	try {
		let actLineMeta: Awaited<ReturnType<typeof dbActLines.getActLine>> = null;
		try {
			actLineMeta = await dbActLines.getActLine(params.actLineId);
		} catch (err) {
			await log.warn('relive', `Failed to load act line metadata for relive: ${err}`);
		}
		if (generation !== sessionGeneration) return;
		currentActId = actLineMeta?.actId ?? '';

		let story: Awaited<ReturnType<typeof dbStories.getStory>> = null;
		try {
			story = await dbStories.getStory(params.storyId);
		} catch (err) {
			await log.warn('relive', `Failed to load story for relive: ${err}`);
		}
		if (generation !== sessionGeneration) return;
		storyName = story?.name ?? null;

		let actNumber = 1;
		try {
			actNumber = (await dbActLines.getActNumberForActLine(params.actLineId)) ?? 1;
		} catch (err) {
			await log.warn('relive', `Failed to load act number for relive: ${err}`);
		}
		if (generation !== sessionGeneration) return;

		if (story) {
			try {
				setActiveLocale(story.locale || 'en');
				await loadLocaleStrings(story.locale || 'en', story.id, story.name);
			} catch (err) {
				await log.warn('relive', `Failed to load story locale strings for relive: ${err}`);
			}
			if (generation !== sessionGeneration) return;
		}

		const [worldContent, actPlot, previousActSummaries, lineMessages, profiles, directorNotes] = await Promise.all([
			loadWorldForRelive(params.storyId, story?.name, buildController.signal),
			loadActPlotForRelive(story, actLineMeta, actNumber),
			loadPreviousActSummariesForRelive(params.actLineId),
			loadLineMessagesForRelive(params.actLineId),
			loadProfilesForRelive(params.actLineId, sceneNumber),
			loadDirectorNotesForRelive(params.actLineId, sceneNumber),
		]);
		if (generation !== sessionGeneration || buildController.signal.aborted) return;

		const targetIdx = lineMessages.findIndex((m) => m.id === params.message.id);
		const priorMessages = targetIdx >= 0 ? lineMessages.slice(0, targetIdx) : [];
		const { summarizationPoint, actSummaryAtSP, scenesFromScene } = resolveSummariesSnapshot(
			priorMessages,
			sceneNumber,
			settings.summarizationPointInterval
		);
		const scenesSections = buildScenesSections(priorMessages, scenesFromScene);
		const hasPriorPlayerAction =
			priorMessages.at(-1)?.role === 'user' && (scenesSections.at(-1)?.includes(`### ${playerResponseHeader()}`) ?? false);
		const characterProfiles = formatCharacterProfilesSection(
			profiles,
			settings.characterProfileImportanceThreshold,
			settings.characterProfileMaxIncluded,
			summarizationPoint
		);

		const initial = await buildReliveInitialMessages({
			storyId: params.storyId,
			storyName: story?.name,
			message: params.message,
			quotedPassage: params.quotedExcerpt,
			worldContent,
			actPlot,
			previousActSummaries,
			summarizationPoint,
			actSummaryAtSP,
			scenesSections,
			characterProfiles,
			hasPriorPlayerAction,
			directorNotes,
		});
		if (generation !== sessionGeneration) return;

		modelMessages = [{ role: 'system', content: initial.systemPrompt }, ...initial.messages];
		await persistSession();
		if (generation !== sessionGeneration) return;
	} catch (err) {
		if (generation !== sessionGeneration) return;
		if (!isAbortLikeError(err)) error = getUserFacingErrorMessage(err);
		return;
	} finally {
		if (abortController === buildController) abortController = null;
	}

	if (generation !== sessionGeneration) return;
	await runActiveTurn();
}

export async function resumeReliveSession(actLineIdValue: string): Promise<boolean> {
	const record = await dbReliveSessions.getReliveSessionForActLine(actLineIdValue);
	if (!record) {
		if (pausedSession?.actLineId === actLineIdValue) clearPausedSession();
		return false;
	}
	const eligible = await getIsActLineEligibleForRelive(actLineIdValue, record.targetMessageId);
	if (!eligible) {
		try {
			await dbReliveSessions.deleteReliveSessionForActLine(actLineIdValue);
		} catch (err) {
			await log.error('relive', 'Failed to delete stale relive session on resume', err);
		}
		if (pausedSession?.actLineId === actLineIdValue) clearPausedSession();
		return false;
	}
	if (record.modelMessages.length === 0) {
		try {
			await dbReliveSessions.deleteReliveSessionForActLine(actLineIdValue);
		} catch (err) {
			await log.error('relive', 'Failed to delete corrupted relive session on resume', err);
		}
		if (pausedSession?.actLineId === actLineIdValue) clearPausedSession();
		return false;
	}

	abortLiveStream();
	pausedSessionSyncId += 1;
	const generation = ++sessionGeneration;

	isActive = true;
	actLineId = record.actLineId;
	storyId = record.storyId;
	targetMessageId = record.targetMessageId;
	originalScene = clonePlain(record.originalScene);
	quotedExcerpt = record.quotedExcerpt;
	status = record.status;
	turns = clonePlain(record.turns);
	compiledOutput = record.compiledOutput ? clonePlain(record.compiledOutput) : null;
	modelMessages = clonePlain(record.modelMessages) as ModelMessage[];
	modelMessageCountBeforeCompile = null;
	lastCompileEarly = !turns.some((turn) => turn.role === 'narrator' && Boolean(turn.endingOutcome));
	error = null;
	inputDraft = '';
	turnDirectorNote = '';
	isStreaming = false;
	streamingText = '';
	streamingReasoning = '';
	clearPausedSession();
	createdAt = record.createdAt;
	updatedAt = record.updatedAt;
	currentActId = '';
	storyName = null;
	currentSceneNumber = null;

	try {
		const actLineMeta = await dbActLines.getActLine(actLineIdValue);
		if (generation !== sessionGeneration) return true;
		currentActId = actLineMeta?.actId ?? '';
	} catch (err) {
		await log.warn('relive', `Failed to load act line metadata on relive resume: ${err}`);
	}
	if (generation !== sessionGeneration) return true;
	await loadStoryContext(record.storyId);
	if (generation !== sessionGeneration) return true;

	try {
		const [targetMessage] = await dbMessages.getMessagesByIds([record.targetMessageId]);
		if (generation !== sessionGeneration) return true;
		currentSceneNumber = targetMessage?.sceneNumber ?? null;
	} catch (err) {
		await log.warn('relive', `Failed to load target scene number on relive resume: ${err}`);
	}
	if (generation !== sessionGeneration) return true;

	const lastNarrator = [...turns].reverse().find((turn) => turn.role === 'narrator');
	const hasEnded = Boolean(lastNarrator?.endingOutcome);

	if (compiledOutput) {
		status = 'preview';
		modelMessageCountBeforeCompile = resolveCompileBoundary();
		return true;
	}

	if (status === 'compiling') {
		if (hasEnded) {
			await requestCompileRelive(lastCompileEarly);
			return true;
		}
		status = 'active';
		updatedAt = Date.now();
		await persistSession();
		if (generation !== sessionGeneration) return true;
	}

	if (status !== 'active') {
		status = 'active';
		updatedAt = Date.now();
		await persistSession();
		if (generation !== sessionGeneration) return true;
	}

	if (turns.length === 0) {
		await runActiveTurn();
	}
	return true;
}

export function leaveReliveMode(): void {
	const leftActLineId = actLineId;
	sessionGeneration += 1;
	abortLiveStream();
	isActive = false;
	turnDirectorNote = '';
	if (leftActLineId) {
		if (canBuildSessionRecord()) {
			pausedSession = buildSessionRecord();
			pausedSessionActId = currentActId || null;
		}
		void syncPausedReliveSession(leftActLineId).catch(async (err) => {
			await log.error('relive', 'Failed to refresh paused relive session after leaving relive mode', err);
		});
	} else {
		clearPausedSession();
	}
}

export function stopReliveGeneration(): void {
	const controller = abortController;
	abortController = null;
	if (controller) {
		try {
			controller.abort();
		} catch {
			// ignore already-aborted controllers
		}
	}
	isStreaming = false;
	streamingText = '';
	streamingReasoning = '';
}

export async function submitReliveResponse(text: string): Promise<void> {
	const trimmed = text.trim();
	if (!trimmed || isStreaming || status !== 'active') return;

	const lastTurn = turns[turns.length - 1];
	if (!lastTurn || lastTurn.role !== 'narrator' || !lastTurn.toolCallId) return;
	const toolCallId = lastTurn.toolCallId;

	const modelMessageCountBeforeTurn = modelMessages.length;
	const playerTurn: ReliveTurn = {
		id: crypto.randomUUID(),
		role: 'player',
		text: trimmed,
		toolCallId,
		modelMessageCountBeforeTurn,
	};
	turns = [...turns, playerTurn];
	modelMessages = [
		...modelMessages,
		createToolResultMessage(toolCallId, 'present_turn', ls('relive.turn.playerResponseResult', { response: trimmed })),
	];
	inputDraft = '';
	error = null;
	updatedAt = Date.now();
	await persistSession();
	await runActiveTurn();
}

export async function deleteLastReliveTurn(): Promise<void> {
	if (isStreaming || status !== 'active' || turns.length === 0) return;
	const lastTurn = turns[turns.length - 1];
	let removeCount = 1;
	let sliceIndex = lastTurn.modelMessageCountBeforeTurn;
	if (lastTurn.role === 'narrator' && turns.length >= 2 && turns[turns.length - 2].role === 'player') {
		removeCount = 2;
		sliceIndex = turns[turns.length - 2].modelMessageCountBeforeTurn;
	}
	turns = turns.slice(0, turns.length - removeCount);
	modelMessages = modelMessages.slice(0, Math.max(0, sliceIndex));
	error = null;
	updatedAt = Date.now();
	await persistSession();
}

export async function regenerateLastReliveTurn(): Promise<void> {
	if (isStreaming || status !== 'active') return;
	error = null;
	const lastTurn = turns[turns.length - 1];
	if (lastTurn?.role === 'narrator') {
		modelMessages = modelMessages.slice(0, Math.max(0, lastTurn.modelMessageCountBeforeTurn));
		turns = turns.slice(0, -1);
		updatedAt = Date.now();
		await persistSession();
		await runActiveTurn();
		return;
	}
	// Last turn is a player turn whose narrator response failed/aborted (or turns is empty):
	// keep the player turn and its tool result in modelMessages and retry generation.
	await runActiveTurn();
}

export async function retryReliveAction(): Promise<void> {
	if (isStreaming) return;
	if (status === 'compiling') {
		await requestCompileRelive(lastCompileEarly);
		return;
	}
	await regenerateLastReliveTurn();
}

export async function requestCompileRelive(early = false): Promise<void> {
	if (isStreaming || !isActive || !actLineId || !storyId) return;
	lastCompileEarly = early;
	modelMessageCountBeforeCompile = modelMessages.length;
	status = 'compiling';
	error = null;
	updatedAt = Date.now();
	await persistSession();
	if (isStreaming || !isActive || status !== 'compiling') return;
	await runCompileFlow(early);
}

export async function regenerateCompilation(): Promise<void> {
	if (isStreaming) return;
	if (!isActive || !actLineId || !storyId) return;
	const early = !turns.some((turn) => turn.role === 'narrator' && Boolean(turn.endingOutcome));
	const boundary = resolveCompileBoundary();
	modelMessages = modelMessages.slice(0, Math.max(0, boundary));
	compiledOutput = null;
	modelMessageCountBeforeCompile = null;
	status = 'active';
	error = null;
	updatedAt = Date.now();
	await requestCompileRelive(early);
}

export async function returnFromPreviewToRelive(): Promise<void> {
	if (isStreaming) return;
	const boundary = resolveCompileBoundary();
	modelMessages = modelMessages.slice(0, Math.max(0, boundary));
	modelMessageCountBeforeCompile = null;
	compiledOutput = null;
	status = 'active';
	error = null;
	updatedAt = Date.now();
	await persistSession();
}

export async function confirmApplyRelive(): Promise<void> {
	if (!compiledOutput || !originalScene || !actLineId || !targetMessageId) {
		error = t('chat.relive.error.generic');
		return;
	}
	const applyingActLineId = actLineId;
	const applyingTargetMessageId = targetMessageId;
	const payload: ReliveReconciliationPayload = {
		sceneTitle: originalScene.sceneTitle,
		background: originalScene.background,
		narrativeBody: compiledOutput.narrativeBody,
		cg: compiledOutput.cg,
	};
	error = null;
	try {
		await applyReliveToLatestScene(applyingActLineId, applyingTargetMessageId, payload);
	} catch (err) {
		error = getUserFacingErrorMessage(err);
		await log.error('relive', 'Failed to apply relive reconciliation', err);
		return;
	}
	try {
		await dbReliveSessions.deleteReliveSessionForActLine(applyingActLineId);
	} catch (err) {
		await log.error('relive', 'Failed to delete relive session after apply', err);
	}
	clearPausedSession();
	resetActiveSessionState();
}

export async function discardReliveSession(actLineIdValue?: string): Promise<void> {
	pausedSessionSyncId += 1;
	const targetLineId = actLineIdValue ?? actLineId ?? pausedSession?.actLineId ?? null;
	const discardingActive = isActive && (actLineIdValue === undefined || actLineIdValue === actLineId);
	if (discardingActive) {
		resetActiveSessionState();
	} else if (pausedSession && (actLineIdValue === undefined || pausedSession.actLineId === actLineIdValue)) {
		clearPausedSession();
	}
	if (targetLineId) {
		try {
			await dbReliveSessions.deleteReliveSessionForActLine(targetLineId);
		} catch (err) {
			await log.error('relive', 'Failed to discard relive session', err);
		}
	}
	clearPausedSession();
}
