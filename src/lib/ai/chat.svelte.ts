import type { ActLineMeta } from '#lib/db/act-lines.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import { getPhaseEventTransitionsForCurrentPhase } from '#lib/db/phase-event-statuses.ts';
import { log } from '#lib/logging/logger.ts';
import { getDefaultPlotMode, getSummarizerProviderConfig, isPhraseHighlightingEnabled } from '#lib/stores/settings.svelte.ts';
import { extractImportantPhrases } from './important-phrases-extractor';
import {
	findLastNonNullSceneNumber,
	getCharacterNames as _getCharacterNames,
	getForkSequence as _getForkSequence,
	getCurrentGameData as _getCurrentGameData,
	getScenePlotForScene as _getScenePlotForScene,
	hasGameDataDecisions,
} from './chat/message-queries';
import {
	backfillImportantPhrases,
	loadActLineMessagesFromDB,
	parseMetadata,
	removeMessagesById,
	removeMessagesFromIndex,
	updatePersistentMessageMetadata,
} from './chat/persistence';
import { parseImportantPhrases, updateMessageFields } from '#lib/db/messages.ts';
import type { ActPhase, GameDataFields, NarrativeVariables, PhaseName } from './narrative-types';
import { emptyVariables } from './narrative-types';
import type { UIMessage } from './chat/types';
import { generateFullSummary, type SummarizerInput, type SummarizerPrompts } from './pipeline/summarizer';
import { loadPrompts } from './pipeline/prompt-loader';
import { runGameMasterRegeneration } from './game-data-regenerator';
import { reducePhaseEventTransitions, type ResolvedPhaseEventState } from './phase-event-status';
import { buildScenesSections } from './pipeline/scenes-builder';
import { sceneWithNumberLabel } from '#lib/definitions/common-labels.ts';
import { backgroundHeader, narrativeBodyHeader, sectionFormat } from '#lib/definitions/common-headers.ts';
import * as runManager from './chat/run-manager';
import type { InterruptedRunInfo } from './chat/run-manager';
import type { PipelineRunKind } from '#lib/db/pipeline-runs.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import type { PipelineContext, ReliveReconciliationPayload } from './pipeline/types';
import { getErrorMessage } from '#lib/utils/error-handling.ts';
import { ensureActPlot } from '#lib/ai/act-plot/index.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/index.ts';
import type { Story } from '#lib/db/stories.ts';
import { ls } from '#lib/localization/index.ts';
import { getReliveEligibility } from '#lib/features/relive/relive-eligibility.ts';

// Re-exported for `+page.svelte` only
export type { UIMessage };
export { getIsActLineEligibleForRelive } from '#lib/features/relive/relive-eligibility.ts';

export interface ChatMutationOptions {
	reliveReconciliation?: ReliveReconciliationPayload;
	rethrowOnError?: boolean;
}

let messages = $state<UIMessage[]>([]);
let displayedActLineId: string | null = null;
/** Reactive mirror of the displayed line's run state — the run-manager registry itself is not reactive. */
let displayedRunStatus = $state<'running' | null>(null);
let displayedRunKind = $state<PipelineRunKind | null>(null);
let displayedStreamingPhases = $state<PhaseName[]>([]);
let error = $state<string | null>(null);
let actEnded = $state(false);
let storyConcluded = $state(false);
let isConcludingStoryOverride = $state(false);
let isBackfilling = $state(false);
let isBackgroundPending = $state(false);
/** Interrupted run awaiting the user's Continue/Discard decision for the displayed line. */
let interruptedRun = $state<InterruptedRunInfo | null>(null);

export function getMessages(): UIMessage[] {
	return messages;
}

export function getDisplayedActLineId(): string | null {
	return displayedActLineId;
}

export async function invalidateReliveSession(actLineId: string | null): Promise<void> {
	if (!actLineId) return;
	try {
		await dbReliveSessions.deleteReliveSessionForActLine(actLineId);
	} catch (err) {
		await log.error('relive-session', 'Failed to delete relive session', err);
	}
}

