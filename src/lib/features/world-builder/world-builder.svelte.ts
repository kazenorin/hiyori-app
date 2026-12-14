import { getMainProviderConfig, type ProviderConfig, settings } from '#lib/stores/settings.svelte.ts';
import {
	resumeStoryActPrefix,
	resumeStoryActSuffix,
	worldBuilderExtractionPrompt,
	worldBuilderSeed,
} from '#lib/features/world-builder/prompts.ts';
import { sceneWithNumberLabel } from '#lib/definitions/common-labels.ts';
import { actInformationHeader, charactersHeader, currentSceneHeader } from '#lib/definitions/common-headers.ts';
import {
	actPlotInterviewExtractionPrompt,
	interviewSystemRoleNextAct,
	interviewSystemRolePreGame,
	interviewPreviousActConclusion,
	interviewNextActPurpose,
} from '#lib/definitions/feature-prompts.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';
import {
	actPlotInterviewSystemPromptLoader,
	generalInstructionsLoader,
	worldBuilderSystemPromptLoader,
	worldPreTemplateDiscoveryLoader,
} from '#lib/fs/prompts.ts';
import { setActiveLocale } from '#lib/fs/prompt-loader.ts';
import { generateWorldBuilderLogFilename, logWorldBuilderChat } from '#lib/logging/chat-logger.ts';
import { log } from '#lib/logging/logger.ts';
import { type StreamAccumulator, type StreamState } from '#lib/ai/chat-callbacks.ts';
import { buildMetadata, streamChatResponse, type MessageMetadata } from '#lib/ai/chat-stream.ts';
import { parseMetadata } from '#lib/ai/chat/persistence.ts';
import { computeTargetWordCountRange } from '#lib/ai/act-plot/target-word-count-parser.ts';
import type { MessageBase } from '#lib/db/messages.ts';
import * as dbMessages from '#lib/db/messages.ts';
import type { Story } from '#lib/db/stories.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import { ERR_API_KEY_AND_MODEL_NOT_CONFIGURED } from '#lib/definitions/error-messages.ts';
import { isAbortLikeError } from '#lib/utils/async.ts';
import { getUserFacingErrorMessage } from '#lib/utils/error-handling.ts';
import { ls } from '#lib/localization/index.ts';
import { WORLD_TEMPLATES } from '#lib/features/world-builder/template-registry.ts';
import { buildWorldBuilderTools } from '#lib/ai/tools/select-world-template.ts';
import type { ToolSet } from 'ai';
import { getLineDir } from '#lib/ai/card-output-path.ts';
import { resolveStoryFolder } from '#lib/fs/story-folders.ts';
import { getActNumber } from '#lib/db/acts.ts';
import { buildRequirementTools } from '#lib/ai/tools/record-requirement.ts';
import { buildSuggestCharacterNameTools } from '#lib/ai/tools/suggest-character-name.ts';
import { readRequirementsBlock, writeRequirementsBlock, deleteRequirements } from '#lib/fs/requirements-files.ts';
import {
	appendRequirementLine,
	formatRequirementsContextFromLines,
	type Requirement,
	type RequirementCategory,
} from '#lib/definitions/requirements.ts';
import {
	getIsRequirementsFinalizationActive,
	getRequirementsOperationPending,
	runRequirementsOperation,
	waitForRequirementsOperations,
} from './requirements-operation-barrier.svelte.ts';

export { getIsRequirementsFinalizationActive, getRequirementsOperationPending, runRequirementsOperation, waitForRequirementsOperations };

export type WorldBuilderMessageStatus = 'streaming' | 'complete' | 'stopped';
export type WorldBuilderActivity = 'thinking' | 'recordingRequirements' | 'writing' | 'stopped' | 'error' | null;

export interface WorldBuilderMessage {
	id: string;
	role: 'user' | 'assistant';
	content: string;
	reasoning?: string;
	metadata?: MessageMetadata;
	status?: WorldBuilderMessageStatus;
}

export interface ForkInterviewContext {
	actSummary: string;
	narrativeBody: string;
	sceneNumber: number;
	sceneTitle: string;
}

/**
 * Used for continuing from an existing Act to a New Act
 */
export interface NewActInterviewContext {
	endingType: string;
	actSummary: string;
}

const seedMsg = () => ({ role: 'user' as const, content: worldBuilderSeed() });

