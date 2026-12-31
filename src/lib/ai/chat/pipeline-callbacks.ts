import { log } from '#lib/logging/logger.ts';
import { isReviewerEnabled } from '#lib/stores/settings.svelte.ts';
import { getErrorMessage } from '#lib/utils/error-handling.ts';
import type { UIMessage } from './types';
import { BACKGROUND_PHASES, type GameDataFields, type NarrativeVariables, type PhaseName, type UIScenePhase } from '../narrative-types';
import type { CompressorFailureDetails, PipelineCallbacks, PipelineState, PhaseStreamState } from '../pipeline/types';
import type { StreamResultMetadata } from '../streaming';
import { mergeTokenFields } from './metadata';
import { toPhaseMetadata } from '../chat-stream';
import { serializeImportantPhrases, updatePersistentMessageMetadata } from './persistence';

/** Merge Editor variables with GM game data into final NarrativeVariables */
export function buildFinalVariables(
	editorVariables: NarrativeVariables | null | undefined,
	gameData: GameDataFields | null | undefined
): NarrativeVariables | undefined {
	if (!editorVariables && !gameData) return undefined;
	return {
		sceneTitle: editorVariables?.sceneTitle ?? null,
		background: editorVariables?.background ?? null,
		narrativeBody: editorVariables?.narrativeBody ?? null,
		turnOfEvents: editorVariables?.turnOfEvents ?? null,
		cg: editorVariables?.cg ?? null,
		gameData: gameData ?? editorVariables?.gameData ?? null,
	};
}

/** Get the display content for a completed phase */
export function getPhaseContent(phase: PhaseName, state: PipelineState): string {
	switch (phase) {
		case 'PLOT_PLANNER':
			return state.scenePlot ?? '';
		case 'WRITER':
			return state.writerOutput ?? '';
		case 'RECONCILIATION':
			return state.editorOutput ?? state.writerOutput ?? '';
		case 'REVIEWER':
			return state.reviewerOutput ?? '';
		case 'EDITOR':
			return state.editorOutput ?? '';
		case 'GAME_MASTER':
			return state.gameMasterOutput ?? '';
		case 'SUMMARIZER':
			return state.actSummary ?? '';
		case 'TEMPLATE_FITTER':
			return '';
		case 'CHARACTER_PROFILE_COMPRESSOR':
			return state.profileMarkdownOutput ?? '';
	}
}

export interface CallbackDeps {
	getCurrentMessage: () => UIMessage;
	setCurrentMessage: (msg: UIMessage) => void;
	onError: (errorMessage: string) => void;
	reviewerEnabled?: boolean;
}

export function createOptionalCallbacks({
	onPhaseStart = () => {},
	onPhaseStream = () => {},
	onPhaseRetry = () => {},
	onPhaseComplete = () => {},
	onPhaseFailed = (_phase, _details) => {},
	onError = (_phase, _err) => {},
	onAllComplete = () => {},
}: Partial<PipelineCallbacks> = {}): PipelineCallbacks {
	return {
		onPhaseStart,
		onPhaseStream,
		onPhaseRetry,
		onPhaseComplete,
		onPhaseFailed,
		onError,
		onAllComplete,
	};
}

