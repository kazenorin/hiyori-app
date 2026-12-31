import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from '../../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

const flags = vi.hoisted(() => ({
	reviewerEnabled: true,
	quickReview: false,
	plotPlannerEnabled: true,
	reevalFrequency: 5,
	phraseHighlighting: false,
}));

const extractImportantPhrasesMock = vi.hoisted(() => vi.fn(async (_text: string) => ['phrase']));
const guardToolsForPhaseMock = vi.hoisted(() => vi.fn((tools: unknown, _phase?: string) => tools));

let testDb: ReturnType<typeof createTestDatabase> | undefined;

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => flags.reviewerEnabled,
	isQuickReview: () => flags.quickReview,
	isPlotPlannerEnabled: () => flags.plotPlannerEnabled,
	getReevaluationFrequency: () => flags.reevalFrequency,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	isPhraseHighlightingEnabled: () => flags.phraseHighlighting,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

vi.mock('#lib/ai/tools/tools.ts', () => ({
	guardToolsForPhase: guardToolsForPhaseMock,
}));

vi.mock('#lib/ai/important-phrases-extractor.ts', () => ({
	extractImportantPhrases: extractImportantPhrasesMock,
}));

vi.mock('#lib/ai/pipeline/phase-executor.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/pipeline/phase-executor.ts')>();
	return { ...actual, executeStreamingPhase: vi.fn() };
});

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import {
	maybeExtractImportantPhrases,
	runEditorTemplateFitter,
	runGamePhases,
	runReconciliationPhase,
	runReviewerEditorPhases,
	runWriterPhase,
	type PipelineRunContext,
	type TrackPhase,
} from '#lib/ai/pipeline/runners.ts';
import { formatActPhaseBoundariesSection, SECTION } from '#lib/definitions/pipeline-sections.ts';
import { turnOfEventsHeader } from '#lib/definitions/common-headers.ts';
import { formatEndingAlignmentSection } from '#lib/definitions/ending-alignment-section.ts';
import { formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { scoreEndingAlignment, type EndingAlignmentEntry } from '#lib/ai/ending-alignment-scoring.ts';
import type { PhasePacing } from '#lib/ai/act-phase-pacing.ts';
import { createPhaseEventRunTracker, type PhaseEventTransition } from '#lib/ai/phase-event-status.ts';
import { createPhaseAdvanceTracker } from '#lib/ai/tools/advance-phase.ts';
import { assembleVariables, createNarrativeOverrides, type NarrativeVariables } from '#lib/ai/narrative-types.ts';
import { getNarrativeDescriptors } from '#lib/ai/descriptors.ts';
import { parseContent } from '#lib/utils/chat-stream-parser/parser.ts';
import { variablesToMarkdown } from '#lib/ai/template-renderer.ts';
import type { ActLineContext, PipelineState, ReliveReconciliationPayload } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { StreamState } from '#lib/ai/chat-callbacks.ts';
import * as pipelineRuns from '#lib/db/pipeline-runs.ts';
import type { PipelineRunRecord } from '#lib/db/pipeline-runs.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPT_FILES = import.meta.glob('../../../fs/*/prompts/writer/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function promptFile(locale: Locale, name: string): string {
	const key = `../../../fs/${locale}/prompts/writer/${name}.md`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled writer prompt not found: ${key}`);
	return text;
}

function headingsOutsideFences(text: string): string[] {
	let inFence = false;
	return text
		.split('\n')
		.filter((line) => {
			if (/^```/.test(line.trim())) inFence = !inFence;
			return !inFence && /^#{1,4}\s/.test(line);
		})
		.map((line) => line.trim());
}

const APPROVED: ReliveReconciliationPayload = {
	sceneTitle: 'The Brass Key',
	background: 'Rain streaks the archive windows at dusk.',
	narrativeBody:
		'Mara closed the ledger and slid the brass key across the table.\n\n"Do you trust me now?" she asked. The lamp guttered between them.',
	cg: 'Close-up of Mara sliding a brass key across a rain-lit wooden table.',
};

const FRESH_TURN_OF_EVENTS = 'Mara shares the brass key and reveals the vault lies beneath the chapel.';
const WRITER_REWRITE = 'WRITER-REWRITTEN PROSE THAT MUST NOT SURVIVE';

const TRANSITION: PhaseEventTransition = {
	title: 'The Vault',
	normalizedTitle: 'the vault',
	fromStatus: 'active',
	toStatus: 'resolved',
	sceneNumber: 10,
};

const PACING: PhasePacing = {
	phase: 'falling-action',
	referenceScenes: 4,
	scenesInPhase: 3,
	overBy: 0,
	graceScenes: 2,
	status: 'within',
};

const BOUNDARIES = [
	{ phase: 'introduction' as const, sceneNumber: 1 },
	{ phase: 'rising-action' as const, sceneNumber: 3 },
	{ phase: 'climax' as const, sceneNumber: 6 },
	{ phase: 'falling-action' as const, sceneNumber: 8 },
];

const ENDING_ALIGNMENT_ENTRIES: EndingAlignmentEntry[] = [
	{ alignment: 'good', points: 4, actPhase: 'falling-action', transitionKind: 'resolving' },
];

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

function makeCallbacks(): PipelineRunContext['sharedParams']['callbacks'] {
	return {
		onPhaseStart: vi.fn(),
		onPhaseStream: vi.fn(),
		onPhaseRetry: vi.fn(),
		onPhaseComplete: vi.fn(),
		onError: vi.fn(),
		onAllComplete: vi.fn(),
	};
}

function makePrompts(locale: Locale): PipelineRunContext['prompts'] {
	return {
		generalInstructions: '',
		mainChatSystemPrompt: '',
		writerOutputTemplate: promptFile(locale, 'writer-output-template'),
		writerRole: promptFile(locale, 'writer-role'),
		characterNamingRules: '',
		guidanceWriterExtractionPrompt: promptFile(locale, 'guidance-writer-extraction-prompt'),
		phaseEventWriterExtractionPrompt: promptFile(locale, 'phase-event-writer-extraction-prompt'),
		epilogueWriterExtractionPrompt: promptFile(locale, 'epilogue-writer-extraction-prompt'),
		reliveReconciliationPrompt: promptFile(locale, 'relive-reconciliation-prompt'),
		reviewerExtractionPrompt: '',
		quickReviewerExtractionPrompt: '',
		editorExtractionPrompt: '',
		guidancePlotPlannerExtractionPrompt: '',
		phaseEventPlotPlannerExtractionPrompt: '',
		guidanceGameMasterExtractionPrompt: '',
		phaseEventGameMasterExtractionPrompt: '',
	};
}

interface MakeCtxOptions {
	locale?: Locale;
	reliveReconciliation?: ReliveReconciliationPayload | null;
}

function makeCtx(opts: MakeCtxOptions = {}): PipelineRunContext {
	const locale = opts.locale ?? 'en';
	const reliveReconciliation = opts.reliveReconciliation === null ? undefined : (opts.reliveReconciliation ?? APPROVED);
	const completedScenes = 9;
	const currentScene = '10';
	return {
		sharedParams: {
			abortSignal: new AbortController().signal,
			callbacks: makeCallbacks(),
			retryConfig: { retryCount: 0, backoffIntervalSeconds: 0 },
		},
		providerConfigs: {
			plotPlanner: { id: 'p', model: 'm' } as never,
			writer: { id: 'w', model: 'm' } as never,
			reviewer: { id: 'r', model: 'm' } as never,
			editor: { id: 'e', model: 'm' } as never,
			gameMaster: { id: 'g', model: 'm' } as never,
			summarizer: undefined,
			minorTaskAgent: { id: 't', model: 'm' } as never,
		},
		prompts: makePrompts(locale),
		effectiveTargetWordCount: '400',
		currentScene,
		completedScenes,
		directorNotes: '',
		reliveReconciliation,
		previousScenePlot: 'previous plot',
		tools: undefined,
		story: {
			storyId: 'story-1',
			storyName: 'Story',
			actLine: {
				id: 'line-1',
				actId: 'act-1',
				name: 'Main Line',
				isMainLine: true,
				createdAt: 0,
				plotMode: 'phaseEvent',
				currentActPhase: 'falling-action',
				actPhaseBoundaries: BOUNDARIES,
				lastPlotGeneration: null,
				actNumber: 1,
				phasePacing: PACING,
				endingAlignmentEntries: ENDING_ALIGNMENT_ENTRIES,
				currentScene: Number(currentScene),
			} as ActLineContext,
		},
		assistant: { messageId: 'msg-10', messageSequence: 20 },
		narrativeOverrides: createNarrativeOverrides(),
		phaseEventTracker: createPhaseEventRunTracker(),
		phaseAdvanceTracker: createPhaseAdvanceTracker(),
		context: {
			worldContent: '',
			actPlot: '',
			previousActSummaries: [],
			summarizationPoint: 0,
			characterProfiles: [],
			actSummaryAtSP: '',
			scenesSections: [],
			plotMode: 'phaseEvent',
		},
		compression: { completedScenes, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

function makeTrackPhase(): { trackPhase: TrackPhase; tracked: string[] } {
	const tracked: string[] = [];
	const trackPhase: TrackPhase = (phaseName, result) => {
		tracked.push(phaseName);
		return result.state;
	};
	return { trackPhase, tracked };
}

function parseWriterVariables(text: string): NarrativeVariables {
	const parsed = parseContent<Record<string, unknown>>(text, getNarrativeDescriptors());
	return assembleVariables(parsed);
}

function rawWriterOutput(withModifiedSceneFields: boolean): string {
	const turnSection = `## ${turnOfEventsHeader()}\n\n${FRESH_TURN_OF_EVENTS}`;
	if (!withModifiedSceneFields) return turnSection;
	return [
		'## Scene Title',
		'',
		'Writer Replacement Title',
		'',
		'## Background',
		'',
		'Writer replacement background',
		'',
		'## Narrative Body',
		'',
		WRITER_REWRITE,
		'',
		turnSection,
		'',
		'## CG',
		'',
		'Writer replacement CG',
	].join('\n');
}

function mockStreamingPhase(script: (params: Parameters<typeof executeStreamingPhase>[0], state: PipelineState) => StreamState | null) {
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		const raw = script(params, state);
		const streamState: StreamState = raw ?? { content: '', reasoning: null, variables: null };
		params.callbacks.onPhaseStream(params.phaseName, streamState);
		const patch = params.buildStateUpdate(streamState);
		return { state: { ...state, ...patch }, streamState, metadata: makeMetadata() };
	});
}

function lockedVariables(): NarrativeVariables {
	return {
		sceneTitle: APPROVED.sceneTitle,
		background: APPROVED.background,
		narrativeBody: APPROVED.narrativeBody,
		turnOfEvents: null,
		cg: APPROVED.cg,
		gameData: null,
	};
}

beforeAll(async () => {
	await loadLocaleStrings('en');
});

beforeEach(() => {
	vi.clearAllMocks();
	flags.reviewerEnabled = true;
	flags.quickReview = false;
	flags.plotPlannerEnabled = true;
	flags.reevalFrequency = 5;
	flags.phraseHighlighting = false;
	extractImportantPhrasesMock.mockResolvedValue(['phrase']);
});

afterEach(() => {
	if (testDb) {
		testDb.close();
		testDb = undefined;
	}
});

describe('relive reconciliation — Reconciliation phase', () => {
	it('runs as RECONCILIATION with the reconciliation prompt, allowEmptyText, locked stream, and preserved tool side-effects', async () => {
		const ctx = makeCtx();
		ctx.prompts.guidanceWriterExtractionPrompt = 'NON-RECONCILIATION-GUIDANCE-MARKER';
		ctx.prompts.phaseEventWriterExtractionPrompt = 'NON-RECONCILIATION-PHASE-EVENT-MARKER';
		const { trackPhase, tracked } = makeTrackPhase();
		const raw = rawWriterOutput(false);

		mockStreamingPhase((params) => {
			if (params.phaseName !== 'RECONCILIATION') throw new Error(`unexpected phase ${params.phaseName}`);
			ctx.phaseEventTracker!.recordTransition(TRANSITION);
			ctx.phaseAdvanceTracker!.recordAdvance('climax');
			return { content: raw, reasoning: null, variables: parseWriterVariables(raw) };
		});

		const result = await runReconciliationPhase(ctx, {}, trackPhase);

		const reconciliationParams = executeStreamingPhaseMock.mock.calls[0]![0];
		expect(reconciliationParams.phaseName).toBe('RECONCILIATION');
		expect(reconciliationParams.allowEmptyText).toBe(true);
		expect(reconciliationParams.providerConfig).toBe(ctx.providerConfigs.writer);
		expect(guardToolsForPhaseMock).toHaveBeenCalledWith(ctx.tools, 'RECONCILIATION');
		expect(tracked).toEqual(['RECONCILIATION']);

		const promptText = reconciliationParams.messages.map((m) => m.content).join('\n---\n');
		expect(promptText).not.toMatch(/\{\{\w+\}\}/);
		expect(promptText).not.toContain('NON-RECONCILIATION-GUIDANCE-MARKER');
		expect(promptText).not.toContain('NON-RECONCILIATION-PHASE-EVENT-MARKER');
		expect(promptText).toContain(`Scene ${ctx.currentScene}`);
		expect(promptText).toContain(APPROVED.sceneTitle);
		expect(promptText).toContain(APPROVED.background);
		expect(promptText).toContain(APPROVED.narrativeBody);
		expect(promptText).toContain(APPROVED.cg);
		expect(promptText).not.toContain('{{turnOfEventsHeader}}');
		expect(promptText).not.toContain(turnOfEventsHeader());
		expect(promptText).not.toContain(FRESH_TURN_OF_EVENTS);
		expect(promptText).toContain('Do NOT rewrite');
		expect(promptText).toContain('advance-phase');
		expect(promptText).toContain('update-phase-event-status');
		expect(promptText).toContain('introduce-character');
		expect(promptText).toContain('end-act');
		expect(promptText).toContain(formatPhasePacingSection(PACING, 'writer'));
		expect(promptText).toContain(formatEndingAlignmentSection(scoreEndingAlignment(ENDING_ALIGNMENT_ENTRIES), 'falling-action', 'writer'));
		expect(promptText).toContain(formatActPhaseBoundariesSection(BOUNDARIES).join('\n'));

		expect(parseWriterVariables(raw).turnOfEvents).toBe(FRESH_TURN_OF_EVENTS);
		const expected = lockedVariables();
		expect(result.writerVariables).toEqual(expected);
		expect(result.writerOutput).toBe(variablesToMarkdown(expected));
		expect(result.writerOutput).not.toContain(FRESH_TURN_OF_EVENTS);
		expect(result.editorVariables).toEqual(expected);
		expect(result.editorOutput).toBe(variablesToMarkdown(expected));
		expect(result.editorOutput).not.toContain(FRESH_TURN_OF_EVENTS);
		const streamCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'RECONCILIATION');
		expect(streamCall).toBeDefined();
		expect(streamCall![1].variables).toEqual(expected);
		expect(streamCall![1].content).toBe(variablesToMarkdown(expected));
		expect(streamCall![1].content).not.toContain(FRESH_TURN_OF_EVENTS);
		expect(result.phaseEventTransitions).toEqual([TRANSITION]);
		expect(result.advancedToPhase).toBe('climax');
	});

	it('throws when ctx.reliveReconciliation is absent', async () => {
		const ctx = makeCtx({ reliveReconciliation: null });
		const { trackPhase, tracked } = makeTrackPhase();

		await expect(runReconciliationPhase(ctx, {}, trackPhase)).rejects.toThrow();

		expect(executeStreamingPhaseMock).not.toHaveBeenCalled();
		expect(tracked).toEqual([]);
	});

	it('forwards non-RECONCILIATION phase streams unchanged through the reconciliation stream lock', async () => {
		const ctx = makeCtx();
		const { trackPhase } = makeTrackPhase();
		const raw = rawWriterOutput(true);
		mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

		await runReconciliationPhase(ctx, {}, trackPhase);

		const reconciliationParams = executeStreamingPhaseMock.mock.calls[0]![0];
		const passthroughState: StreamState = { content: 'other phase', reasoning: 'its reasoning', variables: null };
		reconciliationParams.callbacks.onPhaseStream('EDITOR', passthroughState);
		const otherCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'EDITOR');
		expect(otherCall).toEqual(['EDITOR', passthroughState]);
	});

	it('normalizes blank optional reconciliation fields to null so locked markdown omits blank headers', async () => {
		const ctx = makeCtx({
			reliveReconciliation: {
				sceneTitle: '   ',
				background: '',
				narrativeBody: APPROVED.narrativeBody,
				cg: ' \n ',
			},
		});
		const { trackPhase } = makeTrackPhase();
		mockStreamingPhase(() => null);

		const result = await runReconciliationPhase(ctx, {}, trackPhase);

		const expected = {
			sceneTitle: null,
			background: null,
			narrativeBody: APPROVED.narrativeBody,
			turnOfEvents: null,
			cg: null,
			gameData: null,
		};
		expect(result.writerVariables).toEqual(expected);
		expect(result.editorVariables).toEqual(expected);
		expect(result.writerOutput).toBe(variablesToMarkdown(expected));
		expect(result.editorOutput).toBe(variablesToMarkdown(expected));
		const streamCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'RECONCILIATION');
		expect(streamCall).toBeDefined();
		expect(streamCall![1].variables).toEqual(expected);
		expect(streamCall![1].content).toBe(variablesToMarkdown(expected));
	});

	it('locks all approved scene fields with turnOfEvents null when Writer only emits tool calls and empty text', async () => {
		const ctx = makeCtx();
		const { trackPhase } = makeTrackPhase();
		mockStreamingPhase(() => {
			ctx.phaseEventTracker!.recordTransition(TRANSITION);
			ctx.phaseAdvanceTracker!.recordAdvance('climax');
			return null;
		});

		const result = await runReconciliationPhase(ctx, {}, trackPhase);

		const expected = lockedVariables();
		expect(result.writerVariables).toEqual(expected);
		expect(result.writerVariables?.turnOfEvents).toBeNull();
		expect(result.writerOutput).toBe(variablesToMarkdown(expected));
		expect(result.writerOutput).toContain(APPROVED.sceneTitle);
		expect(result.writerOutput).toContain(APPROVED.background);
		expect(result.writerOutput).toContain(APPROVED.narrativeBody);
		expect(result.writerOutput).toContain(APPROVED.cg);
		expect(result.editorVariables).toEqual(expected);
		expect(result.editorOutput).toBe(variablesToMarkdown(expected));
		const streamCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'RECONCILIATION');
		expect(streamCall).toBeDefined();
		expect(streamCall![1].variables).toEqual(expected);
		expect(streamCall![1].content).toBe(variablesToMarkdown(expected));
		expect(result.phaseEventTransitions).toEqual([TRANSITION]);
		expect(result.advancedToPhase).toBe('climax');
	});

	it('locks approved scene fields verbatim and discards model turnOfEvents even when Writer emits modified prose', async () => {
		const ctx = makeCtx();
		const { trackPhase } = makeTrackPhase();
		const raw = rawWriterOutput(true);
		mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

		const result = await runReconciliationPhase(ctx, {}, trackPhase);

		const parsed = parseWriterVariables(raw);
		expect(parsed.turnOfEvents?.trim()).toBe(FRESH_TURN_OF_EVENTS);
		const expected = lockedVariables();
		expect(result.writerVariables).toEqual(expected);
		expect(result.writerVariables?.turnOfEvents).toBeNull();
		expect(result.writerOutput).toBe(variablesToMarkdown(expected));
		expect(result.writerOutput).not.toContain(WRITER_REWRITE);
		expect(result.writerOutput).not.toContain('Writer Replacement Title');
		expect(result.writerOutput).not.toContain('Writer replacement background');
		expect(result.writerOutput).not.toContain('Writer replacement CG');
		expect(result.writerOutput).not.toContain(FRESH_TURN_OF_EVENTS);
		expect(result.editorVariables).toEqual(expected);
		expect(result.editorOutput).toBe(variablesToMarkdown(expected));

		const streamCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'RECONCILIATION');
		expect(streamCall).toBeDefined();
		expect(streamCall![1].variables).toEqual(expected);
		expect(streamCall![1].content).toBe(variablesToMarkdown(expected));
		expect(streamCall![1].content).not.toContain(WRITER_REWRITE);
		expect(streamCall![1].content).not.toContain(FRESH_TURN_OF_EVENTS);
	});

	it('normal Writer behavior is unchanged when reliveReconciliation is absent', async () => {
		const ctx = makeCtx({ reliveReconciliation: null });
		const { trackPhase, tracked } = makeTrackPhase();
		const raw = rawWriterOutput(true);
		mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

		const result = await runWriterPhase(ctx, {}, trackPhase);

		const writerParams = executeStreamingPhaseMock.mock.calls[0]![0];
		expect(writerParams.phaseName).toBe('WRITER');
		expect(writerParams.allowEmptyText).toBeUndefined();
		expect(guardToolsForPhaseMock).toHaveBeenCalledWith(ctx.tools, 'WRITER');
		expect(tracked).toEqual(['WRITER']);
		expect(result.writerVariables?.sceneTitle).toBe('Writer Replacement Title');
		expect(result.writerVariables?.narrativeBody?.trim()).toBe(WRITER_REWRITE);
	});
});

describe('relive reconciliation — skip Reviewer/Editor and downstream phases', () => {
	it('skips Reviewer and Editor even when isReviewerEnabled() is true, seeding Editor from Writer', async () => {
		flags.reviewerEnabled = true;
		const ctx = makeCtx();
		const { trackPhase, tracked } = makeTrackPhase();
		const vars = lockedVariables();
		const writerOutput = variablesToMarkdown(vars);
		const state: PipelineState = { writerOutput, writerVariables: vars };

		executeStreamingPhaseMock.mockImplementation(async () => {
			throw new Error('Reviewer/Editor must not run in reconciliation mode');
		});

		const result = await runReviewerEditorPhases(ctx, state, trackPhase);

		expect(executeStreamingPhaseMock).not.toHaveBeenCalled();
		expect(tracked).toEqual([]);
		expect(ctx.sharedParams.callbacks.onPhaseStart).not.toHaveBeenCalled();
		expect(ctx.sharedParams.callbacks.onPhaseComplete).not.toHaveBeenCalled();
		expect(result.reviewerOutput).toBeUndefined();
		expect(result.editorOutput).toBe(writerOutput);
		expect(result.editorVariables).toEqual(vars);
		expect(result.editorReasoning).toBeNull();
	});

	it('bypasses the Editor Template Fitter in reconciliation mode', async () => {
		const ctx = makeCtx();
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = { editorOutput: 'locked editor output', editorVariables: null };

		executeStreamingPhaseMock.mockImplementation(async () => {
			throw new Error('Editor Template Fitter must not run in reconciliation mode');
		});

		const result = await runEditorTemplateFitter(ctx, state, trackPhase);

		expect(executeStreamingPhaseMock).not.toHaveBeenCalled();
		expect(tracked).toEqual([]);
		expect(result).toBe(state);
	});

	it('Important Phrases receives the locked narrativeBody after Writer and Editor skip', async () => {
		flags.reviewerEnabled = true;
		flags.phraseHighlighting = true;
		const ctx = makeCtx();
		const { trackPhase } = makeTrackPhase();
		const raw = rawWriterOutput(true);
		mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

		let state = await runReconciliationPhase(ctx, {}, trackPhase);
		state = await runReviewerEditorPhases(ctx, state, trackPhase);
		const onPhrasesExtracted = vi.fn();
		maybeExtractImportantPhrases(state, { ...ctx.sharedParams.callbacks, onPhrasesExtracted });

		expect(extractImportantPhrasesMock).toHaveBeenCalledWith(APPROVED.narrativeBody);
		expect(extractImportantPhrasesMock).not.toHaveBeenCalledWith(WRITER_REWRITE);
		await vi.waitFor(() => expect(onPhrasesExtracted).toHaveBeenCalledWith(['phrase']));
	});

	it('Game Master and Plot Planner receive the locked scene', async () => {
		flags.reviewerEnabled = true;
		flags.plotPlannerEnabled = true;
		const ctx = makeCtx();
		const { trackPhase } = makeTrackPhase();
		const raw = rawWriterOutput(true);
		mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

		const state = await runReconciliationPhase(ctx, {}, trackPhase);

		const captured: Record<string, string[]> = {};
		executeStreamingPhaseMock.mockClear();
		executeStreamingPhaseMock.mockImplementation(async (params, currentState) => {
			captured[params.phaseName] = params.messages.map((m) => m.content);
			const patch: Partial<PipelineState> =
				params.phaseName === 'GAME_MASTER'
					? {
							gameMasterOutput: 'gm output',
							gameData: { activePlotThreads: [], decisionContext: 'Choose', decisions: ['Open the vault'] },
						}
					: { scenePlot: 'next plot' };
			return {
				state: { ...currentState, ...patch },
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});

		await runGamePhases(ctx, state, trackPhase);

		const expectedLockedMarkdown = variablesToMarkdown(lockedVariables());
		for (const phase of ['GAME_MASTER', 'PLOT_PLANNER'] as const) {
			expect(captured[phase], `${phase} messages missing`).toBeDefined();
			const joined = captured[phase]!.join('\n---\n');
			expect(joined, phase).toContain(SECTION.EDITOR_OUTPUT + expectedLockedMarkdown);
			expect(joined, phase).toContain(APPROVED.sceneTitle);
			expect(joined, phase).toContain(APPROVED.background);
			expect(joined, phase).toContain(APPROVED.narrativeBody);
			expect(joined, phase).toContain(APPROVED.cg);
			expect(joined, phase).not.toContain(FRESH_TURN_OF_EVENTS);
			expect(joined, phase).not.toContain(WRITER_REWRITE);
		}
	});
});

describe('relive reconciliation prompt files', () => {
	it.each(LOCALES)('%s: prompt file exists and declares all reconciliation placeholders', (locale) => {
		const prompt = promptFile(locale, 'relive-reconciliation-prompt');
		expect(prompt.trim().length).toBeGreaterThan(0);
		for (const placeholder of [
			'currentScene',
			'sceneTitle',
			'background',
			'narrativeBody',
			'cg',
			'scenePriorities',
			'skipPreviousSceneRead',
			'actPhaseBoundaries',
			'phasePacing',
			'endingAlignment',
			'actConclusion',
			'phaseAdvancement',
		] as const) {
			expect(prompt, `{{${placeholder}}}`).toContain(`{{${placeholder}}}`);
		}
		expect(prompt, '{{turnOfEventsHeader}}').not.toContain('{{turnOfEventsHeader}}');
		expect(prompt).not.toMatch(/turn of events/i);
		expect(prompt).not.toContain('劇情轉折');
		expect(prompt).toContain('advance-phase');
		expect(prompt).toContain('update-phase-event-status');
		expect(prompt).toContain('introduce-character');
		expect(prompt).toContain('end-act');
	});

	it('en and zh-Hant-HK prompts have matching heading structure', () => {
		const levels = (locale: Locale) =>
			headingsOutsideFences(promptFile(locale, 'relive-reconciliation-prompt')).map((h) => h.match(/^#+/)![0]);
		expect(levels('zh-Hant-HK')).toEqual(levels('en'));
	});

	it('en and zh-Hant-HK prompts have matching placeholders', () => {
		const placeholders = (locale: Locale) =>
			[...promptFile(locale, 'relive-reconciliation-prompt').matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
		expect(placeholders('zh-Hant-HK')).toEqual(placeholders('en'));
	});

	it.each(LOCALES)('%s: prompt explicitly forbids rewriting the finalized scene', (locale) => {
		const prompt = promptFile(locale, 'relive-reconciliation-prompt');
		const forbiddenPhrase = locale === 'en' ? 'Do NOT rewrite' : '切勿改寫';
		expect(prompt).toContain(forbiddenPhrase);
	});

	it('resolves localized scene fields and discards model turnOfEvents for zh-Hant-HK too', async () => {
		await loadLocaleStrings('zh-Hant-HK');
		try {
			const ctx = makeCtx({ locale: 'zh-Hant-HK' });
			const { trackPhase } = makeTrackPhase();
			const raw = `## ${turnOfEventsHeader()}\n\n${FRESH_TURN_OF_EVENTS}`;
			mockStreamingPhase(() => ({ content: raw, reasoning: null, variables: parseWriterVariables(raw) }));

			const result = await runReconciliationPhase(ctx, {}, trackPhase);

			const promptText = executeStreamingPhaseMock.mock.calls[0]![0].messages.map((m) => m.content).join('\n---\n');
			expect(promptText).not.toMatch(/\{\{\w+\}\}/);
			expect(promptText).not.toContain(ls('common.headers.turnOfEvents'));
			expect(promptText).not.toContain(FRESH_TURN_OF_EVENTS);
			expect(promptText).toContain(APPROVED.narrativeBody);
			const expected = lockedVariables();
			expect(result.writerVariables).toEqual(expected);
			expect(result.writerVariables?.turnOfEvents).toBeNull();
			expect(result.writerOutput).toBe(variablesToMarkdown(expected));
			expect(result.writerOutput).not.toContain(FRESH_TURN_OF_EVENTS);
			expect(result.editorVariables).toEqual(expected);
			expect(result.editorOutput).toBe(variablesToMarkdown(expected));
			const streamCall = vi.mocked(ctx.sharedParams.callbacks.onPhaseStream).mock.calls.find(([phase]) => phase === 'RECONCILIATION');
			expect(streamCall).toBeDefined();
			expect(streamCall![1].variables).toEqual(expected);
			expect(streamCall![1].content).toBe(variablesToMarkdown(expected));
		} finally {
			await loadLocaleStrings('en');
		}
	});
});

describe('RunInputSnapshot reliveReconciliation persistence', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
	});

	function makeRun(overrides: Partial<PipelineRunRecord> = {}): PipelineRunRecord {
		return {
			messageId: 'msg-relive',
			actLineId: 'line-1',
			storyId: 'story-1',
			kind: 'main',
			state: {},
			phaseMetadata: [],
			inputSnapshot: {
				directorNotes: '',
				completedScenes: 9,
				reliveReconciliation: APPROVED,
			},
			createdAt: 1000,
			updatedAt: 2000,
			...overrides,
		};
	}

	it('persists and reloads reliveReconciliation verbatim', async () => {
		await pipelineRuns.upsertPipelineRun(makeRun());

		const loaded = await pipelineRuns.getPipelineRun('msg-relive');

		expect(loaded).not.toBeNull();
		expect(loaded!.inputSnapshot.reliveReconciliation).toEqual(APPROVED);
		expect(loaded!.inputSnapshot.reliveReconciliation?.narrativeBody).toBe(APPROVED.narrativeBody);
	});
});