let isActive = $state(false);
let messages = $state<WorldBuilderMessage[]>([]);
let isStreaming = $state(false);
let currentActivity = $state<WorldBuilderActivity>(null);
let error = $state<string | null>(null);
let storyName = $state('');
let storyLocale = $state('');
let worldContent = $state<string | null>(null);
let readyToCreate = $state(false);
let isCompilingWorld = $state(false);
let abortController: AbortController | null = null;
let logFilePath: string | null = null;

// Act-plot interview state
let actPlotInterview = $state(false);
let gameResumeInterview = $state(false);
let isNextActContinuation = $state(false);
let interviewActLineId: string | null = null;
let interviewHiddenContext: MessageBase[] = [];

const hasInterviewMessages = $derived(messages.some((m) => m.role === 'user') || interviewHiddenContext.length > 1);
let interviewWorldContent: string | null = null;

// Cached prompts loaded once on enter
let cachedWorldBuilderPrompt: string | null = null;
let cachedInterviewSystemPrompt: string | null = null;

// World builder phase state
type WorldBuilderPhase = 'pre-template' | 'post-template';
let wbPhase: WorldBuilderPhase = $state('pre-template');
let selectedTemplateId: string | null = $state(null);

// Explicit requirements recorded via the record-requirement tool.
// World-builder set lives in memory as an opaque block; the act-plot set lives in a per-line sidecar.
let requirementsBlock = $state('');
let requirementsLoaded = $state(false);
let requirementsLoadError = $state(false);
let interviewStory: Story | null = null;
let cachedInterviewLineDir: string | null = null;
let interviewSessionGeneration = 0;
let pendingInitialForkMessage: WorldBuilderMessage | null = null;

interface ActPlotRequirementsContext {
	sessionGeneration: number;
	actLineId: string | null;
	story: Story | null;
	lineDir: string | null;
}

function captureActPlotRequirementsContext(): ActPlotRequirementsContext {
	return {
		sessionGeneration: interviewSessionGeneration,
		actLineId: interviewActLineId,
		story: interviewStory,
		lineDir: cachedInterviewLineDir,
	};
}

function isCurrentRequirementsContext(context: ActPlotRequirementsContext): boolean {
	return context.sessionGeneration === interviewSessionGeneration;
}

export function getIsActive(): boolean {
	return isActive;
}
export function getMessages(): WorldBuilderMessage[] {
	return messages;
}
export function getIsStreaming(): boolean {
	return isStreaming;
}
export function getCurrentActivity(): WorldBuilderActivity {
	return currentActivity;
}
export function getError(): string | null {
	return error;
}
export function getStoryName(): string {
	return storyName.trim() || 'Untitled Story';
}
export function getStoryLocale(): string {
	return storyLocale;
}
export function getWorldContent(): string | null {
	return actPlotInterview ? interviewWorldContent : worldContent;
}
export function setStoryName(name: string): void {
	storyName = name;
}
export function setStoryLocale(locale: string): void {
	storyLocale = locale;
}
export function getReadyToCreate(): boolean {
	return readyToCreate;
}
export function getIsCompilingWorld(): boolean {
	return isCompilingWorld;
}
export function getLogFilePath(): string | null {
	return logFilePath;
}
export function getActPlotInterview(): boolean {
	return actPlotInterview;
}
export function getHasInterviewMessages(): boolean {
	return hasInterviewMessages;
}
export function getGameResumeInterview(): boolean {
	return gameResumeInterview;
}
export function getInterviewActLineId(): string | null {
	return interviewActLineId;
}
export function getIsNextActInterview(): boolean {
	return isNextActContinuation;
}

async function loadActiveLocales(storyLocale?: string, storyId?: string, storyName?: string) {
	const locale = storyLocale || settings.locale || 'en';
	setActiveLocale(locale);
	await loadLocaleStrings(locale, storyId, storyName);
}

function resetState(): void {
	interviewSessionGeneration += 1;
	isActive = false;
	messages = [];
	isStreaming = false;
	currentActivity = null;
	error = null;
	storyName = '';
	storyLocale = '';
	worldContent = null;
	readyToCreate = false;
	isCompilingWorld = false;
	abortController = null;
	logFilePath = null;
	cachedWorldBuilderPrompt = null;
	cachedInterviewSystemPrompt = null;
	wbPhase = 'pre-template';
	selectedTemplateId = null;
	actPlotInterview = false;
	gameResumeInterview = false;
	isNextActContinuation = false;
	interviewActLineId = null;
	interviewHiddenContext = [];
	interviewWorldContent = null;
	requirementsBlock = '';
	requirementsLoaded = false;
	requirementsLoadError = false;
	interviewStory = null;
	cachedInterviewLineDir = null;
	pendingInitialForkMessage = null;
}