export function createPipelineCallbacks(deps: CallbackDeps): PipelineCallbacks {
	const { getCurrentMessage, setCurrentMessage, onError } = deps;
	const reviewerEnabled = deps.reviewerEnabled ?? isReviewerEnabled();

	/** Phases whose stream feeds the message body (content/reasoning/variables). */
	const bodyPhases: PhaseName[] = reviewerEnabled ? ['EDITOR', 'RECONCILIATION'] : ['EDITOR', 'WRITER', 'RECONCILIATION'];
	/** Phases excluded from the `phases` array (no chip, no dialog pane). */
	const hiddenPhases: PhaseName[] = reviewerEnabled ? [] : ['WRITER'];
	/** Phases with an in-flight entry, so a retry reuses it instead of adding another chip. */
	const activePhases = new Set<PhaseName>();

	const updatePhaseInList = (phase: PhaseName, update: Partial<UIScenePhase>): void => {
		const current = getCurrentMessage();
		const phases = [...(current.phases ?? [])];
		const index = phases.findLastIndex((p) => p.phaseName === phase);
		if (index === -1) return;
		phases[index] = { ...phases[index], ...update };
		setCurrentMessage({ ...current, phases });
	};

	const updateEditorMessage = (
		content: string,
		reasoning: string | null | undefined,
		variables: NarrativeVariables | null | undefined
	): void => {
		const current = getCurrentMessage();
		setCurrentMessage({
			...current,
			content,
			reasoning: reasoning ?? current.reasoning,
			variables: variables ?? current.variables,
		});
	};

	return {
		onPhaseStart: (phase: PhaseName) => {
			if (hiddenPhases.includes(phase) || activePhases.has(phase)) return;
			activePhases.add(phase);
			const current = getCurrentMessage();
			const phases = [...(current.phases ?? [])];
			const entry: UIScenePhase = { phaseName: phase, content: '' };
			if (BACKGROUND_PHASES.includes(phase)) {
				phases.push(entry);
			} else {
				const firstBackground = phases.findIndex((p) => BACKGROUND_PHASES.includes(p.phaseName));
				if (firstBackground === -1) phases.push(entry);
				else phases.splice(firstBackground, 0, entry);
			}
			setCurrentMessage({ ...current, phases });
		},
		onPhaseStream: (phase: PhaseName, streamState: PhaseStreamState) => {
			if (bodyPhases.includes(phase)) {
				updateEditorMessage(streamState.content, streamState.reasoning, streamState.variables);
			}
			// Body phases (EDITOR, RECONCILIATION) are dual-routed: their deltas feed
			// the body above AND their own phases entry so the dialog pane streams in lockstep.
			if (!hiddenPhases.includes(phase)) {
				updatePhaseInList(phase, {
					content: streamState.content,
					reasoning: streamState.reasoning ?? undefined,
					...(streamState.processedContent !== undefined && { processedContent: streamState.processedContent }),
				});
			}
		},
		onPhaseRetry: (phase: PhaseName, attempt: number, maxAttempts: number) => {
			updatePhaseInList(phase, { content: `Retrying (attempt ${attempt}/${maxAttempts})...` });
		},
		onPhaseComplete: (phase: PhaseName, pipelineState: PipelineState, metadata?: StreamResultMetadata) => {
			activePhases.delete(phase);
			if (metadata) {
				const current = getCurrentMessage();
				const model = [...metadata.models][0] ?? 'unknown';
				const entry = toPhaseMetadata(phase, metadata, model);
				setCurrentMessage({ ...current, metadata: mergeTokenFields(current.metadata, metadata, entry, model) });
			}
			if (bodyPhases.includes(phase)) {
				const content = pipelineState.editorOutput ?? getCurrentMessage().content;
				updateEditorMessage(content, pipelineState.editorReasoning, pipelineState.editorVariables);
				if (!hiddenPhases.includes(phase)) {
					updatePhaseInList(phase, { content, reasoning: pipelineState.editorReasoning ?? undefined });
				}
				return;
			}
			if (phase === 'TEMPLATE_FITTER') {
				if (pipelineState.editorVariables) {
					updateEditorMessage(
						pipelineState.editorOutput ?? getCurrentMessage().content,
						pipelineState.editorReasoning,
						pipelineState.editorVariables
					);
				} else if (pipelineState.gameData) {
					const current = getCurrentMessage();
					const finalVars = buildFinalVariables(current.variables, pipelineState.gameData);
					setCurrentMessage({ ...current, variables: finalVars ?? current.variables });
				}
				return;
			}

			updatePhaseInList(phase, {
				content: getPhaseContent(phase, pipelineState),
				...(phase === 'CHARACTER_PROFILE_COMPRESSOR' && { processedContent: pipelineState.profileCompressionLog ?? '' }),
			});

			if (phase === 'GAME_MASTER') {
				const current = getCurrentMessage();
				const finalVars = buildFinalVariables(current.variables, pipelineState.gameData);
				setCurrentMessage({ ...current, variables: finalVars ?? current.variables });
			}

			if (phase === 'PLOT_PLANNER' && pipelineState.scenePlot) {
				const current = getCurrentMessage();
				setCurrentMessage({ ...current, scenePlot: pipelineState.scenePlot });
			}
		},
		onPhaseFailed: (phase: PhaseName, details?: CompressorFailureDetails) => {
			activePhases.delete(phase);
			if (phase === 'CHARACTER_PROFILE_COMPRESSOR' && details) {
				updatePhaseInList(phase, { content: details.profileMarkdownOutput ?? '', processedContent: details.profileCompressionLog });
				if (details.metadata) {
					const current = getCurrentMessage();
					const model = [...details.metadata.models][0] ?? 'unknown';
					const entry = toPhaseMetadata(phase, details.metadata, model);
					setCurrentMessage({ ...current, metadata: mergeTokenFields(current.metadata, details.metadata, entry, model) });
				}
				return;
			}
			const current = getCurrentMessage();
			const phases = [...(current.phases ?? [])];
			const index = phases.findLastIndex((p) => p.phaseName === phase);
			if (index === -1) return;
			phases.splice(index, 1);
			setCurrentMessage({ ...current, phases });
		},
		onError: (phase: PhaseName, err: unknown) => {
			const errorMessage = getErrorMessage(err);
			log.error('pipeline', `Phase ${phase} failed: ${errorMessage}`, err);
			onError(errorMessage);
		},
		onAllComplete: (pipelineState: PipelineState) => {
			const current = getCurrentMessage();
			const finalVars = buildFinalVariables(current.variables ?? pipelineState.editorVariables, pipelineState.gameData);
			setCurrentMessage({
				...current,
				content: pipelineState.editorOutput ?? current.content,
				variables: finalVars ?? current.variables,
			});
		},
		onPhrasesExtracted: (phrases: string[]) => {
			const current = getCurrentMessage();
			updatePersistentMessageMetadata(current.id, { importantPhrases: serializeImportantPhrases(phrases) }).catch(async (err) => {
				await log.error('phrase-persist', 'Failed to persist important phrases', err);
			});
			setCurrentMessage({ ...current, importantPhrases: phrases });
		},
	};
}
