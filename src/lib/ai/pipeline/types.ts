import type { ActPhase, GameDataFields, NarrativeVariables, PhaseName, PlotMode } from '../narrative-types';
import type { StreamResultMetadata } from '../streaming';
import type { ActSummary } from '../act-summary-parser';
import type { ToolSet } from 'ai';
import type { PhaseMetadata, RetryConfig } from '../chat-stream';
import type { ProviderConfig } from '#lib/stores/settings.svelte.ts';
import type { ActLineMeta, ActPhaseBoundary } from '#lib/db/act-lines.ts';
import type { PhasePacing } from '../act-phase-pacing';
import type { PhaseEventTransition, ResolvedPhaseEventState } from '../phase-event-status';
import type { EndingAlignmentEntry } from '../ending-alignment-scoring';

export interface ActLineContext extends ActLineMeta {
	currentActPhase: ActPhase | null;
	actPhaseBoundaries: ActPhaseBoundary[];
	lastPlotGeneration: number | null;
	actNumber: number;
	phasePacing: PhasePacing | null;
	currentScene: number | null;
	/**
	 * Pre-turn ending-alignment points, scoped to the phase-event plot mode.
	 * `null`/`undefined` disables the `### Ending Alignment` section (guidance, epilogue,
	 * non-pipeline contexts); an array (including `[]`) renders it, showing `notAligned` when empty.
	 */
	endingAlignmentEntries?: readonly EndingAlignmentEntry[] | null;
}

export interface PipelineState {
	scenePlot?: string;
	writerOutput?: string;
	writerVariables?: NarrativeVariables | null;
	reviewerOutput?: string;
	editorOutput?: string;
	editorVariables?: NarrativeVariables | null;
	editorReasoning?: string | null;
	gameMasterOutput?: string;
	gameData?: GameDataFields | null;
	actSummary?: string;
	profileCompressionLog?: string;
	/** Last structured-markdown stage body; empty for the tool-calls method. */
	profileMarkdownOutput?: string;
	/** Phase Event status transitions recorded by the Writer during this run. */
	phaseEventTransitions?: PhaseEventTransition[];
	/** Act phase advanced to by the Writer during this turn (deferred commit until finalization). */
	advancedToPhase?: ActPhase;
}

/** Stream state for a single phase during streaming */
export interface PhaseStreamState {
	content: string;
	reasoning: string | null;
	variables: NarrativeVariables | null;
	/** Post-processed display body; only the compressor supplies it. */
	processedContent?: string;
}

/** Terminal compressor context retained by the UI; only this phase supplies it. */
export interface CompressorFailureDetails {
	profileCompressionLog: string;
	profileMarkdownOutput?: string;
	metadata: StreamResultMetadata | undefined;
}

export interface PipelineCallbacks {
	onPhaseStart: (phase: PhaseName) => void;
	onPhaseStream: (phase: PhaseName, streamState: PhaseStreamState) => void;
	onPhaseRetry: (phase: PhaseName, attempt: number, maxAttempts: number) => void;
	onPhaseComplete: (phase: PhaseName, state: PipelineState, metadata?: StreamResultMetadata) => void;
	onPhaseFailed?: (phase: PhaseName, details?: CompressorFailureDetails) => void;
	onError: (phase: PhaseName, error: unknown) => void;
	onPhrasesExtracted?: (phrases: string[]) => void;
	onAllComplete: (state: PipelineState) => void;
}

export interface SummarizerResult {
	actSummary?: ActSummary;
	serializedSummary: string;
	metadata: StreamResultMetadata;
}

export interface CompressorResult {
	metadata: StreamResultMetadata;
}

/** One profile update; omitted fields inherit, `null` clears nullable text, `[]` clears traits. */
export interface ProfileUpdateInput {
	name: string;
	preferredName?: string;
	aliases?: string[];
	logline?: string | null;
	state?: string | null;
	goal?: string | null;
	relationships?: string | null;
	voice?: string | null;
	traits?: string[];
	importance?: number;
}

/** One update-character-profile attempt, as supplied to the tool (observer payload). */
export interface ProfileUpdateAttempt {
	input: ProfileUpdateInput;
	result: string;
	success: boolean;
}

/** Run-scoped mutable state shared between the compressor tool's execute and the background chain. */
export interface ProfileCompressionState {
	completedScenes: number;
	newActSummary: ActSummary | undefined;
	attemptCount: number;
	successCount: number;
	onAttempt?: (attempt: ProfileUpdateAttempt) => void;
}

export interface BackgroundPhaseResults {
	actSummary?: string;
}

/** Player response context. Both fields are present together or both absent. */
export interface PlayerContext {
	playerResponse: string;
	playerMessageId: string;
}

export interface PipelineProviderConfigs {
	plotPlanner: ProviderConfig | undefined;
	writer: ProviderConfig | undefined;
	reviewer: ProviderConfig | undefined;
	editor: ProviderConfig | undefined;
	gameMaster: ProviderConfig | undefined;
	summarizer: ProviderConfig | undefined;
	minorTaskAgent: ProviderConfig | undefined;
}

