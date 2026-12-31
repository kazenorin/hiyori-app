import { describe, it, expect, vi, beforeEach } from 'vitest';

const settingsMock = vi.hoisted(() => ({ reviewerEnabled: false }));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: {
		targetWordCount: 400,
		importantPhraseHighlighting: false,
		summarizationPointInterval: 10,
		characterProfileImportanceThreshold: 3,
		characterProfileMaxIncluded: 20,
	},
	getDefaultPlotMode: () => 'guidance',
	getMainProviderConfig: () => ({ id: 'main', model: 'test-model', apiKey: 'k' }),
	getSummarizerProviderConfig: () => ({ id: 'sum', model: 'sum-model', apiKey: 'k' }),
	isDirectorModeEnabled: () => false,
	isInventoryAvailable: () => false,
	isReviewerEnabled: () => settingsMock.reviewerEnabled,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

vi.mock('#lib/logging/chat-logger.ts', () => ({ logMainChat: vi.fn(async () => {}) }));
vi.mock('#lib/ai/pipeline/index.ts', () => ({ runPipeline: vi.fn(), runEpiloguePipeline: vi.fn() }));
vi.mock('#lib/ai/world-generator/index.ts', () => ({ ensureWorldFile: vi.fn(async () => 'world') }));
vi.mock('#lib/ai/act-plot/index.ts', () => ({ ensureActPlot: vi.fn(async () => 'plot') }));
vi.mock('#lib/localization/index.ts', () => ({ loadLocaleStrings: vi.fn(async () => {}), ls: (k: string) => k }));
vi.mock('#lib/fs/prompt-loader.ts', () => ({ setActiveLocale: vi.fn() }));
vi.mock('#lib/db/database.ts', () => ({ initDatabase: vi.fn(), getDatabase: () => ({ flush: vi.fn(async () => {}) }) }));
vi.mock('#lib/db/act-lines.ts', () => ({
	getStoryForActLine: vi.fn(async () => ({ id: 'story-1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 })),
	getActLine: vi.fn(async () => ({ id: 'line-1', actId: 'act-1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'guidance' })),
	getLastSceneNumber: vi.fn(async () => 0),
	getMessageSequence: vi.fn(async () => null),
	getNextSequence: vi.fn(async () => 1),
	getActNumberForActLine: vi.fn(async () => 1),
	getActPhase: vi.fn(async () => null),
	getActPhaseBoundaries: vi.fn(async () => []),
	getLastPlotGeneration: vi.fn(async () => null),
	getLatestPhaseTransitionSequence: vi.fn(async () => 0),
	isActLineEnded: vi.fn(async () => false),
	deleteEventsForMessage: vi.fn(async () => {}),
	recordPlotGeneration: vi.fn(async () => {}),
	recordActPhaseTransition: vi.fn(async () => {}),
	recordEpilogueWritten: vi.fn(async () => {}),
	getActLinesForAct: vi.fn(async () => []),
	getEndingType: vi.fn(async () => null),
	hasEventForMessage: vi.fn(async () => false),
}));
vi.mock('#lib/db/phase-event-statuses.ts', () => ({
	deletePhaseEventStatusesForMessage: vi.fn(async () => {}),
	getPhaseEventAlignmentPoints: vi.fn(async () => []),
	getPhaseEventTransitionsForCurrentPhase: vi.fn(async () => []),
	hasPhaseEventStatusesForMessage: vi.fn(async () => false),
	recordPhaseEventStatuses: vi.fn(async () => {}),
}));
vi.mock('#lib/db/pipeline-runs.ts', () => ({
	getPipelineRunForActLine: vi.fn(async () => null),
	upsertPipelineRun: vi.fn(async () => {}),
	updatePipelineRunIfExists: vi.fn(async () => true),
	deletePipelineRun: vi.fn(async () => {}),
	getPipelineRun: vi.fn(async () => null),
	getPipelineRunsForStory: vi.fn(async () => []),
	deletePipelineRunsForActLine: vi.fn(async () => {}),
	deletePipelineRunsForAct: vi.fn(async () => {}),
	deletePipelineRunsForStory: vi.fn(async () => {}),
}));
vi.mock('#lib/db/relive-sessions.ts', () => ({
	deleteReliveSessionForActLine: vi.fn(async () => {}),
	deleteReliveSessionsForAct: vi.fn(async () => {}),
	deleteReliveSessionsForStory: vi.fn(async () => {}),
}));
vi.mock('#lib/db/director-notes.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/db/director-notes.ts')>();
	return { ...actual, getDirectorNotes: vi.fn(async () => []) };
});
vi.mock('#lib/db/messages.ts', () => ({ getMessagesByIds: vi.fn(async () => []) }));
vi.mock('#lib/db/acts.ts', () => ({ traceActLineChain: vi.fn(async () => []) }));
vi.mock('#lib/db/character-profiles.ts', () => ({ getLatestProfilesByActLine: vi.fn(async () => []) }));
vi.mock('#lib/db/inventory.ts', () => ({ deleteInventoryByMessages: vi.fn(async () => {}) }));
vi.mock('#lib/db/message-phases.ts', () => ({
	upsertMessagePhases: vi.fn(async () => {}),
	getPhasesForMessages: vi.fn(async () => new Map()),
	deletePhasesForMessages: vi.fn(async () => {}),
}));
vi.mock('#lib/ai/chat/persistence.ts', () => ({
	loadActLineMessagesFromDB: vi.fn(async () => []),
	persistMessage: vi.fn(async () => {}),
	persistUserMessage: vi.fn(async () => ({ id: 'user-1', role: 'user', content: 'hi', sceneNumber: 0 })),
	updateLastPlotGeneration: vi.fn(async () => {}),
	updatePersistentMessageMetadata: vi.fn(async () => {}),
	serializeImportantPhrases: (phrases: string[]) => phrases.join('\n'),
}));

import {
	abortRun,
	cleanupAct,
	cleanupActLine,
	cleanupStory,
	draftMessageFromRecord,
	getActiveSession,
	resumeInterruptedRun,
	resumedSessionMessage,
	startEpilogueRun,
	startMainRun,
	subscribeRuns,
	trackStreamingPhase,
	type RunEvent,
} from '#lib/ai/chat/run-manager.ts';
import { runEpiloguePipeline, runPipeline } from '#lib/ai/pipeline/index.ts';
import { loadActLineMessagesFromDB, persistMessage, updatePersistentMessageMetadata } from '#lib/ai/chat/persistence.ts';
import { fileLog, log } from '#lib/logging/logger.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbPhaseEventStatuses from '#lib/db/phase-event-statuses.ts';
import * as dbMessagePhases from '#lib/db/message-phases.ts';
import * as dbPipelineRuns from '#lib/db/pipeline-runs.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import type { PipelineRunRecord } from '#lib/db/pipeline-runs.ts';
import type { PipelineCallbacks } from '#lib/ai/pipeline/types.ts';
import type { GameDataFields, NarrativeVariables, PhaseName } from '#lib/ai/narrative-types.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';

const vars = (over: Partial<NarrativeVariables>): NarrativeVariables => ({
	sceneTitle: null,
	background: null,
	narrativeBody: null,
	turnOfEvents: null,
	cg: null,
	gameData: null,
	...over,
});

const gameData = (over: Partial<GameDataFields>): GameDataFields => ({
	activePlotThreads: [],
	decisionContext: null,
	decisions: [],
	...over,
});

function makeRecord(
	state: PipelineRunRecord['state'],
	completedScenes = 2,
	phaseMetadata: PipelineRunRecord['phaseMetadata'] = []
): PipelineRunRecord {
	return {
		messageId: 'msg-1',
		actLineId: 'line-1',
		storyId: 'story-1',
		kind: 'main',
		state,
		phaseMetadata,
		inputSnapshot: { directorNotes: '', completedScenes },
		createdAt: 0,
		updatedAt: 0,
	};
}

function phaseEntry(phaseName: string): PipelineRunRecord['phaseMetadata'][number] {
	return { phaseName, model: 'm', finishReason: 'stop', inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0 };
}

describe('draftMessageFromRecord', () => {
	it('derives the scene number from completedScenes', () => {
		const draft = draftMessageFromRecord(makeRecord({ writerOutput: 'draft' }, 4));
		expect(draft.sceneNumber).toBe(5);
		expect(draft.id).toBe('msg-1');
		expect(draft.role).toBe('assistant');
	});

	it('uses writer output as content and lists the writer phase when only the writer completed', () => {
		const draft = draftMessageFromRecord(makeRecord({ writerOutput: 'a rough draft' }));
		expect(draft.content).toBe('a rough draft');
		expect(draft.phases).toEqual([{ phaseName: 'WRITER', content: 'a rough draft' }]);
		expect(draft.variables).toBeUndefined();
	});

	it('prefers editor output for content and merges editor variables with game data', () => {
		const record = makeRecord({
			writerOutput: 'rough',
			reviewerOutput: 'review notes',
			editorOutput: 'polished',
			editorVariables: vars({ sceneTitle: 'Title', narrativeBody: 'Body' }),
			gameData: gameData({ decisions: ['Go left'] }),
		});
		const draft = draftMessageFromRecord(record);

		expect(draft.content).toBe('polished');
		expect(draft.phases?.map((p) => p.phaseName)).toEqual(['WRITER', 'REVIEWER', 'EDITOR']);
		expect(draft.variables?.sceneTitle).toBe('Title');
		expect(draft.variables?.gameData?.decisions).toEqual(['Go left']);
	});

	it('falls back to writer variables when no editor variables exist', () => {
		const record = makeRecord({
			writerOutput: 'rough',
			writerVariables: vars({ narrativeBody: 'Body' }),
		});
		const draft = draftMessageFromRecord(record);
		expect(draft.variables?.narrativeBody).toBe('Body');
	});

	it('includes editor reasoning and a plot planner phase', () => {
		const record = makeRecord({
			writerOutput: 'rough',
			editorOutput: 'polished',
			editorReasoning: 'thought process',
			gameMasterOutput: 'gm output',
			scenePlot: 'next scene plan',
		});
		const draft = draftMessageFromRecord(record);
		expect(draft.reasoning).toBe('thought process');
		expect(draft.phases?.map((p) => p.phaseName)).toEqual(['WRITER', 'EDITOR', 'GAME_MASTER', 'PLOT_PLANNER']);
		expect(draft.phases?.[1]).toEqual({ phaseName: 'EDITOR', content: 'polished', reasoning: 'thought process' });
	});

	it('omits an empty carried-forward scene plot from the phase list', () => {
		const record = makeRecord({ writerOutput: 'rough', scenePlot: '' });
		const draft = draftMessageFromRecord(record);
		expect(draft.phases?.map((p) => p.phaseName)).toEqual(['WRITER']);
	});

	it('returns empty content for an empty state (interrupted before the first phase)', () => {
		const draft = draftMessageFromRecord(makeRecord({}));
		expect(draft.content).toBe('');
		expect(draft.phases).toEqual([]);
		expect(draft.variables).toBeUndefined();
	});

	it('shows a single RECONCILIATION chip for reconciliation runs instead of WRITER/REVIEWER/EDITOR', () => {
		const record = makeRecord({
			writerOutput: 'locked writer prose',
			reviewerOutput: 'review notes',
			editorOutput: 'locked prose',
			editorReasoning: 'kept reasoning',
			gameMasterOutput: 'gm output',
			scenePlot: 'next scene plan',
		});
		record.inputSnapshot.reliveReconciliation = {
			sceneTitle: 'The Door',
			background: '',
			narrativeBody: 'Locked body.',
			cg: '',
		};

		const draft = draftMessageFromRecord(record);

		expect(draft.content).toBe('locked prose');
		expect(draft.phases).toEqual([
			{ phaseName: 'RECONCILIATION', content: 'locked prose', reasoning: 'kept reasoning' },
			{ phaseName: 'GAME_MASTER', content: 'gm output' },
			{ phaseName: 'PLOT_PLANNER', content: 'next scene plan' },
		]);
	});

	it('falls back to cached writer output for a RECONCILIATION chip when editor output is absent', () => {
		const record = makeRecord({ writerOutput: 'locked writer prose' });
		record.inputSnapshot.reliveReconciliation = {
			sceneTitle: 'The Door',
			background: '',
			narrativeBody: 'Locked body.',
			cg: '',
		};

		const draft = draftMessageFromRecord(record);

		expect(draft.content).toBe('locked writer prose');
		expect(draft.phases).toEqual([{ phaseName: 'RECONCILIATION', content: 'locked writer prose' }]);
	});
});

describe('resumedSessionMessage', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = false;
	});

	it('keeps the body empty and shows the writer accordion when only the writer completed with the reviewer enabled', () => {
		settingsMock.reviewerEnabled = true;
		const message = resumedSessionMessage(makeRecord({ writerOutput: 'rough draft', writerVariables: vars({ narrativeBody: 'Body' }) }));
		// A fresh run renders writer output inside the WRITER accordion, never as the narrative body.
		expect(message.content).toBe('');
		expect(message.phases).toEqual([{ phaseName: 'WRITER', content: 'rough draft' }]);
		expect(message.variables).toBeUndefined();
	});

	it('puts writer output in the body without an accordion when the reviewer is disabled (editor-from-writer seed)', () => {
		const message = resumedSessionMessage(
			makeRecord({ writerOutput: 'final prose', writerVariables: vars({ sceneTitle: 'Title', narrativeBody: 'Body' }) })
		);
		expect(message.content).toBe('final prose');
		expect(message.phases).toEqual([]);
		expect(message.variables?.sceneTitle).toBe('Title');
	});

	it('renders cached editor output as the body with merged game data and accordions for completed phases', () => {
		settingsMock.reviewerEnabled = true;
		const message = resumedSessionMessage(
			makeRecord({
				writerOutput: 'rough',
				reviewerOutput: 'notes',
				editorOutput: 'polished',
				editorReasoning: 'thoughts',
				editorVariables: vars({ sceneTitle: 'Title', narrativeBody: 'Body' }),
				gameData: gameData({ decisions: ['Go left'] }),
				gameMasterOutput: 'gm output',
				scenePlot: 'next plan',
			})
		);
		expect(message.content).toBe('polished');
		expect(message.reasoning).toBe('thoughts');
		expect(message.phases?.map((p) => p.phaseName)).toEqual(['WRITER', 'REVIEWER', 'EDITOR', 'GAME_MASTER', 'PLOT_PLANNER']);
		expect(message.phases?.[2]).toEqual({ phaseName: 'EDITOR', content: 'polished', reasoning: 'thoughts' });
		expect(message.variables?.sceneTitle).toBe('Title');
		expect(message.variables?.gameData?.decisions).toEqual(['Go left']);
	});

	it('includes an EDITOR entry even with the reviewer disabled, while WRITER stays hidden', () => {
		// Reviewer-off runs seed the editor from the writer; the EDITOR chip must
		// still appear (design §4.4) while the WRITER stream remains the body seed.
		const message = resumedSessionMessage(makeRecord({ writerOutput: 'final prose', editorOutput: 'final prose' }));
		expect(message.content).toBe('final prose');
		expect(message.phases).toEqual([{ phaseName: 'EDITOR', content: 'final prose' }]);
	});

	it('derives the scene number from completedScenes', () => {
		const message = resumedSessionMessage(makeRecord({ editorOutput: 'x' }, 4));
		expect(message.sceneNumber).toBe(5);
		expect(message.id).toBe('msg-1');
		expect(message.role).toBe('assistant');
	});

	it('returns an empty body for an empty state (interrupted before the first phase)', () => {
		const message = resumedSessionMessage(makeRecord({}));
		expect(message.content).toBe('');
		expect(message.phases).toEqual([]);
		expect(message.variables).toBeUndefined();
	});

	it('shows only a RECONCILIATION entry for reconciliation runs even if the reviewer is enabled and earlier phases are cached', () => {
		settingsMock.reviewerEnabled = true;
		const record = makeRecord({
			writerOutput: 'locked prose',
			writerVariables: vars({ sceneTitle: 'The Door', narrativeBody: 'Locked body.' }),
			reviewerOutput: 'review notes',
			editorOutput: 'locked prose',
			editorVariables: vars({ sceneTitle: 'The Door', narrativeBody: 'Locked body.' }),
			editorReasoning: 'kept reasoning',
		});
		record.inputSnapshot.reliveReconciliation = {
			sceneTitle: 'The Door',
			background: '',
			narrativeBody: 'Locked body.',
			cg: '',
		};

		const message = resumedSessionMessage(record);

		expect(message.content).toBe('locked prose');
		expect(message.reasoning).toBe('kept reasoning');
		expect(message.phases).toEqual([{ phaseName: 'RECONCILIATION', content: 'locked prose', reasoning: 'kept reasoning' }]);
		expect(message.variables?.sceneTitle).toBe('The Door');
		expect(message.variables?.narrativeBody).toBe('Locked body.');
	});

	it('shows a RECONCILIATION entry with cached writer output when editor output is absent', () => {
		settingsMock.reviewerEnabled = true;
		const record = makeRecord({
			writerOutput: 'locked writer prose',
			writerVariables: vars({ sceneTitle: 'The Door', narrativeBody: 'Locked body.' }),
		});
		record.inputSnapshot.reliveReconciliation = {
			sceneTitle: 'The Door',
			background: '',
			narrativeBody: 'Locked body.',
			cg: '',
		};

		const message = resumedSessionMessage(record);

		expect(message.content).toBe('locked writer prose');
		expect(message.phases).toEqual([{ phaseName: 'RECONCILIATION', content: 'locked writer prose' }]);
		expect(message.variables?.narrativeBody).toBe('Locked body.');
	});
});

describe('cached-session scenePlot preservation and sequence', () => {
	it('preserves scenePlot only when PLOT_PLANNER is present in phaseMetadata', () => {
		const state = { writerOutput: 'rough', scenePlot: 'new phase plan' };
		const withPlotPlanner = makeRecord(state, 2, [phaseEntry('PLOT_PLANNER')]);
		const withoutPlotPlanner = makeRecord(state, 2, [phaseEntry('WRITER'), phaseEntry('GAME_MASTER')]);

		expect(draftMessageFromRecord(withPlotPlanner).scenePlot).toBe('new phase plan');
		expect(draftMessageFromRecord(withoutPlotPlanner).scenePlot).toBeUndefined();
		expect(resumedSessionMessage(withPlotPlanner).scenePlot).toBe('new phase plan');
		expect(resumedSessionMessage(withoutPlotPlanner).scenePlot).toBeUndefined();
	});

	it('omits an empty carried-forward scenePlot even when PLOT_PLANNER metadata exists', () => {
		const record = makeRecord({ writerOutput: 'rough', scenePlot: '' }, 2, [phaseEntry('PLOT_PLANNER')]);
		expect(draftMessageFromRecord(record).scenePlot).toBeUndefined();
		expect(resumedSessionMessage(record).scenePlot).toBeUndefined();
	});

	it('populates sequence on resumed messages while keeping the draft signature compatible', () => {
		const resumed = resumedSessionMessage(makeRecord({}), 7);
		expect(resumed.sequence).toBe(7);
		expect(draftMessageFromRecord(makeRecord({})).sequence).toBeUndefined();
	});
});

describe('trackStreamingPhase', () => {
	function makeInner(): PipelineCallbacks {
		return {
			onPhaseStart: vi.fn(),
			onPhaseStream: vi.fn(),
			onPhaseRetry: vi.fn(),
			onPhaseComplete: vi.fn(),
			onPhaseFailed: vi.fn(),
			onError: vi.fn(),
			onAllComplete: vi.fn(),
		};
	}

	it('adds the phase on start and removes it on complete', () => {
		const inner = makeInner();
		const session = { streamingPhases: [] as PhaseName[] };
		const onUpdate = vi.fn();
		const wrapped = trackStreamingPhase(session, inner, onUpdate);

		wrapped.onPhaseStart('WRITER');
		expect(session.streamingPhases).toEqual(['WRITER']);
		expect(inner.onPhaseStart).toHaveBeenCalledWith('WRITER');
		expect(onUpdate).toHaveBeenCalledTimes(1);

		wrapped.onPhaseStream('WRITER', { content: 'x', reasoning: null, variables: null });
		expect(session.streamingPhases).toEqual(['WRITER']);

		wrapped.onPhaseComplete('WRITER', { writerOutput: 'x' });
		expect(session.streamingPhases).toEqual([]);
		expect(inner.onPhaseComplete).toHaveBeenCalledWith('WRITER', { writerOutput: 'x' }, undefined);
		expect(onUpdate).toHaveBeenCalledTimes(2);
	});

	it('keeps a single entry when the same phase starts twice', () => {
		const session = { streamingPhases: [] as PhaseName[] };
		const wrapped = trackStreamingPhase(session, makeInner(), vi.fn());
		wrapped.onPhaseStart('WRITER');
		wrapped.onPhaseStart('WRITER');
		expect(session.streamingPhases).toEqual(['WRITER']);
	});

	it('tracks concurrent phases independently — completing one keeps the other spinning', () => {
		// WHY: GM ‖ Plot Planner (and later Summarizer ‖ Writer) stream at the same
		// time; a single slot made the second phase overwrite the first's spinner.
		const session = { streamingPhases: [] as PhaseName[] };
		const wrapped = trackStreamingPhase(session, makeInner(), vi.fn());

		wrapped.onPhaseStart('GAME_MASTER');
		wrapped.onPhaseStart('PLOT_PLANNER');
		expect(session.streamingPhases).toEqual(['GAME_MASTER', 'PLOT_PLANNER']);

		wrapped.onPhaseComplete('GAME_MASTER', { gameMasterOutput: 'gm' });
		expect(session.streamingPhases).toEqual(['PLOT_PLANNER']);

		wrapped.onPhaseComplete('PLOT_PLANNER', { scenePlot: 'plot' });
		expect(session.streamingPhases).toEqual([]);
	});

	it('passes every other callback through untouched', () => {
		const inner = makeInner();
		const session = { streamingPhases: [] as PhaseName[] };
		const wrapped = trackStreamingPhase(session, inner, vi.fn());

		const streamState = { content: 'c', reasoning: null, variables: null };
		wrapped.onPhaseStream('EDITOR', streamState);
		expect(inner.onPhaseStream).toHaveBeenCalledWith('EDITOR', streamState);
		wrapped.onPhaseRetry('EDITOR', 1, 3);
		expect(inner.onPhaseRetry).toHaveBeenCalledWith('EDITOR', 1, 3);
		wrapped.onAllComplete({});
		expect(inner.onAllComplete).toHaveBeenCalledWith({});
	});

	it('forwards compressor failure details and clears its spinner', () => {
		// WHY: the terminal log/usage must reach the callbacks, and a failed phase
		// must stop spinning even though it keeps its chip.
		const inner = makeInner();
		const session = { streamingPhases: ['CHARACTER_PROFILE_COMPRESSOR'] as PhaseName[] };
		const onUpdate = vi.fn();
		const wrapped = trackStreamingPhase(session, inner, onUpdate);
		const details = {
			profileCompressionLog: '## Failed\n\ncheckpoint down',
			metadata: {
				finishReason: 'stop',
				usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
				durationMs: 1,
				models: new Set(['m']),
			},
		};

		wrapped.onPhaseFailed?.('CHARACTER_PROFILE_COMPRESSOR', details);

		expect(session.streamingPhases).toEqual([]);
		expect(onUpdate).toHaveBeenCalledTimes(1);
		expect(inner.onPhaseFailed).toHaveBeenCalledWith('CHARACTER_PROFILE_COMPRESSOR', details);
	});
});

describe('phase persistence on settle', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = false;
		vi.mocked(dbMessagePhases.upsertMessagePhases).mockClear();
		vi.mocked(fileLog).mockClear();
	});

	it('upserts phases at main settle and again after the background chain lands', async () => {
		// The write path is the whole point of message_phases: phases must survive
		// reload (main settle) and gain SUMMARIZER/COMPRESSOR rows when the background
		// chain finishes after it (background settle).
		vi.mocked(runPipeline).mockImplementation(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseStream('EDITOR', { content: 'final prose', reasoning: 'thoughts', variables: null });
			cb.onPhaseComplete('EDITOR', { editorOutput: 'final prose', editorReasoning: 'thoughts' });
			cb.onPhaseStart('SUMMARIZER');
			cb.onPhaseComplete(
				'SUMMARIZER',
				{ actSummary: 'the summary' },
				{
					finishReason: 'stop',
					usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
					durationMs: 1,
					models: new Set(['sum-model']),
				}
			);
			return {
				state: { editorOutput: 'final prose' },
				phases: [],
				backgroundPhases: Promise.resolve({ actSummary: 'the summary' }),
			};
		});

		const events: RunEvent[] = [];
		let resolveSettled!: () => void;
		let resolveBackgroundSettled!: () => void;
		const settled = new Promise<void>((r) => (resolveSettled = r));
		const backgroundSettled = new Promise<void>((r) => (resolveBackgroundSettled = r));
		const off = subscribeRuns((e) => {
			events.push(e);
			if (e.type === 'settled') resolveSettled();
			if (e.type === 'background-settled') resolveBackgroundSettled();
		});

		const { assistantMessage } = await startMainRun({ actLineId: 'line-1', message: 'go' });
		await settled;
		await backgroundSettled;
		off();

		const upserts = vi.mocked(dbMessagePhases.upsertMessagePhases).mock.calls;
		expect(upserts).toHaveLength(2);
		// Main settle: background rows are excluded (the background chain owns them).
		expect(upserts[0][0]).toBe(assistantMessage.id);
		expect(upserts[0][1]).toEqual([{ phaseName: 'EDITOR', content: 'final prose', reasoning: 'thoughts' }]);
		// Background settle: the full array, SUMMARIZER content from the lifecycle callbacks.
		expect(upserts[1][0]).toBe(assistantMessage.id);
		expect(upserts[1][1].map((p) => p.phaseName)).toEqual(['EDITOR', 'SUMMARIZER']);
		expect(upserts[1][1][1].content).toBe('the summary');

		// The early-merged summarizer metadata survives finalize's rebuild (no double count).
		const persisted = vi.mocked(persistMessage).mock.calls[0][1];
		expect(persisted.metadata?.phases?.map((p) => p.phaseName)).toEqual(['SUMMARIZER']);
		expect(persisted.metadata?.inputTokens).toBe(10);

		// streamingPhases drives the strip spinner: live during the phase, gone on settle.
		expect(events.some((e) => e.type === 'update' && e.session.streamingPhases.includes('EDITOR'))).toBe(true);
		const settledEvent = events.find((e) => e.type === 'settled');
		expect(settledEvent?.type === 'settled' && settledEvent.session.streamingPhases).toEqual([]);

		// WHY: the finalize report only covers main-tracker phases; background usage
		// must get its own report when the chain lands, or cache measurement misses it.
		const cacheLogs = vi.mocked(fileLog).mock.calls.filter((c) => c[1] === 'pipeline-cache');
		expect(cacheLogs.length).toBe(2);
		const backgroundReport = (cacheLogs[1][2] as () => string)();
		expect(backgroundReport).toContain('SUMMARIZER');
		expect(backgroundReport).toContain('input=10');
	});

	it('persists a successful compressor terminal log and usage after background settle', async () => {
		// WHY: the markdown body (content) and applied-attempt log (processedContent)
		// must be the rows the UI reloads, exactly like the failed-log path.
		vi.mocked(runPipeline).mockImplementation(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseComplete('EDITOR', { editorOutput: 'prose' });
			cb.onPhaseStart('CHARACTER_PROFILE_COMPRESSOR');
			cb.onPhaseStream('CHARACTER_PROFILE_COMPRESSOR', {
				content: '# Profile Updates',
				processedContent: '## Generation',
				reasoning: 'thinking',
				variables: null,
			});
			cb.onPhaseComplete(
				'CHARACTER_PROFILE_COMPRESSOR',
				{ profileCompressionLog: '## Generation\n\n## Applied updates\n\n### Elena Vale', profileMarkdownOutput: '# Profile Updates' },
				{
					finishReason: 'stop',
					usage: { inputTokens: 15, outputTokens: 4, totalTokens: 19 },
					durationMs: 3,
					models: new Set(['sum-model']),
				}
			);
			return { state: { editorOutput: 'prose' }, phases: [], backgroundPhases: Promise.resolve({}) };
		});

		let resolveBackgroundSettled!: () => void;
		const backgroundSettled = new Promise<void>((r) => (resolveBackgroundSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'background-settled') resolveBackgroundSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await backgroundSettled;
		off();

		const backgroundUpsert = vi.mocked(dbMessagePhases.upsertMessagePhases).mock.calls.at(-1)!;
		const successRow = backgroundUpsert[1].find((p) => p.phaseName === 'CHARACTER_PROFILE_COMPRESSOR');
		expect(successRow?.content).toBe('# Profile Updates');
		expect(successRow?.processedContent).toBe('## Generation\n\n## Applied updates\n\n### Elena Vale');
		const persisted = JSON.parse(vi.mocked(updatePersistentMessageMetadata).mock.calls.at(-1)![1].metadata!);
		expect(persisted.phases.find((p: { phaseName: string }) => p.phaseName === 'CHARACTER_PROFILE_COMPRESSOR').inputTokens).toBe(15);
	});

	it('persists a failed compressor entry, terminal log and usage after background settle', async () => {
		// WHY: a compressor failure must survive reload exactly like a success; the
		// retained chip content and the usage already spent are persisted at settle.
		const compressorMeta = {
			finishReason: 'stop',
			usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
			durationMs: 2,
			models: new Set(['sum-model']),
		};
		vi.mocked(runPipeline).mockImplementation(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseComplete('EDITOR', { editorOutput: 'final prose', editorReasoning: 'thoughts' });
			cb.onPhaseStart('SUMMARIZER');
			cb.onPhaseComplete(
				'SUMMARIZER',
				{ actSummary: 'the summary' },
				{
					finishReason: 'stop',
					usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
					durationMs: 1,
					models: new Set(['sum-model']),
				}
			);
			cb.onPhaseStart('CHARACTER_PROFILE_COMPRESSOR');
			cb.onPhaseStream('CHARACTER_PROFILE_COMPRESSOR', {
				content: '# Profile Updates',
				processedContent: '## Generation',
				reasoning: 'thinking',
				variables: null,
			});
			cb.onPhaseFailed?.('CHARACTER_PROFILE_COMPRESSOR', {
				profileCompressionLog: '## Generation\n\n## Failed\n\ncheckpoint down',
				profileMarkdownOutput: '# Profile Updates',
				metadata: compressorMeta,
			});
			return {
				state: { editorOutput: 'final prose' },
				phases: [],
				backgroundPhases: Promise.resolve({ actSummary: 'the summary' }),
			};
		});

		let resolveBackgroundSettled!: () => void;
		const backgroundSettled = new Promise<void>((r) => (resolveBackgroundSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'background-settled') resolveBackgroundSettled();
		});

		const { assistantMessage } = await startMainRun({ actLineId: 'line-1', message: 'go' });
		await backgroundSettled;
		off();

		const backgroundUpsert = vi.mocked(dbMessagePhases.upsertMessagePhases).mock.calls.at(-1)!;
		expect(backgroundUpsert[0]).toBe(assistantMessage.id);
		const compressorRow = backgroundUpsert[1].find((p) => p.phaseName === 'CHARACTER_PROFILE_COMPRESSOR');
		expect(compressorRow?.content).toBe('# Profile Updates');
		expect(compressorRow?.processedContent).toBe('## Generation\n\n## Failed\n\ncheckpoint down');

		const metadataUpdates = vi.mocked(updatePersistentMessageMetadata).mock.calls.at(-1)!;
		const persisted = JSON.parse(metadataUpdates[1].metadata!);
		expect(persisted.phases.map((p: { phaseName: string }) => p.phaseName)).toEqual(['SUMMARIZER', 'CHARACTER_PROFILE_COMPRESSOR']);
		expect(persisted.inputTokens).toBe(30);
		expect(persisted.phases.find((p: { phaseName: string }) => p.phaseName === 'CHARACTER_PROFILE_COMPRESSOR').inputTokens).toBe(20);
		expect(getActiveSession('line-1')).toBeUndefined();
	});

	it('skips the background cache report when no background phase metadata landed', async () => {
		// WHY: the report is guarded on non-empty background entries — a chain that
		// lands without phase metadata (or an epilogue, which has no background chain)
		// must not emit an empty report.
		vi.mocked(runPipeline).mockImplementation(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseComplete('EDITOR', { editorOutput: 'prose' });
			return { state: { editorOutput: 'prose' }, phases: [], backgroundPhases: Promise.resolve({}) };
		});

		let resolveBackgroundSettled!: () => void;
		const backgroundSettled = new Promise<void>((r) => (resolveBackgroundSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'background-settled') resolveBackgroundSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await backgroundSettled;
		off();

		const cacheLogs = vi.mocked(fileLog).mock.calls.filter((c) => c[1] === 'pipeline-cache');
		expect(cacheLogs.length).toBe(1);
	});
});