async function cleanupActLineForChatMutation(actLineId: string): Promise<void> {
	await runManager.cleanupActLine(actLineId, { preserveReliveSession: true });
	await invalidateReliveSession(actLineId);
}

/**
 * Resolves a currently displayed message by id (used by the phase dialog).
 * Live session messages win automatically: the run-manager session view is
 * mirrored into `messages` on every update event, so during a run this
 * returns the live streaming message object.
 */
export function findDisplayedMessage(id: string): UIMessage | undefined {
	return messages.find((m) => m.id === id);
}

/** Re-reads the run registry for the displayed line into reactive state. */
function syncDisplayedRun(): void {
	const session = displayedActLineId ? runManager.getActiveSession(displayedActLineId) : undefined;
	displayedRunStatus = session?.status === 'running' ? 'running' : null;
	displayedRunKind = session?.kind ?? null;
	displayedStreamingPhases = [...(session?.streamingPhases ?? [])];
}

export function getIsStreaming(): boolean {
	return displayedRunStatus === 'running' || isBackgroundPending || isBackfilling;
}

/** Phases currently streaming on the displayed line (spinner source for strip/dialog). */
export function getStreamingPhases(): PhaseName[] {
	return displayedStreamingPhases;
}

export function getIsProcessingBackground(): boolean {
	return isBackgroundPending;
}

export function getIsConcludingStory(): boolean {
	return isConcludingStoryOverride || (displayedRunStatus === 'running' && displayedRunKind === 'epilogue');
}

export function setIsConcludingStory(value: boolean): void {
	isConcludingStoryOverride = value;
}

export function getIsBusy(): boolean {
	return getIsStreaming() || getIsProcessingBackground() || getIsConcludingStory() || interruptedRun !== null;
}

export function getError(): string | null {
	return error;
}

export function getActEnded(): boolean {
	return actEnded;
}

export function getStoryConcluded(): boolean {
	return storyConcluded;
}

export function getInterruptedRun(): InterruptedRunInfo | null {
	return interruptedRun;
}

// Re-exported query functions (delegate to message-queries with module messages)
export { isUserMessage } from './chat/message-queries';
export function getCurrentGameData(): GameDataFields | null {
	return _getCurrentGameData(messages);
}
export function getCharacterNames(): string[] {
	return _getCharacterNames(messages);
}
export async function getForkSequence(actLineId: string, assistantMessageIndex: number): Promise<{ branchSeq: number; name: string }> {
	return _getForkSequence(actLineId, messages, assistantMessageIndex);
}

function setMessages(newMessages: UIMessage[]) {
	messages = newMessages;
}

function mirrorSessionMessage(message: UIMessage): void {
	const idx = messages.findIndex((m) => m.id === message.id);
	if (idx >= 0) {
		messages[idx] = message;
	} else {
		messages = [...messages, message];
	}
}

// --- Run event mirroring: only the displayed act line is reflected in the UI ---

runManager.subscribeRuns((event) => {
	if (event.type === 'background-settled') {
		if (event.actLineId === displayedActLineId) {
			isBackgroundPending = false;
			syncDisplayedRun();
		}
		return;
	}
	const { session } = event;
	if (session.actLineId !== displayedActLineId) return;
	syncDisplayedRun();

	if (event.type === 'update') {
		mirrorSessionMessage(session.message);
		return;
	}

	switch (session.status) {
		case 'completed':
			mirrorSessionMessage(session.message);
			isBackgroundPending = runManager.isProcessingBackgroundPhases(session.actLineId);
			if (event.actEnded) actEnded = true;
			if (event.storyConcluded) storyConcluded = true;
			break;
		case 'interrupted':
		case 'failed': {
			setMessages(messages.filter((m) => m.id !== session.message.id));
			if (session.status === 'failed' && session.error) error = session.error;
			void runManager.getInterruptedRunInfo(session.actLineId).then((info) => {
				if (displayedActLineId === session.actLineId) interruptedRun = info;
			});
			break;
		}
		case 'discarded':
			setMessages(messages.filter((m) => m.id !== session.message.id));
			if (interruptedRun?.record.messageId === session.messageId) interruptedRun = null;
			break;
		default:
			break;
	}
});