/** Story identification context. All fields are present together or all absent. */
export interface StoryContext {
	storyId: string;
	storyName: string;
	actLine: ActLineContext;
}

/** Assistant message identification for tool event recording. */
export interface AssistantContext {
	messageId: string;
	messageSequence: number;
}

/** Approved scene fields that reconciliation mode locks verbatim while the Writer reconciles state changes. */
export interface ReliveReconciliationPayload {
	sceneTitle: string;
	background: string;
	narrativeBody: string;
	cg: string;
}

export interface PipelineExecution {
	abortSignal: AbortSignal;
	tools?: ToolSet;
	callbacks: PipelineCallbacks;
	/**
	 * Called after every completed phase step with the latest accumulated
	 * state and phase metadata entries. Used to persist a resumable phase
	 * cache. Failures are logged by the pipeline and never fatal.
	 */
	onPhaseCommit?: (state: PipelineState, phases: PhaseMetadata[]) => void | Promise<void>;
}

export interface CommonPipelineInput {
	execution: PipelineExecution;
	story: StoryContext;
	assistant: AssistantContext;
	completedScenes: number;
	directorNotes: string;
	previousNarrativeVariables: NarrativeVariables | undefined;
	/**
	 * The CURRENT act's latest summary (as of `completedScenes`), consumed by the background
	 * Summarizer. Not derivable from `previousActSummaries` (prior acts) or from
	 * `context.actSummaryAtSP` (the current act, frozen at the older summarization point).
	 */
	latestActSummary: string;
	/** Main runs pass the plot that plans the upcoming scene; undefined for the epilogue. */
	previousScenePlot?: string;
	targetWordCount?: number;
	retryConfig?: RetryConfig;
	/**
	 * Resume support: outputs of phases completed by an earlier (interrupted)
	 * run. Phases whose output already exists are skipped; see the resume
	 * gates in the pipeline README.
	 */
	initialState?: PipelineState;
	/** Phase metadata entries from the earlier run, seeded into the tracker. */
	initialPhases?: PhaseMetadata[];
	/** Shared prompt-prefix context (Tiers 0–2) reused byte-identically by every phase. */
	context: PipelineContext;
	/** Approved finalized scene for relive reconciliation mode; locks scene fields and skips Reviewer/Editor. */
	reliveReconciliation?: ReliveReconciliationPayload;
}

export interface PipelineInput extends CommonPipelineInput {
	player?: PlayerContext;
}

export interface PipelineResult {
	state: PipelineState;
	aggregatedMetadata?: StreamResultMetadata;
	phases?: PhaseMetadata[];
	backgroundPhases?: Promise<BackgroundPhaseResults>;
}
/**
 * Shared prompt-prefix context (Tiers 0–2), assembled once per run by the run manager
 * and reused byte-identically by every phase so their request prefixes are cache-stable.
 */
export interface PipelineContext {
	// --- Tier 0: Main Context (frozen for the act) ---
	/** World document content. */
	worldContent: string;
	/** Act plot markdown for the current act. */
	actPlot: string;
	/** Short summaries of PRIOR acts (the "Story So Far" section), by act number. Excludes the current act. */
	previousActSummaries: { actNumber: number; summary: string }[];
	// --- Tier 1: Summaries (frozen until the summarization point advances) ---
	/**
	 * The last SCENE NUMBER (within the current act) covered by the frozen Summaries snapshot —
	 * one full interval below the current boundary, because the boundary's own summary is only
	 * persisted by the run after it (see `resolveSummariesSnapshot`). This is a scene number,
	 * not a message sequence. `0` means no snapshot resolved, so the Summaries message is
	 * omitted and Scenes start from the act's first scene.
	 */
	summarizationPoint: number;
	/** Latest character profiles; per-scene details at or before `summarizationPoint` are truncated. */
	characterProfiles: string[];
	/**
	 * The CURRENT act's summary, frozen at exactly `summarizationPoint` (scenes 1..SP — the
	 * snapshot persisted on the assistant message for scene SP+1). Distinct from
	 * `previousActSummaries` (prior acts) and `CommonPipelineInput.latestActSummary` (current act,
	 * as of now); not derivable from either.
	 */
	actSummaryAtSP: string;
	// --- Tier 2: Scenes (append-only since the summarization point) ---
	/** Raw scene blocks (title / background / narrative / turn-of-events, with folded player responses). */
	scenesSections: string[];
	/**
	 * The Scene Plot planning the scene being generated, emitted as its own `# Upcoming Scene Plot`
	 * message after Scenes. Volatile (may change every few turns), so it sits outside the append-only Scenes
	 * block. Absent for reduced-scope contexts (e.g. headless regeneration) and the first planning pass.
	 */
	upcomingScenePlot?: string;
	/**
	 * Plot mode of the current act line, selecting the Upcoming Scene Plot guide description
	 * (guidance → Scene Plot, phaseEvent → Phase Events).
	 */
	plotMode: PlotMode;
	/**
	 * Pre-turn tracked statuses (`active` / `resolved`) of Phase Events within the current act phase.
	 * Frozen once per run so `# Upcoming Scene Plot` stays byte-identical across every phase.
	 */
	phaseEventStates?: ResolvedPhaseEventState[];
}