describe('background session reachability', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = false;
	});

	function mockRunWithDeferredBackground() {
		let resolveBackground!: (v: { actSummary?: string }) => void;
		const backgroundPhases = new Promise<{ actSummary?: string }>((r) => (resolveBackground = r));
		let capturedSignal: AbortSignal | undefined;
		vi.mocked(runPipeline).mockImplementation(async (input) => {
			capturedSignal = input.execution.abortSignal;
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseComplete('EDITOR', { editorOutput: 'prose' });
			cb.onPhaseStart('SUMMARIZER');
			return { state: { editorOutput: 'prose' }, phases: [], backgroundPhases };
		});
		return { resolveBackground: () => resolveBackground({ actSummary: 's' }), getSignal: () => capturedSignal };
	}

	it('getActiveSession falls back to the background session after main settle', async () => {
		// WHY: spinners and re-attach must keep working while the background chain
		// runs after the main run has settled and unregistered.
		const { resolveBackground } = mockRunWithDeferredBackground();
		const events: RunEvent[] = [];
		let resolveSettled!: () => void;
		let resolveBackgroundSettled!: () => void;
		const settled = new Promise<void>((r) => (resolveSettled = r));
		const backgroundSettled = new Promise<void>((r) => (resolveBackgroundSettled = r));
		const off = subscribeRuns((e) => {
			events.push(e);
			if (e.type === 'settled') resolveSettled();
			if (e.type === 'background-settled') resolveBackgroundSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await settled;

		const view = getActiveSession('line-1');
		expect(view).toBeDefined();
		expect(view?.streamingPhases).toEqual(['SUMMARIZER']);

		resolveBackground();
		await backgroundSettled;
		expect(getActiveSession('line-1')).toBeUndefined();
		off();
	});

	it('abortRun aborts the background chain when no live run is running', async () => {
		// WHY: Stop must cover visible background phases (design D3).
		const { resolveBackground, getSignal } = mockRunWithDeferredBackground();
		let resolveSettled!: () => void;
		const settled = new Promise<void>((r) => (resolveSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'settled') resolveSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await settled;
		expect(getSignal()?.aborted).toBe(false);

		abortRun('line-1');
		expect(getSignal()?.aborted).toBe(true);

		resolveBackground();
		off();
	});

	it('loads pre-turn phaseEventStates before assistantSequence and commits phaseEventTransitions idempotently on finalize', async () => {
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce({
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent',
		});
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(5);
		vi.mocked(dbPhaseEventStatuses.getPhaseEventTransitionsForCurrentPhase).mockResolvedValueOnce([
			{ title: 'The Vault', normalizedTitle: 'the vault', fromStatus: 'untriggered', toStatus: 'active', sceneNumber: 2 },
		]);
		vi.mocked(dbPhaseEventStatuses.hasPhaseEventStatusesForMessage).mockResolvedValueOnce(false);

		const newTransitions = [
			{ title: 'The Vault', normalizedTitle: 'the vault', fromStatus: 'active' as const, toStatus: 'resolved' as const, sceneNumber: 3 },
		];
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose', phaseEventTransitions: newTransitions }, phases: [] };
		});

		let resolveSettled!: () => void;
		const settled = new Promise<void>((r) => (resolveSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'settled') resolveSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await settled;
		off();

		expect(dbPhaseEventStatuses.getPhaseEventTransitionsForCurrentPhase).toHaveBeenCalledWith('line-1', { beforeSequence: 5 });
		expect(dbPhaseEventStatuses.hasPhaseEventStatusesForMessage).toHaveBeenCalledWith('line-1', expect.any(String));
		expect(capturedInput?.context.phaseEventStates).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 2, resolvedScene: undefined, updatedScene: 2 },
		]);
		expect(dbPhaseEventStatuses.recordPhaseEventStatuses).toHaveBeenCalledWith(
			'line-1',
			expect.objectContaining({ messageSequence: 5 }),
			newTransitions
		);
	});

	it('skips duplicate phaseEventTransitions commit on crash-recovery resume when already recorded', async () => {
		vi.mocked(dbPhaseEventStatuses.recordPhaseEventStatuses).mockClear();
		vi.mocked(dbPhaseEventStatuses.hasPhaseEventStatusesForMessage).mockResolvedValueOnce(true);
		vi.mocked(runPipeline).mockImplementationOnce(async () => ({
			state: {
				editorOutput: 'prose',
				phaseEventTransitions: [
					{ title: 'The Vault', normalizedTitle: 'the vault', fromStatus: 'untriggered', toStatus: 'active', sceneNumber: 1 },
				],
			},
			phases: [],
		}));

		let resolveSettled!: () => void;
		const settled = new Promise<void>((r) => (resolveSettled = r));
		const off = subscribeRuns((e) => {
			if (e.type === 'settled') resolveSettled();
		});

		await startMainRun({ actLineId: 'line-1', message: 'go' });
		await settled;
		off();

		expect(dbPhaseEventStatuses.hasPhaseEventStatusesForMessage).toHaveBeenCalledWith('line-1', expect.any(String));
		expect(dbPhaseEventStatuses.recordPhaseEventStatuses).not.toHaveBeenCalled();
	});
});