export function exitWorldBuilderMode(): void {
	if (abortController) {
		abortController.abort();
	}
	resetState();
}

async function buildFullWorldBuildPrompt(phase: WorldBuilderPhase, templateId: string | null): Promise<string> {
	if (phase === 'pre-template') {
		const discoveryPrompt = await worldPreTemplateDiscoveryLoader.loadDefault();
		return (cachedWorldBuilderPrompt ?? '') + '\n\n---\n\n' + discoveryPrompt + '\n\n---\n\n';
	}
	const entry = WORLD_TEMPLATES.find((t) => t.id === templateId);
	const templateContent = entry ? await entry.loader.loadDefault() : '';
	return (cachedWorldBuilderPrompt ?? '') + '\n\n---\n\n' + templateContent + '\n\n---\n\n';
}

export async function enterWorldBuilderMode(): Promise<void> {
	exitWorldBuilderMode();
	const sessionGeneration = interviewSessionGeneration;
	requirementsLoaded = true;
	isActive = true;
	wbPhase = 'pre-template';
	selectedTemplateId = null;
	logFilePath = generateWorldBuilderLogFilename();

	await loadActiveLocales();
	if (interviewSessionGeneration !== sessionGeneration) return;

	cachedWorldBuilderPrompt = await worldBuilderSystemPromptLoader.loadDefault();
	if (interviewSessionGeneration !== sessionGeneration) return;

	await streamNextResponse();
}

export interface InterviewAdditionalContext {
	actCard?: string;
	characterCards?: { name: string; content: string }[];
}

export interface EnterActPlotInterviewModeParams {
	actLineId: string;
	worldContent: string;
	forkContext?: ForkInterviewContext;
	additionalContext?: InterviewAdditionalContext;
	newActContext?: NewActInterviewContext;
	story?: Story;
	resumeFromPremises?: boolean;
}