export async function sendMessage(
	actLineId: string,
	message: string,
	rewriteDirectorNote?: string,
	options?: ChatMutationOptions
): Promise<void> {
	if (message.trim().length === 0) {
		await log.warn('send-message', 'Called with no message body.');
		return;
	}
	const reliveReconciliation = options?.reliveReconciliation;
	displayedActLineId = actLineId;
	displayedRunStatus = 'running';
	displayedRunKind = 'main';
	error = null;
	try {
		const { userMessage, assistantMessage } = await runManager.startMainRun({
			actLineId,
			message,
			rewriteDirectorNote,
			...(reliveReconciliation ? { reliveReconciliation } : {}),
		});
		if (!reliveReconciliation) await invalidateReliveSession(actLineId);
		setMessages(userMessage ? [...messages, userMessage, assistantMessage] : [...messages, assistantMessage]);
		syncDisplayedRun();
	} catch (err) {
		error = getErrorMessage(err);
		syncDisplayedRun();
		await log.error('send-message', 'Failed to start run', err);
		if (options?.rethrowOnError) throw err;
	}
}

export async function sendInitialNarration(actLineId: string, rewriteDirectorNote?: string, options?: ChatMutationOptions): Promise<void> {
	const reliveReconciliation = options?.reliveReconciliation;
	displayedActLineId = actLineId;
	displayedRunStatus = 'running';
	displayedRunKind = 'main';
	setMessages([]);
	error = null;
	try {
		const { assistantMessage } = await runManager.startMainRun({
			actLineId,
			rewriteDirectorNote,
			...(reliveReconciliation ? { reliveReconciliation } : {}),
		});
		if (!reliveReconciliation) await invalidateReliveSession(actLineId);
		setMessages([assistantMessage]);
		syncDisplayedRun();
	} catch (err) {
		error = getErrorMessage(err);
		syncDisplayedRun();
		await log.error('send-message', 'Failed to start initial narration', err);
		if (options?.rethrowOnError) throw err;
	}
}

export function stopStreaming(): void {
	if (displayedActLineId) runManager.abortRun(displayedActLineId);
}

/** Continue an interrupted run from its cached phases. */
export async function continueInterruptedRun(): Promise<void> {
	const actLineId = displayedActLineId;
	if (!actLineId || !interruptedRun) return;
	displayedRunStatus = 'running';
	displayedRunKind = interruptedRun.record.kind;
	interruptedRun = null;
	error = null;
	try {
		const draftMessage = await runManager.resumeInterruptedRun(actLineId);
		if (draftMessage) setMessages([...messages, draftMessage]);
		// Resume may be a no-op (stale cache auto-discarded) — re-read the registry either way.
		syncDisplayedRun();
	} catch (err) {
		error = getErrorMessage(err);
		syncDisplayedRun();
		// The cache row is still there — keep offering Continue/Discard.
		interruptedRun = await runManager.getInterruptedRunInfo(actLineId);
		await log.error('resume-run', 'Failed to resume interrupted run', err);
	}
}

/** Discard an interrupted run and its phase cache. */
export async function discardInterruptedRun(): Promise<void> {
	const actLineId = displayedActLineId;
	if (!actLineId) return;
	interruptedRun = null;
	await runManager.discardRun(actLineId);
}

export async function runEpilogueFlow(actLineId: string, rewriteDirectorNote?: string): Promise<void> {
	displayedActLineId = actLineId;
	displayedRunStatus = 'running';
	displayedRunKind = 'epilogue';
	error = null;
	try {
		const { assistantMessage } = await runManager.startEpilogueRun({ actLineId, rewriteDirectorNote });
		setMessages([...messages, assistantMessage]);
		syncDisplayedRun();
	} catch (err) {
		error = getErrorMessage(err);
		syncDisplayedRun();
		await log.error('epilogue', 'Failed to start epilogue run', err);
	}
}

export function resetActEnded(): void {
	actEnded = false;
	storyConcluded = false;
}