describe('run-manager phase-advance scoping and commit', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = false;
		vi.mocked(dbActLines.recordActPhaseTransition).mockClear();
		vi.mocked(dbActLines.hasEventForMessage).mockClear();
		vi.mocked(dbActLines.getLatestPhaseTransitionSequence).mockClear();
		vi.mocked(dbActLines.getActPhase).mockClear();
		vi.mocked(dbActLines.getActPhaseBoundaries).mockClear();
		vi.mocked(dbActLines.getLastPlotGeneration).mockClear();
		vi.mocked(persistMessage).mockClear();
	});

	async function runAndSettle(action: () => Promise<unknown>): Promise<void> {
		let resolveSettled!: () => void;
		const settled = new Promise<void>((resolve) => (resolveSettled = resolve));
		const off = subscribeRuns((event) => {
			if (event.type === 'settled') resolveSettled();
		});
		try {
			await action();
			await settled;
		} finally {
			off();
		}
	}

	it('scopes act-line phase queries and scene plot lookup before the assistant sequence', async () => {
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce({
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent',
		});
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(9);
		vi.mocked(dbActLines.getLastSceneNumber).mockResolvedValueOnce(4);
		vi.mocked(dbActLines.getLatestPhaseTransitionSequence).mockResolvedValueOnce(7);
		vi.mocked(loadActLineMessagesFromDB).mockResolvedValueOnce([
			{ id: 'm-old', sequence: 5, role: 'assistant', content: 'old', sceneNumber: 3, scenePlot: 'retired old phase plan' },
			{ id: 'm-new', sequence: 7, role: 'assistant', content: 'new', sceneNumber: 4, scenePlot: 'current phase plan' },
			{ id: 'user-1', sequence: 8, role: 'user', content: 'go', sceneNumber: 4 },
		]);
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go' }));

		expect(dbActLines.getActPhase).toHaveBeenCalledWith('line-1', { beforeSequence: 9 });
		expect(dbActLines.getActPhaseBoundaries).toHaveBeenCalledWith('line-1', { beforeSequence: 9 });
		expect(dbActLines.getLastPlotGeneration).toHaveBeenCalledWith('line-1', { beforeSequence: 9 });
		expect(dbActLines.getLatestPhaseTransitionSequence).toHaveBeenCalledWith('line-1', { beforeSequence: 9 });
		expect(capturedInput?.previousScenePlot).toBe('current phase plan');
		expect(capturedInput?.context.upcomingScenePlot).toBe('current phase plan');
	});

	it('omits a retired old-phase scenePlot when no plot exists at or after the latest phase transition', async () => {
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce({
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent',
		});
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(9);
		vi.mocked(dbActLines.getLastSceneNumber).mockResolvedValueOnce(4);
		vi.mocked(dbActLines.getLatestPhaseTransitionSequence).mockResolvedValueOnce(8);
		vi.mocked(loadActLineMessagesFromDB).mockResolvedValueOnce([
			{ id: 'm-old', sequence: 5, role: 'assistant', content: 'old', sceneNumber: 3, scenePlot: 'retired old phase plan' },
			{ id: 'm-new', sequence: 7, role: 'assistant', content: 'new', sceneNumber: 4 },
		]);
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go' }));

		expect(capturedInput?.previousScenePlot).toBeUndefined();
		expect(capturedInput?.context.upcomingScenePlot).toBeUndefined();
	});

	it('commits advancedToPhase on finalize and populates the new assistant message sequence', async () => {
		vi.mocked(dbActLines.hasEventForMessage).mockResolvedValue(false);
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('EDITOR');
			cb.onPhaseComplete('EDITOR', { editorOutput: 'prose' });
			return { state: { editorOutput: 'prose', advancedToPhase: 'climax' }, phases: [] };
		});
		let assistantMessage: UIMessage | undefined;

		await runAndSettle(async () => {
			const result = await startMainRun({ actLineId: 'line-1', message: 'go' });
			assistantMessage = result.assistantMessage;
		});

		expect(assistantMessage?.sequence).toBe(1);
		expect(dbActLines.hasEventForMessage).toHaveBeenCalledWith(assistantMessage!.id, 'act-phase-transition', 'line-1');
		expect(dbActLines.recordActPhaseTransition).toHaveBeenCalledTimes(1);
		expect(dbActLines.recordActPhaseTransition).toHaveBeenCalledWith(
			'line-1',
			expect.objectContaining({ messageId: assistantMessage!.id, messageSequence: 1 }),
			'climax'
		);
	});

	it('skips duplicate advancedToPhase commit on crash-recovery resume when the event already exists', async () => {
		const record = makeRecord(
			{ editorOutput: 'prose', gameMasterOutput: 'gm output', scenePlot: 'cached new plan', advancedToPhase: 'climax' },
			2,
			[phaseEntry('PLOT_PLANNER')]
		);
		vi.mocked(dbPipelineRuns.getPipelineRunForActLine).mockResolvedValueOnce(record).mockResolvedValueOnce(record);
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(5);
		vi.mocked(dbActLines.hasEventForMessage).mockResolvedValueOnce(true);
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => ({
			state: { ...input.initialState, editorOutput: 'prose', gameMasterOutput: 'gm output', advancedToPhase: 'climax' },
			phases: [],
		}));
		let resumedMessage: UIMessage | null = null;

		await runAndSettle(async () => {
			resumedMessage = await resumeInterruptedRun('line-1');
		});

		expect(resumedMessage).not.toBeNull();
		expect((resumedMessage as UIMessage | null)?.sequence).toBe(5);
		expect((resumedMessage as UIMessage | null)?.scenePlot).toBe('cached new plan');
		expect(dbActLines.hasEventForMessage).toHaveBeenCalledWith(record.messageId, 'act-phase-transition', 'line-1');
		expect(dbActLines.recordActPhaseTransition).not.toHaveBeenCalled();
		expect(vi.mocked(persistMessage).mock.calls[0]?.[1].scenePlot).toBe('cached new plan');
		expect(vi.mocked(persistMessage).mock.calls[0]?.[2]).toBe(5);
	});
});