export async function enterActPlotInterviewMode(params: EnterActPlotInterviewModeParams): Promise<void> {
	const { actLineId, worldContent, forkContext, additionalContext, newActContext, story, resumeFromPremises } = params;
	resetState();
	const sessionGeneration = interviewSessionGeneration;
	isActive = true;
	actPlotInterview = true;
	isNextActContinuation = !!newActContext;
	interviewActLineId = actLineId;
	interviewWorldContent = worldContent;
	interviewStory = story ?? null;
	const requirementsContext = captureActPlotRequirementsContext();

	await loadActiveLocales(story?.locale, story?.id, story?.name);
	if (interviewSessionGeneration !== sessionGeneration) return;

	// Load interview system prompt with general instructions injected and interview extraction prompt
	const [generalInstructions, interviewSystemPrompt] = story
		? await Promise.all([
				generalInstructionsLoader.loadByStory(story.id, story.name),
				actPlotInterviewSystemPromptLoader.loadByStory(story.id, story.name),
			])
		: await Promise.all([generalInstructionsLoader.loadDefault(), actPlotInterviewSystemPromptLoader.loadDefault()]);
	if (interviewSessionGeneration !== sessionGeneration) return;

	const interviewPrompt = actPlotInterviewExtractionPrompt();

	const interviewSystemRole = newActContext ? interviewSystemRoleNextAct() : interviewSystemRolePreGame();

	// Inject general instructions and system role into the interview system prompt and cache it
	cachedInterviewSystemPrompt = interviewSystemPrompt
		.replace('{{generalInstructions}}', generalInstructions)
		.replace('{{interviewSystemRole}}', interviewSystemRole)
		.replace('{{targetWordCountRange}}', computeTargetWordCountRange(settings.targetWordCount));

	// Build hidden context (invisible to user, sent to LLM every turn)
	interviewHiddenContext = [{ role: 'user', content: interviewPrompt.replace('{{worldContent}}', worldContent) }];

	if (additionalContext) {
		if (additionalContext.actCard) {
			interviewHiddenContext.push({ role: 'user', content: `## ${actInformationHeader()}\n\n${additionalContext.actCard}` });
		}
		if (additionalContext.characterCards && additionalContext.characterCards.length > 0) {
			const cardsContent = additionalContext.characterCards.map((c) => `### ${c.name}\n\n${c.content}`).join('\n\n');
			interviewHiddenContext.push({ role: 'user', content: `## ${charactersHeader()}\n\n${cardsContent}` });
		}
	}

	if (newActContext) {
		const conclusionSection = interviewPreviousActConclusion(newActContext.endingType);
		interviewHiddenContext.push({ role: 'user', content: `${conclusionSection}\n\n${newActContext.actSummary}` });
		const purposeSection = interviewNextActPurpose(newActContext.endingType);
		interviewHiddenContext.push({ role: 'user', content: purposeSection });
	}

	// Keep the fork's first user input pending until Requirements loading succeeds so a
	// failed load and Retry cannot silently discard the prior-act/scene context.
	if (forkContext) {
		gameResumeInterview = true;
		const hasSceneContext = forkContext.sceneNumber && forkContext.sceneTitle && forkContext.narrativeBody;

		if (forkContext.actSummary || hasSceneContext) {
			const sections: string[] = [resumeStoryActPrefix()];

			if (forkContext.actSummary) {
				sections.push(`\n\n${forkContext.actSummary}`);
			}
			if (hasSceneContext) {
				const sceneLabel = sceneWithNumberLabel(forkContext.sceneNumber);
				sections.push(`\n\n${sceneLabel}: ${forkContext.sceneTitle} *(${currentSceneHeader()})*\n\n${forkContext.narrativeBody}`);
			}

			sections.push(resumeStoryActSuffix());
			pendingInitialForkMessage = { id: crypto.randomUUID(), role: 'user', content: sections.join('') };
		}
	}

	await reloadRequirements(requirementsContext);
	if (interviewSessionGeneration !== sessionGeneration) return;

	if (pendingInitialForkMessage) {
		if (!requirementsLoaded) return;
		await streamPendingInitialForkMessage();
		return;
	}

	if (resumeFromPremises) {
		const premises = await dbActLines.getPremisesMessages(actLineId);
		if (interviewSessionGeneration !== sessionGeneration) return;
		if (premises.length > 0) {
			messages = premises.map((message) => ({
				id: message.id,
				role: message.role,
				content: message.content,
				reasoning: message.reasoning,
				metadata: parseMetadata(message.metadata),
				status: message.role === 'assistant' ? 'complete' : undefined,
			}));
			return;
		}
	}

	if (!requirementsLoaded) return;
	await streamNextResponse();
}

export async function sendWorldBuilderMessage(text: string): Promise<void> {
	if (actPlotInterview && !requirementsLoaded) {
		error = ls('errors.failedToLoadRequirements');
		return;
	}

	error = null;

	const userMessage: WorldBuilderMessage = {
		id: crypto.randomUUID(),
		role: 'user',
		content: text,
	};

	await streamNextResponse(userMessage);
}

async function streamPendingInitialForkMessage(): Promise<void> {
	const initialMessage = pendingInitialForkMessage;
	if (!initialMessage) return;
	await streamNextResponse(initialMessage);
	if (messages.some((message) => message.id === initialMessage.id)) pendingInitialForkMessage = null;
}

export function stopStreaming(): void {
	abortController?.abort();
}

/**
 * Trigger the silent compile turn: sends a hidden user message asking the LLM
 * to produce the final world document, then on success captures the full
 * streamed response as `worldContent` and sets `readyToCreate=true`.
 *
 * Idempotent: if a compile is already in progress or completed, this is a no-op
 * (returns immediately when `isStreaming` or `readyToCreate` is true).
 *
 * To retry after a failure, the caller must first invoke `cancelStart()`.
 */
export async function requestStart(): Promise<void> {
	const sessionGeneration = interviewSessionGeneration;
	if (isStreaming || readyToCreate) return;
	isCompilingWorld = true;
	error = null;
	try {
		const compiled = await runHiddenCompileTurn(sessionGeneration);
		if (interviewSessionGeneration !== sessionGeneration) return;
		if (compiled) {
			worldContent = compiled;
			readyToCreate = true;
		}
	} finally {
		if (interviewSessionGeneration === sessionGeneration) {
			isCompilingWorld = false;
		}
	}
}