export async function loadActLineMessages(actLineId: string): Promise<void> {
	displayedActLineId = actLineId;
	syncDisplayedRun();
	interruptedRun = null;
	error = null;
	isBackgroundPending = runManager.isProcessingBackgroundPhases(actLineId);

	const loaded = await loadActLineMessagesFromDB(actLineId);
	setMessages(loaded);

	actEnded = await dbActLines.isActLineEnded(actLineId);
	storyConcluded = await dbActLines.isEpilogueWritten(actLineId);

	// Re-attach to a live run continuing in the background (e.g. after a story switch).
	const active = runManager.getActiveSession(actLineId);
	if (active) {
		mirrorSessionMessage(active.message);
		return;
	}

	// Surface an interrupted run left behind by an app restart or a stop.
	const pending = await runManager.getInterruptedRunInfo(actLineId);
	if (pending) {
		interruptedRun = pending;
		return;
	}

	const actLine = await dbActLines.getActLine(actLineId);
	if (actLine) {
		await regenerateMissingMetadata(actLine, messages);
	}

	if (isPhraseHighlightingEnabled()) {
		await backfillImportantPhrases(messages, {
			extract: extractImportantPhrases,
			persist: updatePersistentMessageMetadata,
		});
	}
}

export async function clearMessages(): Promise<void> {
	displayedActLineId = null;
	syncDisplayedRun();
	setMessages([]);
	error = null;
	interruptedRun = null;
	actEnded = false;
	storyConcluded = false;
	isBackgroundPending = false;
}

export function updateMessageInState(
	messageId: string,
	updates: { content?: string; variables?: NarrativeVariables; scenePlot?: string }
): void {
	const idx = messages.findIndex((m) => m.id === messageId);
	if (idx === -1) return;
	messages[idx] = {
		...messages[idx],
		...(updates.content !== undefined && { content: updates.content }),
		...(updates.variables !== undefined && { variables: updates.variables }),
		...(updates.scenePlot !== undefined && { scenePlot: updates.scenePlot }),
	};
}

export async function regenerateLastResponse(actLineId: string, messageId: string, directorRewriteRequest?: string): Promise<void> {
	const currentMessages = [...messages];
	const lastAssistantMsgIdx = currentMessages.findLastIndex((m) => m.role === 'assistant');
	if (lastAssistantMsgIdx === -1) return;

	const targetMessageIdx = currentMessages.findIndex((m) => m.id === messageId);
	if (targetMessageIdx !== lastAssistantMsgIdx) {
		error = 'Message state is stale, reloading messages from database.';
		await loadActLineMessages(actLineId);
		return;
	}

	const lastAssistantMessage = currentMessages[lastAssistantMsgIdx];

	let rewriteDirectorNote: string | undefined;
	if (directorRewriteRequest) {
		const originalNarrativeBody = lastAssistantMessage.variables?.narrativeBody ?? '';
		const sceneNumber = lastAssistantMessage.sceneNumber ?? 0;
		rewriteDirectorNote = ls('common.descriptions.directorRewriteRequest', {
			sceneNumber: String(sceneNumber),
			originalNarrativeBody,
			directorRewriteRequest,
		});
	}

	// If the assistant message is the first message, regenerate as initial narration
	if (lastAssistantMsgIdx === 0) {
		await cleanupActLineForChatMutation(actLineId);
		const removed = await removeMessagesById(actLineId, [messageId]);
		if (!removed) {
			await loadActLineMessages(actLineId);
			return;
		}
		// sendInitialNarration will reset `messages` array
		await sendInitialNarration(actLineId, rewriteDirectorNote);
		return;
	}

	// If this is an epilogue, remove and re-run the epilogue flow
	if (await dbActLines.isEpilogueWritten(actLineId)) {
		await cleanupActLineForChatMutation(actLineId);
		const removed = await removeMessagesById(actLineId, [messageId]);
		if (!removed) {
			await loadActLineMessages(actLineId);
			return;
		}
		await runEpilogueFlow(actLineId, rewriteDirectorNote);
		return;
	}

	// The message before the assistant must be a user message
	const exchangeStartIdx = lastAssistantMsgIdx - 1;
	if (currentMessages[exchangeStartIdx].role !== 'user') {
		await log.warn('regenerate-last-response', 'No user message found before assistant message');
		error = 'Cannot regenerate: no user message found before the assistant response.';
		await loadActLineMessages(actLineId);
		return;
	}

	const userMessageContent = currentMessages[exchangeStartIdx].content;

	await cleanupActLineForChatMutation(actLineId);
	const { remaining } = await removeMessagesFromIndex(actLineId, messages, exchangeStartIdx);
	setMessages(remaining);

	// Send the new response first (safe — original data intact on failure)
	try {
		await sendMessage(actLineId, userMessageContent, rewriteDirectorNote);
	} catch (err) {
		await log.error('regenerate-last-response', 'Failed to regenerate response', err);
		await loadActLineMessages(actLineId);
		return;
	}
}