describe('run-manager relive reconciliation input', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = true;
		vi.mocked(dbPipelineRuns.upsertPipelineRun).mockClear();
	});

	async function runAndSettle(action: () => Promise<unknown>): Promise<void> {
		let resolveSettled!: () => void;
		const settled = new Promise<void>((resolve) => (resolveSettled = resolve));
		const off = subscribeRuns((event) => {
			if (event.type === 'settled') resolveSettled();
		});
		try {
			await action();
			await settled;
		} finally {
			off();
		}
	}

	it('persists reliveReconciliation into the snapshot and passes it to the pipeline input', async () => {
		const reliveReconciliation = {
			sceneTitle: 'The Brass Key',
			background: 'Rain streaks the archive windows.',
			narrativeBody: 'Mara slid the key across the table.',
			cg: 'Close-up of a brass key on a wooden table.',
		};
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go', reliveReconciliation }));

		expect(vi.mocked(dbPipelineRuns.upsertPipelineRun).mock.calls[0]![0].inputSnapshot.reliveReconciliation).toEqual(reliveReconciliation);
		expect(capturedInput?.reliveReconciliation).toEqual(reliveReconciliation);
	});

	it('deletes the relive session only after the reconciliation snapshot has been persisted', async () => {
		const order: string[] = [];
		const reliveReconciliation = {
			sceneTitle: 'The Brass Key',
			background: 'Rain streaks the archive windows.',
			narrativeBody: 'Mara slid the key across the table.',
			cg: 'Close-up of a brass key on a wooden table.',
		};
		vi.mocked(dbPipelineRuns.upsertPipelineRun).mockImplementationOnce(async () => {
			order.push('upsert-pipeline-run');
		});
		vi.mocked(dbReliveSessions.deleteReliveSessionForActLine).mockImplementationOnce(async () => {
			order.push('delete-relive-session');
		});
		vi.mocked(runPipeline).mockImplementationOnce(async () => ({ state: { editorOutput: 'prose' }, phases: [] }));

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go', reliveReconciliation }));

		expect(dbReliveSessions.deleteReliveSessionForActLine).toHaveBeenCalledWith('line-1');
		expect(order).toEqual(['upsert-pipeline-run', 'delete-relive-session']);
	});

	it('does not delete a relive session for normal main runs', async () => {
		vi.mocked(runPipeline).mockImplementationOnce(async () => ({ state: { editorOutput: 'prose' }, phases: [] }));

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go' }));

		expect(dbReliveSessions.deleteReliveSessionForActLine).not.toHaveBeenCalled();
	});

	it('resumes an interrupted reconciliation run with a RECONCILIATION chip and locked output as the body', async () => {
		const reliveReconciliation = {
			sceneTitle: 'The Brass Key',
			background: '',
			narrativeBody: 'Mara slid the key across the table.',
			cg: '',
		};
		const locked = vars({ sceneTitle: 'The Brass Key', narrativeBody: reliveReconciliation.narrativeBody, cg: null });
		const record = makeRecord(
			{
				writerOutput: 'locked prose',
				writerVariables: locked,
				editorOutput: 'locked prose',
				editorVariables: locked,
			},
			2,
			[phaseEntry('WRITER')]
		);
		record.inputSnapshot.reliveReconciliation = reliveReconciliation;
		vi.mocked(dbPipelineRuns.getPipelineRunForActLine).mockResolvedValueOnce(record).mockResolvedValueOnce(record);
		vi.mocked(dbActLines.getMessageSequence).mockResolvedValueOnce(4);
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => ({
			state: { ...input.initialState, editorOutput: 'locked prose' },
			phases: [],
		}));
		let resumedMessage: UIMessage | null = null;

		await runAndSettle(async () => {
			resumedMessage = await resumeInterruptedRun('line-1');
		});

		const resumed = resumedMessage as UIMessage | null;
		expect(resumed).not.toBeNull();
		expect(resumed!.content).toBe('locked prose');
		expect(resumed!.phases).toEqual([{ phaseName: 'RECONCILIATION', content: 'locked prose' }]);
		expect(resumed!.variables?.sceneTitle).toBe('The Brass Key');
		expect(resumed!.variables?.narrativeBody).toBe(reliveReconciliation.narrativeBody);
	});

	it('shows a RECONCILIATION chip and dual-routes its stream to the body during reconciliation even when reviewer is enabled', async () => {
		const reliveReconciliation = {
			sceneTitle: 'The Brass Key',
			background: '',
			narrativeBody: 'Mara slid the key across the table.',
			cg: '',
		};
		const observedUpdates: UIMessage[] = [];
		const off = subscribeRuns((event) => {
			if (event.type === 'update') observedUpdates.push(event.session.message);
		});
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			const cb = input.execution.callbacks;
			cb.onPhaseStart('RECONCILIATION');
			cb.onPhaseStream('RECONCILIATION', { content: 'locked scene', reasoning: 'locked thoughts', variables: null });
			cb.onPhaseComplete('RECONCILIATION', { editorOutput: 'locked scene', editorReasoning: 'locked thoughts' });
			return { state: { editorOutput: 'locked scene' }, phases: [] };
		});

		try {
			await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go', reliveReconciliation }));
		} finally {
			off();
		}

		expect(observedUpdates.some((m) => m.content === 'locked scene')).toBe(true);
		expect(
			observedUpdates.some((m) =>
				m.phases?.some((p) => p.phaseName === 'RECONCILIATION' && p.content === 'locked scene' && p.reasoning === 'locked thoughts')
			)
		).toBe(true);
		expect(
			observedUpdates.every(
				(m) => !m.phases?.some((p) => p.phaseName === 'WRITER' || p.phaseName === 'EDITOR' || p.phaseName === 'REVIEWER')
			)
		).toBe(true);
	});

	it('logs and swallows relive session deletion failures in cleanupActLine, cleanupStory, and cleanupAct', async () => {
		vi.mocked(log.error).mockClear();
		vi.mocked(dbReliveSessions.deleteReliveSessionForActLine).mockRejectedValueOnce(new Error('line cleanup fail'));
		vi.mocked(dbReliveSessions.deleteReliveSessionsForStory).mockRejectedValueOnce(new Error('story cleanup fail'));
		vi.mocked(dbReliveSessions.deleteReliveSessionsForAct).mockRejectedValueOnce(new Error('act cleanup fail'));

		await expect(cleanupActLine('line-1')).resolves.toBeUndefined();
		await expect(cleanupStory('story-1')).resolves.toBeUndefined();
		await expect(cleanupAct('act-1')).resolves.toBeUndefined();

		expect(log.error).toHaveBeenCalledTimes(3);
	});
});