/** Reset the ready-to-create gate so the user can re-compile after a failure. */
export function cancelStart(): void {
	if (readyToCreate) {
		readyToCreate = false;
		worldContent = null;
	}
}

async function handleTemplateSelected(templateId: string, sessionGeneration = interviewSessionGeneration): Promise<string> {
	if (interviewSessionGeneration !== sessionGeneration) return ls('tools.selectWorldTemplate.messages.errors.alreadySelected');
	if (wbPhase !== 'pre-template' || selectedTemplateId !== null) {
		return ls('tools.selectWorldTemplate.messages.errors.alreadySelected');
	}

	const entry = WORLD_TEMPLATES.find((t) => t.id === templateId);
	if (!entry) {
		return ls('tools.selectWorldTemplate.messages.errors.invalidTemplateId');
	}

	selectedTemplateId = templateId;
	wbPhase = 'post-template';

	return ls('tools.selectWorldTemplate.messages.success', { templateName: entry.label() });
}

export function getWbPhase(): WorldBuilderPhase {
	return wbPhase;
}

export function getSelectedTemplateId(): string | null {
	return selectedTemplateId;
}

export function getRequirementsBlock(): string {
	return requirementsBlock;
}

export function getRequirementsLoaded(): boolean {
	return requirementsLoaded;
}

export function getRequirementsLoadError(): boolean {
	return requirementsLoadError;
}

export async function reloadRequirements(context: ActPlotRequirementsContext = captureActPlotRequirementsContext()): Promise<void> {
	if (!isCurrentRequirementsContext(context)) return;
	requirementsLoaded = false;
	requirementsLoadError = false;
	error = null;
	try {
		const lineDir = await resolveInterviewLineDir(context);
		if (!isCurrentRequirementsContext(context)) return;
		if (!lineDir) throw new Error('Act-line directory unavailable');
		const block = await readRequirementsBlock(lineDir);
		if (!isCurrentRequirementsContext(context)) return;
		requirementsBlock = block;
		requirementsLoaded = true;
	} catch (err) {
		if (!isCurrentRequirementsContext(context)) return;
		requirementsLoadError = true;
		error = getUserFacingErrorMessage(err);
		await log.error('interview', 'Failed to load requirements', err);
	}
}

export async function retryRequirementsLoad(): Promise<void> {
	const sessionGeneration = interviewSessionGeneration;
	const context = captureActPlotRequirementsContext();
	if (!isCurrentRequirementsContext(context)) return;
	error = null;
	await reloadRequirements(context);
	if (interviewSessionGeneration !== sessionGeneration || !requirementsLoaded) return;

	if (pendingInitialForkMessage) {
		await streamPendingInitialForkMessage();
	} else if (messages.length === 0) {
		await streamNextResponse();
	}
}

export async function saveRequirementsBlock(block: string): Promise<void> {
	if (actPlotInterview && !requirementsLoaded) throw new Error(ls('errors.failedToLoadRequirements'));
	if (!actPlotInterview) {
		requirementsBlock = block;
		requirementsLoaded = true;
		requirementsLoadError = false;
		cancelStart();
		return;
	}

	const context = captureActPlotRequirementsContext();
	await runRequirementsOperation(
		async () => {
			const lineDir = await resolveInterviewLineDir(context);
			if (!lineDir) throw new Error('Act-line directory unavailable');
			if (block.trim()) await writeRequirementsBlock(lineDir, block);
			else await deleteRequirements(lineDir);
			if (isCurrentRequirementsContext(context)) {
				requirementsBlock = block;
				requirementsLoaded = true;
				requirementsLoadError = false;
			}
		},
		false,
		context.sessionGeneration
	);
}

/** Lazily resolve and cache the act-line directory for the act-plot requirements sidecar. */
async function resolveInterviewLineDir(context: ActPlotRequirementsContext): Promise<string | null> {
	if (context.lineDir) return context.lineDir;
	if (!context.actLineId || !context.story) return null;
	const actLine = await dbActLines.getActLine(context.actLineId);
	if (!actLine) return null;
	const storyFolder = await resolveStoryFolder(context.story.id, context.story.name);
	const actNumber = (await getActNumber(actLine.actId)) ?? 1;
	const lineDir = await getLineDir(storyFolder, actNumber, actLine.isMainLine, actLine.id);
	if (isCurrentRequirementsContext(context)) cachedInterviewLineDir = lineDir;
	return lineDir;
}