/**
 * Apply a finished Relive scene to the latest eligible scene on the act line.
 * Mirrors `regenerateLastResponse`'s rewind while preserving the Relive session row
 * until `startMainRun` has durably persisted the reconciliation snapshot.
 */
export async function applyReliveToLatestScene(
	actLineId: string,
	targetMessageId: string,
	payload: ReliveReconciliationPayload
): Promise<void> {
	const eligibility = await getReliveEligibility(actLineId, targetMessageId);
	if (!eligibility.eligible || !eligibility.targetMessage || eligibility.targetIndex === null) {
		switch (eligibility.reason) {
			case 'ended':
				throw new Error('Cannot apply relive: the act line has ended.');
			case 'epilogue':
				throw new Error('Cannot apply relive: epilogue scenes cannot be relived.');
			case 'trailing-user':
			case 'not-latest':
				throw new Error('Cannot apply relive: target message is not the latest eligible scene on this act line.');
			default:
				throw new Error('Cannot apply relive: target scene is not eligible for reconciliation.');
		}
	}

	const currentMessages: UIMessage[] = eligibility.messages.map((message) => ({
		id: message.id,
		sequence: message.sequence,
		role: message.role,
		content: message.content,
		reasoning: message.reasoning,
		metadata: parseMetadata(message.metadata),
		sceneNumber: message.sceneNumber ?? 0,
		variables: message.variables,
		actSummary: message.actSummary,
		scenePlot: message.scenePlot,
		importantPhrases: parseImportantPhrases(message.importantPhrases),
	}));
	const targetMessageIdx = eligibility.targetIndex;

	// Scene 1 (opening narration): remove the assistant message and regenerate as initial narration.
	if (targetMessageIdx === 0) {
		await runManager.cleanupActLine(actLineId, { preserveReliveSession: true });
		const removed = await removeMessagesById(actLineId, [targetMessageId]);
		if (!removed) {
			throw new Error('Failed to remove the relived scene before applying reconciliation.');
		}
		await sendInitialNarration(actLineId, undefined, { reliveReconciliation: payload, rethrowOnError: true });
		return;
	}

	// Normal scene: rewind from the player message that led into the target assistant message.
	const exchangeStartIdx = targetMessageIdx - 1;
	const userMessage = currentMessages[exchangeStartIdx];
	if (!userMessage || userMessage.role !== 'user') {
		throw new Error('Cannot apply relive: no player message found before the target scene.');
	}
	const userMessageContent = userMessage.content;

	await runManager.cleanupActLine(actLineId, { preserveReliveSession: true });
	const { success, remaining } = await removeMessagesFromIndex(actLineId, currentMessages, exchangeStartIdx);
	if (!success) {
		throw new Error('Failed to remove the relived exchange before applying reconciliation.');
	}
	setMessages(remaining);
	await sendMessage(actLineId, userMessageContent, undefined, { reliveReconciliation: payload, rethrowOnError: true });
}