describe('run-manager ending alignment context', () => {
	beforeEach(() => {
		settingsMock.reviewerEnabled = false;
		vi.mocked(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).mockClear();
		vi.mocked(dbActLines.getActLine).mockClear();
		vi.mocked(dbActLines.getActPhase).mockClear();
		vi.mocked(dbActLines.getActPhaseBoundaries).mockClear();
		vi.mocked(dbActLines.getLastPlotGeneration).mockClear();
		vi.mocked(dbActLines.getNextSequence).mockClear();
		vi.mocked(dbActLines.getMessageSequence).mockClear();
	});

	async function runAndSettle(action: () => Promise<unknown>): Promise<void> {
		let resolveSettled!: () => void;
		const settled = new Promise<void>((resolve) => (resolveSettled = resolve));
		const off = subscribeRuns((event) => {
			if (event.type === 'settled') resolveSettled();
		});
		try {
			await action();
			await settled;
		} finally {
			off();
		}
	}

	it('startMainRun loads pre-turn alignment points in phaseEvent mode and attaches them to the act line context', async () => {
		const entries = [
			{
				id: 'pes-1',
				messageId: 'm-old',
				messageSequence: 3,
				sceneNumber: 2,
				eventTitle: 'Old Gate',
				fromStatus: 'untriggered' as const,
				toStatus: 'active' as const,
				transitionKind: 'activating' as const,
				actPhase: 'rising-action' as const,
				alignment: 'good' as const,
				points: 5,
				createdAt: 10,
			},
		];
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce({
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent',
		});
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(5);
		vi.mocked(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).mockResolvedValueOnce(entries);
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go' }));

		expect(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).toHaveBeenCalledWith('line-1', { beforeSequence: 5 });
		expect(capturedInput?.story.actLine.endingAlignmentEntries).toEqual(entries);
	});

	it('startMainRun skips alignment queries and disables the section in guidance mode', async () => {
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(3);
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startMainRun({ actLineId: 'line-1', message: 'go' }));

		expect(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).not.toHaveBeenCalled();
		expect(capturedInput?.story.actLine.endingAlignmentEntries).toBeNull();
	});

	it('startEpilogueRun never queries alignment points and disables the section even on a phaseEvent line', async () => {
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce({
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent',
		});
		vi.mocked(dbActLines.getEndingType).mockResolvedValueOnce('good');
		vi.mocked(dbActLines.getNextSequence).mockResolvedValueOnce(6);
		let capturedInput: Parameters<typeof runEpiloguePipeline>[0] | undefined;
		vi.mocked(runEpiloguePipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { editorOutput: 'prose' }, phases: [] };
		});

		await runAndSettle(() => startEpilogueRun({ actLineId: 'line-1' }));

		expect(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).not.toHaveBeenCalled();
		expect(capturedInput?.story.actLine.endingAlignmentEntries).toBeNull();
	});

	it('resumeInterruptedRun after Writer completion loads pre-turn entries and feeds cached transitions without double-counting', async () => {
		const preTurnEntries = [
			{
				id: 'pes-1',
				messageId: 'm-old',
				messageSequence: 3,
				sceneNumber: 2,
				eventTitle: 'Old Gate',
				fromStatus: 'untriggered' as const,
				toStatus: 'active' as const,
				transitionKind: 'activating' as const,
				actPhase: 'rising-action' as const,
				alignment: 'good' as const,
				points: 5,
				createdAt: 10,
			},
		];
		const cachedTransitions = [
			{
				title: 'The Vault',
				normalizedTitle: 'the vault',
				fromStatus: 'active' as const,
				toStatus: 'resolved' as const,
				sceneNumber: 2,
				actPhase: 'rising-action' as const,
				endingAlignment: { alignment: 'bad' as const, points: 4 },
			},
		];
		const record = makeRecord({ writerOutput: 'draft prose', editorOutput: 'edited prose', phaseEventTransitions: cachedTransitions }, 2, [
			phaseEntry('WRITER'),
		]);
		const phaseEventLine = {
			id: 'line-1',
			actId: 'act-1',
			name: 'Main',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'phaseEvent' as const,
		};
		vi.mocked(dbActLines.getActLine).mockResolvedValueOnce(phaseEventLine).mockResolvedValueOnce(phaseEventLine);
		vi.mocked(dbPipelineRuns.getPipelineRunForActLine).mockResolvedValueOnce(record).mockResolvedValueOnce(record);
		vi.mocked(dbActLines.getMessageSequence).mockResolvedValueOnce(7);
		vi.mocked(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).mockResolvedValueOnce(preTurnEntries);
		let capturedInput: Parameters<typeof runPipeline>[0] | undefined;
		vi.mocked(runPipeline).mockImplementationOnce(async (input) => {
			capturedInput = input;
			return { state: { ...input.initialState, editorOutput: 'edited prose' }, phases: [] };
		});

		await runAndSettle(() => resumeInterruptedRun('line-1'));

		expect(dbPhaseEventStatuses.getPhaseEventAlignmentPoints).toHaveBeenCalledWith('line-1', { beforeSequence: 7 });
		expect(capturedInput?.initialState?.phaseEventTransitions).toEqual(cachedTransitions);
		expect(capturedInput?.story.actLine.endingAlignmentEntries).toEqual(preTurnEntries);
		expect((capturedInput?.story.actLine.endingAlignmentEntries ?? []).map((e) => e.alignment)).toEqual(['good']);
	});
});