/**
 * Append one requirement line to the act-plot sidecar, serialized against other in-flight
 * appends so concurrent `record-requirement` calls in a single turn can't drop a line.
 * The queue swallows each link's outcome so one failed write can't permanently block later
 * appends, while the returned promise still propagates this call's own error to the caller.
 */
export async function appendRequirementToSidecar(lineDir: string, req: Requirement, scope?: number): Promise<string> {
	return await runRequirementsOperation(
		async () => {
			const existing = await readRequirementsBlock(lineDir);
			const next = appendRequirementLine(existing, req);
			await writeRequirementsBlock(lineDir, next);
			return next;
		},
		false,
		scope
	);
}

/**
 * Tool handler for `record-requirement`. In the act-plot interview the requirement is
 * appended to `{lineDir}/requirements.md` (durable source of truth, deduped against the
 * file). In the world-builder interview it is held in an in-memory block (deduped against
 * rendered lines) and later injected into the compile turn + written to the story-level sidecar.
 */
export async function handleRecordRequirement(
	category: RequirementCategory,
	requirement: string,
	sessionGeneration = interviewSessionGeneration
): Promise<string> {
	if (interviewSessionGeneration !== sessionGeneration) return ls('tools.recordRequirement.messages.success');
	if (isStreaming) currentActivity = 'recordingRequirements';

	const req: Requirement = { category, requirement };

	if (actPlotInterview) {
		const context = captureActPlotRequirementsContext();
		const lineDir = await resolveInterviewLineDir(context);
		if (lineDir) {
			const next = await appendRequirementToSidecar(lineDir, req, context.sessionGeneration);
			if (isCurrentRequirementsContext(context)) {
				requirementsBlock = next;
				requirementsLoaded = true;
			}
		} else {
			await log.error('interview', 'Cannot resolve act-line directory; requirement not persisted to sidecar');
		}
		return ls('tools.recordRequirement.messages.success');
	}

	requirementsBlock = appendRequirementLine(requirementsBlock, req);
	requirementsLoaded = true;
	return ls('tools.recordRequirement.messages.success');
}

async function runHiddenCompileTurn(sessionGeneration: number): Promise<string | null> {
	if (interviewSessionGeneration !== sessionGeneration || isStreaming) return null;

	const providerConfig = getMainProviderConfig();
	if (!providerConfig?.model) {
		error = ERR_API_KEY_AND_MODEL_NOT_CONFIGURED;
		return null;
	}
	await waitForRequirementsOperations(sessionGeneration);
	if (interviewSessionGeneration !== sessionGeneration) return null;

	const existingMsgs: MessageBase[] = messages.map((m) => ({ role: m.role, content: m.content }));
	const requirementContext = formatRequirementsContextFromLines(requirementsBlock);
	const history: MessageBase[] = actPlotInterview
		? existingMsgs
		: [
				seedMsg(),
				...existingMsgs,
				...(requirementContext ? [{ role: 'user' as const, content: requirementContext }] : []),
				{ role: 'user', content: worldBuilderExtractionPrompt() },
			];
	let captured = '';
	const controller = new AbortController();
	isStreaming = true;
	abortController = controller;

	try {
		await streamWorldBuilderChat(
			history,
			(state: StreamState) => {
				if (interviewSessionGeneration === sessionGeneration) captured = state.content;
			},
			controller.signal,
			providerConfig,
			sessionGeneration
		);
		if (interviewSessionGeneration !== sessionGeneration) return null;
		return captured.trim() || null;
	} catch (err: unknown) {
		if (interviewSessionGeneration !== sessionGeneration) return null;
		if (isAbortLikeError(err)) {
			return null;
		}
		error = getUserFacingErrorMessage(err);
		return null;
	} finally {
		if (interviewSessionGeneration === sessionGeneration && abortController === controller) {
			isStreaming = false;
			abortController = null;
		}
	}
}

export async function regenerateLastWorldBuilderResponse(): Promise<void> {
	if (isStreaming) return;

	const lastMessageIdx = messages.map((m) => m.role).lastIndexOf('assistant');
	if (lastMessageIdx === -1) return;

	const lastAssistant = messages[lastMessageIdx];
	messages = messages.filter((m) => m.id !== lastAssistant.id);

	await streamNextResponse();
}

