import { beforeEach, describe, expect, it, vi } from 'vitest';

const { streamWithRetryMock } = vi.hoisted(() => ({ streamWithRetryMock: vi.fn() }));
const flags = vi.hoisted(() => ({
	plotPlannerEnabled: true,
	reevaluationFrequency: 1,
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => false,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => flags.plotPlannerEnabled,
	getReevaluationFrequency: () => flags.reevaluationFrequency,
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
import { ACT_PHASE_ORDER, createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { createPhaseAdvanceTracker } from '#lib/ai/tools/advance-phase.ts';
import { formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { parseActPlotPhaseBudgets, resolvePhasePacing } from '#lib/ai/act-phase-pacing.ts';
import { formatActPhaseBoundariesSection, gmPhaseTransitionSection } from '#lib/definitions/pipeline-sections.ts';
import { getLocalizedActPhase, phaseEventNewPhasePlanHeader, phaseEventPhaseTransitionHeader } from '#lib/definitions/pipeline-prompts.ts';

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

const NEW_PHASE_PLAN = [
	'# Phase Events',
	'',
	'## Standalone Events',
	'',
	'- **Event:** The Clocktower Gate',
	'  - **Prerequisite:** The brass key',
	'  - **Trigger:** Ascend the clocktower',
	'  - **Outcome:** New-secret-outcome',
	'  - **Ending Alignment:** New-secret-ending',
	'',
	'- **Event:** The Last Bell',
	'  - **Trigger:** Ring the bell',
	'  - **Outcome:** New-second-outcome',
].join('\n');

const PHASE_BUDGETS: Record<ActPhase, number> = {
	introduction: 2,
	'rising-action': 4,
	climax: 5,
	'falling-action': 3,
	resolution: 2,
};

function budgetedActPlot(): string {
	const header = ls('pipeline.headers.phaseBudgets');
	const lines = ACT_PHASE_ORDER.map((phase) => `- **${getLocalizedActPhase(phase)}:** ${PHASE_BUDGETS[phase]}`);
	return ['# Act Plot', '', `### ${header}`, '', ...lines].join('\n');
}

function gmResponse() {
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
				gameData: { activePlotThreads: [], decisionContext: 'Choose', decisions: ['Advance into the new phase'] },
			},
		},
		resultMetadata: Promise.resolve(METADATA),
	};
}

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
			characterNamingRules: '',
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: 'WRITER_TASK',
			epilogueWriterExtractionPrompt: '',
			reliveReconciliationPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt:
				'PP_TASK phase={{currentActPhase}} | boundaries={{actPhaseBoundaries}} | pacing={{phasePacing}}',
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt:
				'GM_TASK phase={{currentActPhase}} | boundaries={{actPhaseBoundaries}} | pacing={{phasePacing}}',
		},
		effectiveTargetWordCount: '400',
		currentScene: '5',
		completedScenes: 4,
		directorNotes: '',
		skipReviewerEditor: false,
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
		phaseAdvanceTracker: createPhaseAdvanceTracker(),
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

function makeAdvanceCtx(): PipelineRunContext {
	const ctx = makeCtx();
	ctx.context.actPlot = budgetedActPlot();
	ctx.story.actLine = {
		...ctx.story.actLine,
		plotMode: 'phaseEvent',
		currentActPhase: 'rising-action',
		actPhaseBoundaries: [
			{ phase: 'introduction', sceneNumber: 1 },
			{ phase: 'rising-action', sceneNumber: 3 },
		],
		lastPlotGeneration: 4,
		currentScene: 5,
	};
	return ctx;
}

describe('phase-event pipeline wiring (Writer retry, tails, GM/PP prefix sharing)', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		streamWithRetryMock.mockReset();
		flags.plotPlannerEnabled = true;
		flags.reevaluationFrequency = 1;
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

	it('projects retired resolved events into the shared prefix after a refresh while keeping the Plot Planner full plan free of them', async () => {
		const ctx = makeCtx();
		const phaseEventStates = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active' as const, activatedScene: 2, updatedScene: 2 },
			{ title: 'Blood Moon', normalizedTitle: 'blood moon', status: 'resolved' as const, resolvedScene: 3, updatedScene: 3 },
			{ title: 'Retired Omen', normalizedTitle: 'retired omen', status: 'resolved' as const, resolvedScene: 4, updatedScene: 4 },
		];
		ctx.context.phaseEventStates = phaseEventStates;
		ctx.phaseEventTracker = createPhaseEventRunTracker(reconcilePhaseEventStates(parsePhaseEvents(PLAN).events, phaseEventStates));
		const capturedByCall: { messages: { content: string }[] }[] = [];

		streamWithRetryMock.mockImplementation(async (_sys, messages) => {
			capturedByCall.push({ messages });
			if (messages.some((m: { content: string }) => m.content.includes('WRITER_TASK'))) {
				return {
					state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nVault continues.', reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (messages.some((m: { content: string }) => m.content.includes('GM_TASK'))) {
				return gmResponse();
			}
			return {
				state: { content: '# Phase Events\n\nRefreshed plan', reasoning: null, variables: null },
				resultMetadata: Promise.resolve(METADATA),
			};
		});

		const trackPhase: TrackPhase = (_name, result) => result.state;
		const writerState = await runWriterPhase(ctx, {}, trackPhase);
		await runGamePhases(ctx, writerState, trackPhase);

		const writerMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('WRITER_TASK')))!.messages;
		const gmMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('GM_TASK')))!.messages;
		const ppMsgs = capturedByCall.find((c) => c.messages.some((m) => m.content.includes('PP_TASK')))!.messages;

		const profilesIdx = writerMsgs.findIndex((m) => m.content.includes('## Character Profiles'));
		expect(profilesIdx).toBeGreaterThan(0);
		const shared = writerMsgs.slice(0, profilesIdx + 1);
		expect(gmMsgs.slice(0, profilesIdx + 1)).toEqual(shared);
		expect(ppMsgs.slice(0, profilesIdx + 1)).toEqual(shared);

		const sharedText = shared.map((m) => m.content).join('\n');
		expect(sharedText).toContain('## Resolved Events');
		expect(sharedText).toContain('- **Retired Omen** — Resolved (Scene 4)');
		expect(sharedText).toContain('- **Status:** Resolved (Scene 3)');
		const resolvedBlock = sharedText.slice(sharedText.indexOf('## Resolved Events'));
		expect(resolvedBlock).not.toContain('The Vault');
		expect(resolvedBlock).not.toContain('Blood Moon');

		const ppFull = ppMsgs.find((m) => m.content.includes('# Previous Phase Events (Full Plan)'));
		expect(ppFull).toBeDefined();
		expect(ppFull!.content).not.toContain('## Resolved Events');
		expect(ppFull!.content).not.toContain('Retired Omen');

		const gmText = gmMsgs.map((m) => m.content).join('\n');
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toContain('Secret-vault-ending');
		expect(gmText).not.toContain('Secret-moon-outcome');
	});

	it('resets deferred phase advance on Writer retry so a failed attempt does not leak into the retry', async () => {
		const ctx = makeCtx();
		let writerCalls = 0;
		streamWithRetryMock.mockImplementation(async (_sys, messages, opts: { onAttemptStart?: () => void }) => {
			if (!messages.some((m: { content: string }) => m.content.includes('WRITER_TASK'))) throw new Error('unexpected phase');
			writerCalls++;
			opts.onAttemptStart?.();
			if (writerCalls === 1) {
				ctx.phaseAdvanceTracker!.recordAdvance('climax');
				throw new Error('transient stream error');
			}
			return {
				state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nRetried without advancing.', reasoning: null, variables: null },
				resultMetadata: Promise.resolve(METADATA),
			};
		});
		const trackPhase: TrackPhase = (_name, result) => result.state;

		const writerState = await runWriterPhase(ctx, {}, trackPhase);

		expect(writerCalls).toBe(2);
		expect(writerState.advancedToPhase).toBeUndefined();
		expect(ctx.phaseAdvanceTracker?.getAdvancedToPhase()).toBeUndefined();
	});

	it('captures the deferred phase advance from the Writer retry attempt that succeeds', async () => {
		const ctx = makeCtx();
		let writerCalls = 0;
		streamWithRetryMock.mockImplementation(async (_sys, messages, opts: { onAttemptStart?: () => void }) => {
			if (!messages.some((m: { content: string }) => m.content.includes('WRITER_TASK'))) throw new Error('unexpected phase');
			writerCalls++;
			opts.onAttemptStart?.();
			ctx.phaseAdvanceTracker!.recordAdvance('climax');
			if (writerCalls === 1) throw new Error('transient stream error');
			return {
				state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nRetried and advanced.', reasoning: null, variables: null },
				resultMetadata: Promise.resolve(METADATA),
			};
		});
		const trackPhase: TrackPhase = (_name, result) => result.state;

		const writerState = await runWriterPhase(ctx, {}, trackPhase);

		expect(writerCalls).toBe(2);
		expect(writerState.advancedToPhase).toBe('climax');
	});

	it('runs Plot Planner before GM on a phase-advance turn, shares the prefix, and hands GM only the redacted new plan', async () => {
		flags.reevaluationFrequency = 5;
		const ctx = makeAdvanceCtx();
		const calls: Record<string, { messages: { content: string }[] }> = {};
		const order: string[] = [];
		let trackedWhenGmStarted: string[] = [];
		const tracked: string[] = [];
		const trackedStates: { name: string; state: PipelineState }[] = [];

		streamWithRetryMock.mockImplementation(async (_sys, messages, opts: { onAttemptStart?: () => void }) => {
			const contents = messages.map((m: { content: string }) => m.content);
			if (contents.some((c: string) => c.includes('WRITER_TASK'))) {
				order.push('WRITER');
				opts.onAttemptStart?.();
				ctx.phaseAdvanceTracker!.recordAdvance('climax');
				calls.WRITER = { messages };
				return {
					state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nAdvanced.', reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (contents.some((c: string) => c.includes('PP_TASK'))) {
				order.push('PLOT_PLANNER');
				calls.PLOT_PLANNER = { messages };
				return {
					state: { content: NEW_PHASE_PLAN, reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (contents.some((c: string) => c.includes('GM_TASK'))) {
				order.push('GAME_MASTER');
				trackedWhenGmStarted = [...tracked];
				calls.GAME_MASTER = { messages };
				return gmResponse();
			}
			throw new Error('unexpected phase');
		});

		const trackPhase: TrackPhase = (name, result) => {
			tracked.push(name);
			trackedStates.push({ name, state: result.state });
			return result.state;
		};

		const writerState = await runWriterPhase(ctx, {}, trackPhase);
		expect(writerState.advancedToPhase).toBe('climax');
		const finalState = await runGamePhases(ctx, writerState, trackPhase);

		expect(finalState.gameData?.decisions).toEqual(['Advance into the new phase']);
		expect(finalState.scenePlot).toBe(NEW_PHASE_PLAN);
		expect(order).toEqual(['WRITER', 'PLOT_PLANNER', 'GAME_MASTER']);
		expect(tracked).toEqual(['WRITER', 'PLOT_PLANNER', 'GAME_MASTER']);
		expect(trackedWhenGmStarted).toEqual(['WRITER', 'PLOT_PLANNER']);
		expect(trackedStates.find((entry) => entry.name === 'PLOT_PLANNER')?.state.scenePlot).toBe(NEW_PHASE_PLAN);

		const profilesIdx = (messages: { content: string }[]) => messages.findIndex((m) => m.content.includes('## Character Profiles'));
		const writerPrefix = calls.WRITER!.messages.slice(0, profilesIdx(calls.WRITER!.messages) + 1);
		const ppPrefix = calls.PLOT_PLANNER!.messages.slice(0, profilesIdx(calls.PLOT_PLANNER!.messages) + 1);
		const gmPrefix = calls.GAME_MASTER!.messages.slice(0, profilesIdx(calls.GAME_MASTER!.messages) + 1);
		expect(writerPrefix.length).toBeGreaterThan(1);
		expect(ppPrefix).toEqual(writerPrefix);
		expect(gmPrefix).toEqual(writerPrefix);

		const climaxLabel = getLocalizedActPhase('climax');
		const boundaries = [...ctx.story.actLine.actPhaseBoundaries, { phase: 'climax' as const, sceneNumber: 5, isSeeded: false }];
		const expectedPacing = resolvePhasePacing(parseActPlotPhaseBudgets(ctx.context.actPlot), 'climax', boundaries, 5);
		expect(expectedPacing).toMatchObject({ phase: 'climax', scenesInPhase: 0, overBy: 0, status: 'within' });
		const formattedPacing = formatPhasePacingSection(expectedPacing);
		const formattedBoundaries = formatActPhaseBoundariesSection(boundaries).join('\n');

		const ppText = calls.PLOT_PLANNER!.messages.map((m) => m.content).join('\n');
		expect(ppText).toContain(`PP_TASK phase=${climaxLabel}`);
		expect(ppText).toContain(formattedBoundaries);
		expect(ppText).toContain(formattedPacing);
		expect(ppText).toContain(`# ${phaseEventPhaseTransitionHeader(5)}`);
		expect(ppText).not.toContain('# Previous Phase Events (Full Plan)');
		expect(ppText).not.toContain('Secret-vault-outcome');
		expect(ppText).not.toMatch(/\{\{\w+\}\}/);

		const gmText = calls.GAME_MASTER!.messages.map((m) => m.content).join('\n');
		expect(gmText).toContain(`GM_TASK phase=${climaxLabel}`);
		expect(gmText).toContain(formattedBoundaries);
		expect(gmText).toContain(formattedPacing);
		expect(gmText).toContain(`# ${phaseEventNewPhasePlanHeader(climaxLabel)}`);
		expect(gmText).toContain('The Clocktower Gate');
		expect(gmText).toContain('The Last Bell');
		expect(gmText).not.toContain('New-secret-outcome');
		expect(gmText).not.toContain('New-secret-ending');
		expect(gmText).not.toContain('New-second-outcome');
		expect(gmText).not.toContain(`**${ls('pipeline.phaseEvents.labels.outcome')}:**`);
		expect(gmText).not.toContain(`**${ls('pipeline.phaseEvents.labels.endingAlignment')}:**`);
		expect(gmText).not.toContain(`# ${phaseEventPhaseTransitionHeader(5)}`);
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toMatch(/\{\{\w+\}\}/);
	});

	it('shares the prefix on a same-turn phase advance without leaking old-phase resolved events into New Phase Events', async () => {
		flags.reevaluationFrequency = 5;
		const ctx = makeAdvanceCtx();
		const oldPhaseStates = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active' as const, activatedScene: 2, updatedScene: 2 },
			{ title: 'Retired Omen', normalizedTitle: 'retired omen', status: 'resolved' as const, resolvedScene: 4, updatedScene: 4 },
		];
		ctx.context.phaseEventStates = oldPhaseStates;
		ctx.phaseEventTracker = createPhaseEventRunTracker(reconcilePhaseEventStates(parsePhaseEvents(PLAN).events, oldPhaseStates));
		const calls: Record<string, { messages: { content: string }[] }> = {};

		streamWithRetryMock.mockImplementation(async (_sys, messages, opts: { onAttemptStart?: () => void }) => {
			const contents = messages.map((m: { content: string }) => m.content);
			if (contents.some((c: string) => c.includes('WRITER_TASK'))) {
				opts.onAttemptStart?.();
				ctx.phaseAdvanceTracker!.recordAdvance('climax');
				calls.WRITER = { messages };
				return {
					state: { content: '## Scene Title\nScene 5\n\n## Narrative Body\nAdvanced.', reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (contents.some((c: string) => c.includes('PP_TASK'))) {
				calls.PLOT_PLANNER = { messages };
				return {
					state: { content: NEW_PHASE_PLAN, reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (contents.some((c: string) => c.includes('GM_TASK'))) {
				calls.GAME_MASTER = { messages };
				return gmResponse();
			}
			throw new Error('unexpected phase');
		});

		const trackPhase: TrackPhase = (_name, result) => result.state;
		const writerState = await runWriterPhase(ctx, {}, trackPhase);
		await runGamePhases(ctx, writerState, trackPhase);

		const profilesIdx = (messages: { content: string }[]) => messages.findIndex((m) => m.content.includes('## Character Profiles'));
		const writerPrefix = calls.WRITER!.messages.slice(0, profilesIdx(calls.WRITER!.messages) + 1);
		const ppPrefix = calls.PLOT_PLANNER!.messages.slice(0, profilesIdx(calls.PLOT_PLANNER!.messages) + 1);
		const gmPrefix = calls.GAME_MASTER!.messages.slice(0, profilesIdx(calls.GAME_MASTER!.messages) + 1);
		expect(writerPrefix.length).toBeGreaterThan(1);
		expect(ppPrefix).toEqual(writerPrefix);
		expect(gmPrefix).toEqual(writerPrefix);

		const sharedText = writerPrefix.map((m) => m.content).join('\n');
		expect(sharedText).toContain('## Resolved Events');
		expect(sharedText).toContain('- **Retired Omen** — Resolved (Scene 4)');

		const ppText = calls.PLOT_PLANNER!.messages.map((m) => m.content).join('\n');
		expect(ppText).toContain(`# ${phaseEventPhaseTransitionHeader(5)}`);
		expect(ppText).not.toContain('# Previous Phase Events (Full Plan)');

		const newPhaseHeader = `# ${phaseEventNewPhasePlanHeader(getLocalizedActPhase('climax'))}`;
		const gmNewPhaseMessage = calls.GAME_MASTER!.messages.find((m) => m.content.includes(newPhaseHeader));
		expect(gmNewPhaseMessage).toBeDefined();
		expect(gmNewPhaseMessage!.content).toContain('The Clocktower Gate');
		expect(gmNewPhaseMessage!.content).not.toContain('## Resolved Events');
		expect(gmNewPhaseMessage!.content).not.toContain('Retired Omen');
		expect(gmNewPhaseMessage!.content).not.toContain('Secret-vault-outcome');

		const gmText = calls.GAME_MASTER!.messages.map((m) => m.content).join('\n');
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toContain('New-secret-outcome');
	});

	it('falls back to the Phase Transition notice and skips carry-forward when Plot Planner is disabled on an advance turn', async () => {
		flags.plotPlannerEnabled = false;
		const ctx = makeAdvanceCtx();
		const captured: { messages: { content: string }[] }[] = [];
		streamWithRetryMock.mockImplementation(async (_sys, messages) => {
			if (!messages.some((m: { content: string }) => m.content.includes('GM_TASK'))) throw new Error('unexpected phase');
			captured.push({ messages });
			return gmResponse();
		});
		const tracked: string[] = [];
		const trackPhase: TrackPhase = (name, result) => {
			tracked.push(name);
			return result.state;
		};

		const finalState = await runGamePhases(ctx, { editorOutput: 'Edited scene.', advancedToPhase: 'climax' }, trackPhase);

		expect(tracked).toEqual(['GAME_MASTER']);
		expect(finalState.scenePlot).toBeUndefined();
		const gmText = captured[0]!.messages.map((m) => m.content).join('\n');
		expect(gmText).toContain(gmPhaseTransitionSection(5, 'rising-action', 'climax'));
		expect(gmText).toContain(`GM_TASK phase=${getLocalizedActPhase('climax')}`);
		expect(gmText).not.toContain(`# ${phaseEventNewPhasePlanHeader(getLocalizedActPhase('climax'))}`);
		expect(gmText).not.toContain('Secret-vault-outcome');
		expect(gmText).not.toContain('New-secret-outcome');
	});

	it.each([
		[
			'unredacted plan',
			[
				'# Phase Events',
				'',
				'## Standalone Events',
				'',
				'- **Event:** Leaky Event',
				'  - **Trigger:** Do the thing',
				'  - **Unrecognized Secret Field:** Leak-secret-value',
			].join('\n'),
		],
		['unparseable plan', 'Raw unformatted plan containing Leak-secret-value'],
	])('falls back to the Phase Transition notice when Plot Planner returns an %s', async (_label, plannerOutput) => {
		const ctx = makeAdvanceCtx();
		const captured: { messages: { content: string }[] }[] = [];
		const order: string[] = [];
		streamWithRetryMock.mockImplementation(async (_sys, messages) => {
			const contents = messages.map((m: { content: string }) => m.content);
			if (contents.some((c: string) => c.includes('PP_TASK'))) {
				order.push('PLOT_PLANNER');
				return {
					state: { content: plannerOutput, reasoning: null, variables: null },
					resultMetadata: Promise.resolve(METADATA),
				};
			}
			if (contents.some((c: string) => c.includes('GM_TASK'))) {
				order.push('GAME_MASTER');
				captured.push({ messages });
				return gmResponse();
			}
			throw new Error('unexpected phase');
		});
		const tracked: string[] = [];
		const trackPhase: TrackPhase = (name, result) => {
			tracked.push(name);
			return result.state;
		};

		const finalState = await runGamePhases(ctx, { editorOutput: 'Edited scene.', advancedToPhase: 'climax' }, trackPhase);

		expect(order).toEqual(['PLOT_PLANNER', 'GAME_MASTER']);
		expect(tracked).toEqual(['PLOT_PLANNER', 'GAME_MASTER']);
		expect(finalState.scenePlot).toBe(plannerOutput);
		const gmText = captured[0]!.messages.map((m) => m.content).join('\n');
		expect(gmText).toContain(gmPhaseTransitionSection(5, 'rising-action', 'climax'));
		expect(gmText).not.toContain(`# ${phaseEventNewPhasePlanHeader(getLocalizedActPhase('climax'))}`);
		expect(gmText).not.toContain('Leaky Event');
		expect(gmText).not.toContain('Leak-secret-value');
		expect(gmText).not.toContain('Secret-vault-outcome');
	});

	it('skips Plot Planner and hands GM the redacted cached plan when resuming an advance turn', async () => {
		const ctx = makeAdvanceCtx();
		const captured: { messages: { content: string }[] }[] = [];
		streamWithRetryMock.mockImplementation(async (_sys, messages) => {
			if (!messages.some((m: { content: string }) => m.content.includes('GM_TASK'))) {
				throw new Error('Plot Planner must not run when its output is cached');
			}
			captured.push({ messages });
			return gmResponse();
		});
		const tracked: string[] = [];
		const trackPhase: TrackPhase = (name, result) => {
			tracked.push(name);
			return result.state;
		};
		const resumedState: PipelineState = {
			editorOutput: 'Edited scene.',
			advancedToPhase: 'climax',
			scenePlot: NEW_PHASE_PLAN,
		};

		const finalState = await runGamePhases(ctx, resumedState, trackPhase);

		expect(tracked).toEqual(['GAME_MASTER']);
		expect(finalState.scenePlot).toBe(NEW_PHASE_PLAN);
		const gmText = captured[0]!.messages.map((m) => m.content).join('\n');
		expect(gmText).toContain(`# ${phaseEventNewPhasePlanHeader(getLocalizedActPhase('climax'))}`);
		expect(gmText).toContain('The Clocktower Gate');
		expect(gmText).toContain(`GM_TASK phase=${getLocalizedActPhase('climax')}`);
		expect(gmText).not.toContain('New-secret-outcome');
		expect(gmText).not.toContain('New-secret-ending');
		expect(gmText).not.toContain('New-second-outcome');
		expect(gmText).not.toContain('Secret-vault-outcome');
	});
});