export async function deleteLastExchange(actLineId: string): Promise<boolean> {
	if (messages.length === 0) return false;

	let fromIdx = messages.length - 1;
	while (fromIdx >= 0 && messages[fromIdx].role !== 'user') {
		fromIdx--;
	}

	// An assistant-only line (the act's opening narration) has no player turn to anchor
	// on; the whole line is the exchange.
	if (fromIdx === -1) fromIdx = 0;
	while (fromIdx > 0 && messages[fromIdx - 1].role === 'user') {
		fromIdx--;
	}

	await cleanupActLineForChatMutation(actLineId);
	const { success, remaining } = await removeMessagesFromIndex(actLineId, messages, fromIdx);
	if (success) setMessages(remaining);
	return success;
}

/**
 * Error-state fallback: deletes trailing user messages when the last message
 * is a user message (i.e., no assistant response was ever generated).
 * Also removes any consecutive user messages immediately before it.
 */
export async function deleteOrphanedUserMessages(actLineId: string): Promise<void> {
	if (messages.length === 0) return;
	if (messages.at(-1)?.role !== 'user') return;

	let lastUserMsgIdx = messages.length - 1;
	while (lastUserMsgIdx > 0 && messages[lastUserMsgIdx - 1].role === 'user') {
		lastUserMsgIdx--;
	}

	await cleanupActLineForChatMutation(actLineId);
	const { success, remaining } = await removeMessagesFromIndex(actLineId, messages, lastUserMsgIdx);
	if (success) setMessages(remaining);
}

// --- Metadata backfill for messages whose background phases never completed ---

async function regenerateMissingMetadata(actLine: ActLineMeta, msgs: UIMessage[]): Promise<void> {
	const lastAssistantIdx = msgs.findLastIndex((m) => m.role === 'assistant');
	if (lastAssistantIdx === -1) return;

	const lastAssistant = msgs[lastAssistantIdx];
	if (!lastAssistant.content.trim()) return;
	if (await dbActLines.hasEventForMessage(lastAssistant.id, 'epilogue-written')) return;

	const needsSummary = !lastAssistant.actSummary;
	const needsGameData = !hasGameDataDecisions(lastAssistant.variables?.gameData);

	if (!needsSummary && !needsGameData) return;

	const abortController = new AbortController();
	isBackfilling = true;
	try {
		const story = await dbActLines.getStoryForActLine(actLine.id);
		if (!story) return;

		if (needsSummary) {
			await regenerateActSummary(story, msgs, lastAssistantIdx, abortController);
		}

		if (needsGameData) {
			await regenerateGameData(story, actLine, msgs, lastAssistantIdx, abortController);
		}
	} catch (err) {
		await log.error('regenerate-metadata', 'Failed to regenerate missing metadata', err);
	} finally {
		isBackfilling = false;
	}
}

async function regenerateActSummary(
	story: Story,
	msgs: UIMessage[],
	assistantIdx: number,
	abortController: AbortController
): Promise<void> {
	const assistantMsg = msgs[assistantIdx];
	const providerConfig = getSummarizerProviderConfig();
	if (!providerConfig?.model) {
		await log.warn('regenerate-metadata', 'No summarizer provider configured, skipping act summary regeneration');
		return;
	}

	const completedScenes = assistantMsg.sceneNumber ?? findLastNonNullSceneNumber(msgs) ?? 1;
	const transcript = buildTranscriptFromMessages(msgs);

	const summarizerInput: SummarizerInput = {
		completedScenes,
		previousNarrativeVariables: assistantMsg.variables,
		providerConfig,
		abortSignal: abortController.signal,
		transcript,
		// following not needed because we have full transcript
		actSummary: '',
		player: undefined,
	};

	const summarizerPrompts: SummarizerPrompts = await loadPrompts(story.id, story.name);
	const result = await generateFullSummary(summarizerInput, summarizerPrompts);

	if (result.serializedSummary) {
		msgs[assistantIdx] = { ...assistantMsg, actSummary: result.serializedSummary };
		messages = [...msgs];
		await updatePersistentMessageMetadata(assistantMsg.id, { actSummary: result.serializedSummary });
	}
}