export async function deleteLastWorldBuilderExchange(): Promise<void> {
	if (isStreaming) return;

	const lastMessageIdx = messages.map((m) => m.role).lastIndexOf('assistant');
	if (lastMessageIdx === -1) {
		// No assistant message — remove last user message if any
		const lastUserIdx = messages.map((m) => m.role).lastIndexOf('user');
		if (lastUserIdx === -1) return;
		messages = messages.filter((_, i) => i !== lastUserIdx);
		return;
	}

	const lastUserIdx = messages
		.slice(0, lastMessageIdx)
		.map((m) => m.role)
		.lastIndexOf('user');
	if (lastUserIdx === -1) {
		messages = messages.filter((_, i) => i !== lastMessageIdx);
		return;
	}

	messages = messages.filter((_, i) => i !== lastUserIdx && i !== lastMessageIdx);
}

export function updateWorldBuilderMessageContent(messageId: string, content: string): void {
	const idx = messages.findIndex((m) => m.id === messageId);
	if (idx === -1) return;
	messages[idx] = { ...messages[idx], content };
}

async function streamNextResponse(userMessage?: WorldBuilderMessage): Promise<void> {
	const sessionGeneration = interviewSessionGeneration;
	const sessionActLineId = interviewActLineId;
	const sessionIsActPlot = actPlotInterview;
	if (isStreaming) return;
	if (sessionIsActPlot && !requirementsLoaded) {
		error = ls('errors.failedToLoadRequirements');
		return;
	}

	await waitForRequirementsOperations(sessionGeneration);
	if (interviewSessionGeneration !== sessionGeneration) return;
	if (isStreaming) return;

	const providerConfig = getMainProviderConfig();
	if (!providerConfig?.model) {
		error = ERR_API_KEY_AND_MODEL_NOT_CONFIGURED;
		return;
	}

	const responseMessage: WorldBuilderMessage = {
		id: crypto.randomUUID(),
		role: 'assistant',
		content: '',
		status: 'streaming',
	};
	if (userMessage) {
		messages = [...messages, userMessage, responseMessage];
	} else {
		messages = [...messages, responseMessage];
	}

	const messageIdx = messages.length - 1;
	function getCurrentMessage(): WorldBuilderMessage {
		return messages[messageIdx];
	}

	const controller = new AbortController();
	isStreaming = true;
	currentActivity = 'thinking';
	abortController = controller;

	try {
		const existingMsgs: MessageBase[] = messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
		const requirementContext = formatRequirementsContextFromLines(requirementsBlock);
		const history: MessageBase[] = sessionIsActPlot
			? existingMsgs
			: [seedMsg(), ...existingMsgs, ...(requirementContext ? [{ role: 'user' as const, content: requirementContext }] : [])];
		const updateCallback = (state: StreamState) => {
			if (interviewSessionGeneration !== sessionGeneration) return;
			currentActivity = state.content ? 'writing' : 'thinking';
			messages[messageIdx] = {
				...messages[messageIdx],
				content: state.content,
				reasoning: state.reasoning ?? undefined,
				status: 'streaming',
			};
		};
		const accumulator = await streamWorldBuilderChat(history, updateCallback, controller.signal, providerConfig, sessionGeneration);
		const resultMetadata = await accumulator.resultMetadata;
		if (interviewSessionGeneration !== sessionGeneration) return;
		messages[messageIdx] = {
			...messages[messageIdx],
			metadata: buildMetadata(resultMetadata, providerConfig.model),
			status: 'complete',
		};
		currentActivity = null;

		// Persist messages to DB when in interview mode
		if (sessionIsActPlot && sessionActLineId) {
			await persistInterviewMessages(userMessage, getCurrentMessage(), sessionActLineId, sessionGeneration);
		}
	} catch (err: unknown) {
		if (interviewSessionGeneration !== sessionGeneration) return;
		if (isAbortLikeError(err)) {
			const partial = getCurrentMessage();
			messages[messageIdx] = { ...partial, status: 'stopped' };
			currentActivity = 'stopped';
			// Persist partial content or reasoning on abort in interview mode
			if (sessionIsActPlot && sessionActLineId) {
				if (partial && (partial.content || partial.reasoning)) {
					await persistInterviewMessages(userMessage, partial, sessionActLineId, sessionGeneration);
				}
			}
			return;
		}
		currentActivity = 'error';
		error = getUserFacingErrorMessage(err);
		messages = messages.filter((m) => m.id !== responseMessage.id);
	} finally {
		if (interviewSessionGeneration === sessionGeneration && abortController === controller) {
			isStreaming = false;
			abortController = null;
		}
	}
}

