import { beforeEach, describe, expect, it, vi } from 'vitest';

const { streamWithRetryMock } = vi.hoisted(() => ({ streamWithRetryMock: vi.fn() }));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => false,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 1,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	isPhraseHighlightingEnabled: () => false,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

vi.mock('#lib/ai/tools/tools.ts', () => ({
	guardToolsForPhase: (tools: unknown) => tools,
}));

vi.mock('#lib/ai/chat-stream.ts', () => ({
	DEFAULT_RETRY_CONFIG: { retryCount: 2, backoffIntervalSeconds: 0 },
	streamWithRetry: streamWithRetryMock,
}));

vi.mock('#lib/ai/provider/provider.ts', () => ({ createModel: vi.fn() }));

import { runGamePhases, runWriterPhase, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import { parsePhaseEvents } from '#lib/ai/phase-event-parser.ts';
import { createPhaseEventRunTracker, reconcilePhaseEventStates } from '#lib/ai/phase-event-status.ts';
import { createNarrativeOverrides } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';

const METADATA: StreamResultMetadata = {
	finishReason: 'stop',
	usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
	durationMs: 10,
	models: new Set(['test-model']),
};

const PLAN = [
	'# Phase Events',
	'',
	'## Standalone Events',
	'',
	'- **Event:** The Vault',
	'  - **Trigger:** Open the vault door',
	'  - **Outcome:** Secret-vault-outcome',
	'  - **Ending Alignment:** Secret-vault-ending',
	'',
	'- **Event:** Blood Moon',
	'  - **Trigger:** Enter the shrine',
	'  - **Outcome:** Secret-moon-outcome',
].join('\n');

function makeCtx(): PipelineRunContext {
	const phaseEventStates = [
		{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active' as const, activatedScene: 2, updatedScene: 2 },
	];
	const tracker = createPhaseEventRunTracker(reconcilePhaseEventStates(parsePhaseEvents(PLAN).events, phaseEventStates));
	return {
		sharedParams: {
			abortSignal: new AbortController().signal,
			callbacks: {
				onPhaseStart: vi.fn(),
				onPhaseStream: vi.fn(),
				onPhaseRetry: vi.fn(),
				onPhaseComplete: vi.fn(),
				onError: vi.fn(),
				onAllComplete: vi.fn(),
			},
			retryConfig: { retryCount: 2, backoffIntervalSeconds: 0 },
		},
		providerConfigs: {
			plotPlanner: { id: 'p', model: 'm' } as never,
			writer: { id: 'w', model: 'm' } as never,
			reviewer: undefined,
			editor: undefined,
			gameMaster: { id: 'g', model: 'm' } as never,
			summarizer: undefined,
			minorTaskAgent: undefined,
		},
		prompts: {
			generalInstructions: '',
			mainChatSystemPrompt: 'SYS',
			writerOutputTemplate: '',
			writerRole: 'WRITER_ROLE',
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: 'WRITER_TASK',
			epilogueWriterExtractionPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: 'PP_TASK',
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt: 'GM_TASK',
		},
		effectiveTargetWordCount: '400',
		currentScene: '5',
		completedScenes: 4,
		directorNotes: '',
		previousScenePlot: PLAN,
		tools: undefined,
		story: {
			storyId: 's1',
			storyName: 'Story',
			actLine: {
				id: 'l1',
				actId: 'a1',
				name: 'Main',
				isMainLine: true,
				createdAt: 0,
				plotMode: 'phaseEvent',
				currentActPhase: 'rising-action',
				actPhaseBoundaries: [],
				lastPlotGeneration: 1,
				actNumber: 1,
				phasePacing: null,
				currentScene: 5,
			} as ActLineContext,
		},
		assistant: { messageId: 'msg-5', messageSequence: 9 },
		narrativeOverrides: createNarrativeOverrides(),
		phaseEventTracker: tracker,
		context: {
			worldContent: 'WORLD',
			actPlot: 'PLOT',
			previousActSummaries: [],
			summarizationPoint: 0,
			characterProfiles: ['## Character Profiles\n\nElena'],
			actSummaryAtSP: '',
			scenesSections: ['## Scene 4\n\nEarlier text'],
			upcomingScenePlot: PLAN,
			plotMode: 'phaseEvent',
			phaseEventStates,
		},
		compression: { completedScenes: 4, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

describe('phase-event pipeline wiring (Writer retry, tails, GM/PP prefix sharing)', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		streamWithRetryMock.mockReset();
	});

	it('resets failed Writer retry transitions via onAttemptStart, emits active outcomes to Writer, and shares same-turn updates across GM & Plot Planner without spoiling GM', async () => {
		const ctx = makeCtx();
		const capturedByCall: { messages: { content: string }[] }[] = [];

		let writerCalls = 0;
		streamWithRetryMock.mockImplementation(async (_sys, messages, opts: { onAttemptStart?: () => void }) => {
			capturedByCall.push({ messages });
			// Simulate Writer failing on attempt 1 after recording a ghost transition, then succeeding on attempt 2.
			if (messages.some((m: { content: string }) => m.content.includes('WRITER_TASK'))) {
				writerCalls++;
				opts.onAttemptStart?.();
				if (writerCalls === 1) {
					ctx.phaseEventTracker!.recordTransition({
						title: 'Blood Moon',
						normalizedTitle: 'blood moon',
						fromStatus: 'untriggered',
						toStatus: 'active',
						sceneNumber: 5,
					});
					throw new Error('transient stream error');
				}
				ctx.phaseEventTracker!.recordTransition({
					title: 'The Vault',
					normalizedTitle: 'the vault',
					fromStatus: 'active',
					toStatus: 'resolved',
					sceneNumber: 5,
				});
				return {
					state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nVault resolved.', reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}

			if (messages.some((m: { content: string }) => m.content.includes('GM_TASK'))) {
				return {
					state: {
						content: 'GM output',
						reasoning: null,
						variables: {
							sceneTitle: null,
							background: null,
							narrativeBody: null,
							turnOfEvents: null,
							cg: null,
							gameData: { activePlotThreads: [], decisionContext: 'Choose', decisions: ['Move on'] },
						},
					},
					resultMetadata: Promise.resolve(METADATA),
				};
			}

			return {
				state: { content: '# Phase Events\n\nRefreshed plan', reasoning: null, variables: null },
				resultMetadata: Promise.resolve(METADATA),
			};
		});

		const trackPhase: TrackPhase = (_name, result) => result.state;
		const writerState: PipelineState = await runWriterPhase(ctx, {}, trackPhase);

		// Failed attempt's Blood Moon ghost transition must be gone; only The Vault active -> resolved survives.
		expect(writerCalls).toBe(2);
		expect(writerState.phaseEventTransitions).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', fromStatus: 'active', toStatus: 'resolved', sceneNumber: 5 },
		]);

		// Writer saw active outcomes in its Tier-3 tail.
		const writerMsgs = capturedByCall[1]!.messages;
		const writerText = writerMsgs.map((m) => m.content).join('\n');
		expect(writerText).toContain('# Active Phase Events (Planned Reference)');
		expect(writerText).toContain('Secret-vault-outcome');
		expect(writerText).not.toContain('Secret-moon-outcome');

		// Run GM & Plot Planner (works identically on resume since transitions live in PipelineState).
		const finalState = await runGamePhases(ctx, writerState, trackPhase);
		expect(finalState.gameData?.decisions).toEqual(['Move on']);
		expect(finalState.scenePlot).toContain('Refreshed plan');
		const gmMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('GM_TASK')))!.messages;
		const ppMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('PP_TASK')))!.messages;

		// Shared prefix up through ## Character Profiles is byte-identical across Writer, GM, and Plot Planner.
		const profilesIdx = writerMsgs.findIndex((m) => m.content.includes('## Character Profiles'));
		expect(gmMsgs.slice(0, profilesIdx + 1)).toEqual(writerMsgs.slice(0, profilesIdx + 1));
		expect(ppMsgs.slice(0, profilesIdx + 1)).toEqual(writerMsgs.slice(0, profilesIdx + 1));

		// GM and Plot Planner BOTH receive # Phase Event Status Updates (Scene 5) right after # Editor Output, sharing prefix through it!
		const updatesIdx = gmMsgs.findIndex((m) => m.content.includes('# Phase Event Status Updates (Scene 5)'));
		expect(updatesIdx).toBeGreaterThan(profilesIdx + 1);
		expect(ppMsgs.slice(0, updatesIdx + 1)).toEqual(gmMsgs.slice(0, updatesIdx + 1));
		expect(gmMsgs[updatesIdx]!.content).toContain('- **The Vault:** Active → Resolved');
		expect(gmMsgs[updatesIdx]!.content).not.toContain('Blood Moon');

		// Strict spoiler boundary: GM NEVER sees Secret-vault-outcome or Secret-moon-outcome, while Plot Planner gets the full plan.
		const gmText = gmMsgs.map((m) => m.content).join('\n');
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toContain('Secret-vault-ending');
		expect(gmText).not.toContain('Secret-moon-outcome');
		const ppText = ppMsgs.map((m) => m.content).join('\n');
		expect(ppText).toContain('# Previous Phase Events (Full Plan)');
		expect(ppText).toContain('Secret-vault-outcome');
	});

	it('resumes runGamePhases from persisted PipelineState.phaseEventTransitions without re-running Writer', async () => {
		const ctx = makeCtx();
		const capturedByCall: { messages: { content: string }[] }[] = [];

		streamWithRetryMock.mockImplementation(async (_sys, messages) => {
			capturedByCall.push({ messages });
			if (messages.some((m: { content: string }) => m.content.includes('GM_TASK'))) {
				return {
					state: {
						content: 'GM output',
						reasoning: null,
						variables: {
							sceneTitle: null,
							background: null,
							narrativeBody: null,
							turnOfEvents: null,
							cg: null,
							gameData: { activePlotThreads: [], decisionContext: 'Resume choice', decisions: ['Continue'] },
						},
					},
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			return {
				state: { content: '# Phase Events\n\nResumed plan', reasoning: null, variables: null },
				resultMetadata: Promise.resolve(METADATA),
			};
		});

		// Simulate crash recovery: tracker has zero in-memory transitions because Writer already ran in an earlier session.
		const resumedState: PipelineState = {
			editorOutput: '## Scene Title\nScene 5\n\n## Narrative Body\nResumed prose.',
			phaseEventTransitions: [
				{ title: 'The Vault', normalizedTitle: 'the vault', fromStatus: 'active', toStatus: 'resolved', sceneNumber: 5 },
			],
		};
		expect(ctx.phaseEventTracker?.getTransitions()).toEqual([]);

		const trackPhase: TrackPhase = (_name, result) => result.state;
		const finalState = await runGamePhases(ctx, resumedState, trackPhase);

		expect(finalState.gameData?.decisions).toEqual(['Continue']);
		expect(finalState.scenePlot).toContain('Resumed plan');
		expect(finalState.phaseEventTransitions).toEqual(resumedState.phaseEventTransitions);

		const gmMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('GM_TASK')))!.messages;
		const ppMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('PP_TASK')))!.messages;
		const updatesIdx = gmMsgs.findIndex((m) => m.content.includes('# Phase Event Status Updates (Scene 5)'));
		expect(updatesIdx).toBeGreaterThan(-1);
		expect(ppMsgs.slice(0, updatesIdx + 1)).toEqual(gmMsgs.slice(0, updatesIdx + 1));
		expect(gmMsgs[updatesIdx]!.content).toContain('- **The Vault:** Active → Resolved');

		const gmText = gmMsgs.map((m) => m.content).join('\n');
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toContain('Secret-vault-ending');
		expect(gmText).not.toContain('Secret-moon-outcome');
	});
});