function buildTranscriptFromMessages(msgs: UIMessage[]): { role: 'user' | 'assistant'; content: string }[] {
	const transcript: { role: 'user' | 'assistant'; content: string }[] = [];
	for (const msg of msgs) {
		if (msg.role === 'assistant') {
			const body = msg.variables?.narrativeBody?.trim();
			const background = msg.variables?.background?.trim();
			const content =
				body && body.length > 0
					? background
						? `${sectionFormat(backgroundHeader())}${background}\n\n${sectionFormat(narrativeBodyHeader())}${body}`
						: body
					: msg.content;
			const prefix = msg.sceneNumber ? sceneWithNumberLabel(msg.sceneNumber) + '\n' : '';
			transcript.push({ role: 'assistant' as const, content: prefix + content });
		} else if (msg.role === 'user') {
			transcript.push({ role: 'user' as const, content: msg.content });
		}
	}
	return transcript;
}

async function regenerateGameData(
	story: Story,
	actLine: ActLineMeta,
	msgs: UIMessage[],
	assistantIdx: number,
	abortController: AbortController
): Promise<void> {
	const assistantMsg = msgs[assistantIdx];
	const plotMode = actLine.plotMode ?? getDefaultPlotMode();
	const currentSceneNumber = assistantMsg.sceneNumber ?? 1;
	const completedScenes = currentSceneNumber - 1;
	// Everything before the message being regenerated: scenes 1..N-1 plus the player turn
	// that triggered it, matching what a live GM run folds into its shared prefix.
	const priorMessages = msgs.slice(0, assistantIdx);
	const seq = await dbActLines.getMessageSequence(actLine.id, assistantMsg.id);
	let phaseEventStates: ResolvedPhaseEventState[] | undefined;
	let previousScenePlot: string | undefined;
	let advancedToPhase: ActPhase | null = null;
	if (plotMode === 'phaseEvent' && seq !== null) {
		const [minPlotSequence, transitions, transitionPhase] = await Promise.all([
			dbActLines.getLatestPhaseTransitionSequence(actLine.id, { beforeSequence: seq }),
			getPhaseEventTransitionsForCurrentPhase(actLine.id, { upToSequence: seq }),
			dbActLines.getPhaseTransitionAtSequence(actLine.id, seq),
		]);
		previousScenePlot = _getScenePlotForScene(priorMessages, completedScenes, plotMode, { minSequence: minPlotSequence });
		advancedToPhase = transitionPhase;
		const reduced = reducePhaseEventTransitions(transitions);
		if (reduced.length > 0) phaseEventStates = reduced;
	} else {
		previousScenePlot = _getScenePlotForScene(priorMessages, completedScenes, plotMode);
	}

	// Rebuild the shared-prefix context so the GM sees the same Tiers 0–2 a live run would.
	// Character profiles and prior-act summaries are not fetched for a one-off regeneration.
	const worldContent = await ensureWorldFile(story.id, story.name, abortController.signal);
	const actPlot = await ensureActPlot({ story, actLine, worldContent, abortSignal: abortController.signal });
	const context: PipelineContext = {
		worldContent,
		actPlot,
		previousActSummaries: [],
		summarizationPoint: 0,
		characterProfiles: [],
		actSummaryAtSP: '',
		scenesSections: buildScenesSections(priorMessages, 1),
		upcomingScenePlot: previousScenePlot,
		plotMode,
		...(phaseEventStates && { phaseEventStates }),
	};

	const gameData = await runGameMasterRegeneration({
		story,
		actLine,
		actNumber: 1,
		sceneNumber: currentSceneNumber,
		editorOutput: assistantMsg.content,
		context,
		abortSignal: abortController.signal,
		...(seq !== null ? { messageSequence: seq } : {}),
		...(advancedToPhase
			? {
					advancedToPhase,
					...(assistantMsg.scenePlot ? { newPhaseScenePlot: assistantMsg.scenePlot } : {}),
				}
			: {}),
	});

	if (gameData) {
		const existingVars = assistantMsg.variables ?? emptyVariables();
		const updatedVars: NarrativeVariables = { ...existingVars, gameData };
		msgs[assistantIdx] = { ...assistantMsg, variables: updatedVars };
		messages = [...msgs];
		await updateMessageFields(assistantMsg.id, { variables: JSON.stringify(updatedVars) });
	}
}