async function persistInterviewMessages(
	userMessage: WorldBuilderMessage | undefined,
	assistantMessage: WorldBuilderMessage,
	actLineId: string,
	sessionGeneration: number
): Promise<void> {
	if (!actLineId || sessionGeneration !== interviewSessionGeneration) return;

	try {
		if (userMessage) {
			await dbMessages.createMessage({ id: userMessage.id, role: userMessage.role, content: userMessage.content });
			const userSeq = await dbActLines.getNextPremisesSequence(actLineId);
			await dbActLines.addMessageToPremises(actLineId, userMessage.id, userSeq);
		}

		if (assistantMessage.content || assistantMessage.reasoning) {
			await dbMessages.createMessage({
				id: assistantMessage.id,
				role: 'assistant',
				content: assistantMessage.content,
				reasoning: assistantMessage.reasoning,
				metadata: assistantMessage.metadata ? JSON.stringify(assistantMessage.metadata) : undefined,
			});
			const assistantSeq = await dbActLines.getNextPremisesSequence(actLineId);
			await dbActLines.addMessageToPremises(actLineId, assistantMessage.id, assistantSeq);
		}
	} catch (err) {
		await log.error('interview', 'Failed to persist interview messages', err);
	}
}

/**
 * Remove the last persisted assistant message from act_line_premises.
 * Called before starting the game so the GM's final "ready to start" message
 * doesn't pollute the interview transcript used for act-plot generation.
 */
export async function removeLastInterviewAssistantMessage(): Promise<void> {
	const actLineId = interviewActLineId;
	if (!actLineId) return;

	const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
	if (!lastAssistant) return;

	await dbActLines.removeMessagesFromPremises(actLineId, [lastAssistant.id]);
}

async function streamWorldBuilderChat(
	history: MessageBase[],
	onUpdate: (state: StreamState) => void,
	abortSignal: AbortSignal,
	providerConfig: ProviderConfig,
	sessionGeneration: number
): Promise<StreamAccumulator> {
	const sessionIsActPlot = actPlotInterview;
	const cachedSystemPrompt = sessionIsActPlot ? cachedInterviewSystemPrompt : cachedWorldBuilderPrompt;
	const phase = wbPhase;
	const templateId = selectedTemplateId;
	const requirementContext = formatRequirementsContextFromLines(requirementsBlock);
	const hiddenContext = [...interviewHiddenContext];
	const capturedInterviewStory = interviewStory;
	const logFilename = logFilePath;
	const fullSystemPrompt = sessionIsActPlot && cachedSystemPrompt ? cachedSystemPrompt : await buildFullWorldBuildPrompt(phase, templateId);
	if (interviewSessionGeneration !== sessionGeneration) {
		throw new DOMException('World Builder session changed', 'AbortError');
	}
	const llmHistory = sessionIsActPlot
		? [...hiddenContext, ...(requirementContext ? [{ role: 'user' as const, content: requirementContext }] : []), ...history]
		: history;

	const requirementTools = buildRequirementTools((category, requirement) =>
		handleRecordRequirement(category, requirement, sessionGeneration)
	);
	const worldBuilderTools = buildWorldBuilderTools((templateId) => handleTemplateSelected(templateId, sessionGeneration));
	const interviewNameTools =
		sessionIsActPlot && capturedInterviewStory ? buildSuggestCharacterNameTools({ story: capturedInterviewStory }) : {};
	const tools: ToolSet =
		!sessionIsActPlot && phase === 'pre-template'
			? { ...worldBuilderTools, ...requirementTools }
			: { ...requirementTools, ...interviewNameTools };

	const [, accumulator] = await Promise.all([
		logWorldBuilderChat({
			systemPrompt: fullSystemPrompt,
			messages: llmHistory,
			logFilename: logFilename ?? undefined,
		}),
		streamChatResponse(fullSystemPrompt, llmHistory, abortSignal, onUpdate, () => {}, providerConfig, tools),
	]);
	// executeStream never throws — errors reject resultMetadata. Await it so
	// connection failures propagate to the caller instead of leaving an empty message.
	await accumulator.resultMetadata;
	return accumulator;
}
