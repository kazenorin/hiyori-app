import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Runtime wiring for the phase-pacing signal: the phase-event Writer, GM, and Planner must all
 * receive the same formatted facts, unavailable pacing must stay unavailable, and the removed
 * Scene Plot estimate channel must not reappear. Assertions compare against the formatter output
 * rather than prompt prose so concurrent prompt wording changes do not make this test brittle.
 */
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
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

vi.mock('#lib/ai/pipeline/phase-executor.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/pipeline/phase-executor.ts')>();
	return { ...actual, executeStreamingPhase: vi.fn() };
});

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { runGamePhases, runWriterPhase, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import { formatPhasePacingGuidance, formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { getLocalizedActPhase, sceneCountLabel, upcomingScenePlotPhaseEventSummaryDescription } from '#lib/definitions/pipeline-prompts.ts';
import { parseActPlotPhaseBudgets, resolvePhasePacing, type PhasePacing } from '#lib/ai/act-phase-pacing.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamState } from '#lib/ai/chat-callbacks.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];
type PlotMode = 'guidance' | 'phaseEvent';

const PROMPT_FILES = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function promptFile(locale: Locale, category: 'writer' | 'game-master' | 'plot-planner' | 'character', name: string): string {
	const key = `../fs/${locale}/prompts/${category}/${name}.md`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

function phasePrompts(locale: Locale) {
	return {
		generalInstructions: '',
		mainChatSystemPrompt: '',
		writerOutputTemplate: promptFile(locale, 'writer', 'writer-output-template'),
		writerRole: promptFile(locale, 'writer', 'writer-role'),
		characterNamingRules: promptFile(locale, 'character', 'character-naming-rules'),
		guidanceWriterExtractionPrompt: promptFile(locale, 'writer', 'guidance-writer-extraction-prompt'),
		phaseEventWriterExtractionPrompt: promptFile(locale, 'writer', 'phase-event-writer-extraction-prompt'),
		epilogueWriterExtractionPrompt: promptFile(locale, 'writer', 'epilogue-writer-extraction-prompt'),
		reliveReconciliationPrompt: '',
		reviewerExtractionPrompt: '',
		quickReviewerExtractionPrompt: '',
		editorExtractionPrompt: '',
		guidancePlotPlannerExtractionPrompt: promptFile(locale, 'plot-planner', 'guidance-plot-planner-prompt'),
		phaseEventPlotPlannerExtractionPrompt: promptFile(locale, 'plot-planner', 'phase-event-plot-planner-prompt'),
		guidanceGameMasterExtractionPrompt: promptFile(locale, 'game-master', 'guidance-game-master-extraction-prompt'),
		phaseEventGameMasterExtractionPrompt: promptFile(locale, 'game-master', 'phase-event-game-master-extraction-prompt'),
	};
}

const BOUNDARIES: ActPhaseBoundary[] = [
	{ phase: 'introduction', sceneNumber: 1 },
	{ phase: 'rising-action', sceneNumber: 6 },
];

const PHASE_BUDGETS: Record<ActPhase, number> = {
	introduction: 5,
	'rising-action': 12,
	climax: 6,
	'falling-action': 4,
	resolution: 3,
};

function phaseBudgetSection(): string {
	return [
		`### ${ls('pipeline.headers.phaseBudgets')}`,
		'',
		`- **${getLocalizedActPhase('introduction')}:** ${PHASE_BUDGETS.introduction}`,
		`- **${getLocalizedActPhase('rising-action')}:** ${PHASE_BUDGETS['rising-action']}`,
		`- **${getLocalizedActPhase('climax')}:** ${PHASE_BUDGETS.climax}`,
		`- **${getLocalizedActPhase('falling-action')}:** ${PHASE_BUDGETS['falling-action']}`,
		`- **${getLocalizedActPhase('resolution')}:** ${PHASE_BUDGETS.resolution}`,
	].join('\n');
}

function budgetedActPlot(): string {
	return ['# Act Plot', '', phaseBudgetSection()].join('\n');
}

const LEGACY_ESTIMATE_LABEL: Record<Locale, string> = {
	en: 'Estimated length',
	'zh-Hant-HK': '預計長度',
};

const LEGACY_ESTIMATE_REQUIREMENT: Record<Locale, string> = {
	en: 'Your output must end with this section. Estimate the number of scenes this phase will span, written as a single integer.',
	'zh-Hant-HK': '你的輸出必須以此區段作結。估計此階段將涵蓋的場景數量，以一個整數表示。',
};

const LEGACY_PLACEHOLDERS = [
	'{{currentActPhaseProgress}}',
	'{{estimatedPhaseLength}}',
	'{{earlyPhaseThreshold}}',
	'{{latePhaseThreshold}}',
];

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

function makeCtx(
	locale: Locale,
	plotMode: PlotMode,
	phasePacing: PhasePacing | null,
	currentActPhase: ActPhase | null
): PipelineRunContext {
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
			retryConfig: { retryCount: 0, backoffIntervalSeconds: 0 },
		},
		providerConfigs: {
			plotPlanner: undefined,
			writer: undefined,
			reviewer: undefined,
			editor: undefined,
			gameMaster: undefined,
			summarizer: undefined,
			minorTaskAgent: undefined,
		},
		prompts: phasePrompts(locale),
		effectiveTargetWordCount: '400',
		currentScene: '21',
		completedScenes: 20,
		directorNotes: '',
		skipReviewerEditor: false,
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
				plotMode,
				currentActPhase,
				actPhaseBoundaries: BOUNDARIES,
				lastPlotGeneration: null,
				actNumber: 1,
				phasePacing,
				currentScene: 21,
			} as ActLineContext,
		},
		assistant: { messageId: 'msg-1', messageSequence: 1 },
		narrativeOverrides: createNarrativeOverrides(),
		context: {
			worldContent: '',
			actPlot: '',
			previousActSummaries: [],
			summarizationPoint: 0,
			characterProfiles: [],
			actSummaryAtSP: '',
			scenesSections: [],
			plotMode,
		},
		compression: { completedScenes: 20, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

interface CapturedPhase {
	messages: string[];
	prompt: string;
	buildStateUpdate: (ss: StreamState) => Partial<PipelineState>;
}

interface CaptureOptions {
	upcomingScenePlot?: string;
	scenesSections?: string[];
	characterProfiles?: string[];
}

/** Drive the real Writer, GM, and Planner wiring with the streaming phase mocked out. */
async function capturePhasePrompts(
	locale: Locale,
	plotMode: PlotMode,
	phasePacing: PhasePacing | null,
	currentActPhase: ActPhase | null,
	options: CaptureOptions = {}
): Promise<Record<string, CapturedPhase>> {
	const captured: Record<string, CapturedPhase> = {};
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		const contents = (params.messages as { content: string }[]).map((m) => m.content);
		captured[params.phaseName] = {
			messages: contents,
			prompt: contents[contents.length - 1] ?? '',
			buildStateUpdate: params.buildStateUpdate,
		};
		const patch: Partial<PipelineState> =
			params.phaseName === 'GAME_MASTER'
				? { gameMasterOutput: 'gm output' }
				: params.phaseName === 'PLOT_PLANNER'
					? { scenePlot: 'planner output' }
					: {};
		return {
			state: { ...state, ...patch } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	const ctx = makeCtx(locale, plotMode, phasePacing, currentActPhase);
	if (options.upcomingScenePlot !== undefined) ctx.context.upcomingScenePlot = options.upcomingScenePlot;
	if (options.scenesSections !== undefined) ctx.context.scenesSections = options.scenesSections;
	if (options.characterProfiles !== undefined) ctx.context.characterProfiles = options.characterProfiles;
	await runWriterPhase(ctx, {}, trackPhase);
	await runGamePhases(ctx, { editorOutput: 'Edited scene.' }, trackPhase);
	return captured;
}

function phaseEventPlan(locale: Locale) {
	if (locale === 'en') {
		const event = 'The Vault';
		const prerequisite = 'Have the brass key';
		const trigger = 'Open the vault door';
		const outcome = 'The vault reveals the sealed letter';
		const endingAlignment = 'Toward **Bad** if *Rosa* lies';
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			`- **Event:** ${event}`,
			`  - **Prerequisite:** ${prerequisite}`,
			`  - **Trigger:** ${trigger}`,
			`  - **Outcome:** ${outcome}`,
			`  - **Ending Alignment:** ${endingAlignment}`,
			'',
			'## Open Threads',
			'',
			'- **Thread:** The missing ledger',
			'  - **Status:** developing',
		].join('\n');
		return { plan, event, prerequisite, trigger, outcome, endingAlignment };
	}
	const event = '密室';
	const prerequisite = '持有黃銅鑰匙';
	const trigger = '打開密室大門';
	const outcome = '密室揭示密封信件';
	const endingAlignment = '若 *羅莎* 說謊則走向 **壞結局**';
	const plan = [
		'# 階段事件',
		'',
		'## 獨立事件',
		'',
		`- **事件:** ${event}`,
		`  - **前置條件:** ${prerequisite}`,
		`  - **觸發條件:** ${trigger}`,
		`  - **結果：** ${outcome}`,
		`  - **結局傾向:** ${endingAlignment}`,
		'',
		'## 未解線索',
		'',
		'- **線索:** 失蹤的帳簿',
		'  - **狀態:** 發展中',
	].join('\n');
	return { plan, event, prerequisite, trigger, outcome, endingAlignment };
}

function strippedPhaseEventPlan(locale: Locale): string {
	if (locale === 'en') {
		return ['# Phase Events', '', '## Standalone Events', '', '- **Event:** The Vault', '  - **Trigger:** Open the vault door'].join('\n');
	}
	return ['# 階段事件', '', '## 獨立事件', '', '- **事件:** 密室', '  - **觸發條件:** 打開密室大門'].join('\n');
}

function reviewPacing(): PhasePacing {
	const budgets = parseActPlotPhaseBudgets(budgetedActPlot());
	const pacing = resolvePhasePacing(budgets, 'rising-action', BOUNDARIES, 21);
	expect(pacing.status).toBe('review');
	return pacing;
}

describe('phase pacing runtime wiring', () => {
	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: Writer, GM, and Planner each receive their role-scoped review pacing block', async (locale) => {
		await loadLocaleStrings(locale);
		const pacing = reviewPacing();
		const captured = await capturePhasePrompts(locale, 'phaseEvent', pacing, 'rising-action');

		const roleByPhase = {
			WRITER: 'writer',
			GAME_MASTER: 'gameMaster',
			PLOT_PLANNER: 'plotPlanner',
		} as const;
		for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
			const formatted = formatPhasePacingSection(pacing, roleByPhase[phase]);
			const prompt = captured[phase]?.prompt;
			expect(prompt, phase).toBeDefined();
			expect(prompt, phase).toContain(formatted);
			expect(prompt, phase).not.toContain('{{phasePacing}}');
			expect(prompt, phase).not.toContain(LEGACY_ESTIMATE_LABEL[locale]);
			expect(prompt, phase).not.toContain(LEGACY_ESTIMATE_REQUIREMENT[locale]);
			for (const placeholder of LEGACY_PLACEHOLDERS) {
				expect(prompt, `${phase} ${placeholder}`).not.toContain(placeholder);
			}
		}
	});

	it.each(LOCALES)('%s: an unreadable allocation flows through as unavailable, not a default estimate', async (locale) => {
		await loadLocaleStrings(locale);
		const unreadable = 'The Act Plot discusses rising action and maybe 12 scenes, but has no phase allocations.';
		expect(parseActPlotPhaseBudgets(unreadable)).toBeNull();
		const pacing = resolvePhasePacing(parseActPlotPhaseBudgets(unreadable), 'rising-action', BOUNDARIES, 21);
		expect(pacing.status).toBe('unavailable');
		expect(pacing.referenceScenes).toBeNull();

		const unavailable = ls('pipeline.phasePacing.labels.unavailable');
		const formatted = formatPhasePacingSection(pacing);
		expect(formatted).toContain(ls('pipeline.phasePacing.statuses.unavailable'));
		expect(formatted).toContain(ls('pipeline.phasePacing.labels.scenesInPhase', { scenes: sceneCountLabel(15) }));
		expect(formatted).not.toContain(ls('pipeline.phasePacing.labels.referenceAllocation', { scenes: unavailable }));
		expect(formatted).not.toContain(ls('pipeline.phasePacing.guidance.shared'));
		expect(formatted).toContain(ls('pipeline.phasePacing.guidance.unavailable').trim());

		const captured = await capturePhasePrompts(locale, 'phaseEvent', pacing, 'rising-action');
		for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
			const prompt = captured[phase]?.prompt;
			expect(prompt, phase).toBeDefined();
			expect(prompt, phase).toContain(formatted);
			expect(prompt, phase).toContain(ls('pipeline.phasePacing.guidance.unavailable').trim());
		}
	});

	it.each(LOCALES)('%s: a legacy prose-only Act Plot with single-integer phase allocations falls back to valid pacing', async (locale) => {
		await loadLocaleStrings(locale);
		const legacyProse = [
			'# Act Plot',
			'',
			'### Act Phases',
			'',
			'1. **Introduction phase [Estimated: 5 scenes]:** [Opening.]',
			'2. **Rising-action phase [Estimated: 12 scenes]:** [Escalation.]',
			'3. **Climax phase [Estimated: 6 scenes]:** [Confrontation.]',
			'4. **Falling-action phase [Estimated: 4 scenes]:** [Aftermath.]',
			'5. **Resolution phase [Estimated: 3 scenes]:** [Closing.]',
		].join('\n');

		expect(legacyProse).not.toContain(`### ${ls('pipeline.headers.phaseBudgets')}`);
		const budgets = parseActPlotPhaseBudgets(legacyProse);
		expect(budgets).toEqual(PHASE_BUDGETS);
		const pacing = resolvePhasePacing(budgets, 'rising-action', BOUNDARIES, 21);
		expect(pacing).toMatchObject({
			phase: 'rising-action',
			referenceScenes: 12,
			scenesInPhase: 15,
			overBy: 3,
			graceScenes: 3,
			status: 'review',
		});

		const captured = await capturePhasePrompts(locale, 'phaseEvent', pacing, 'rising-action');
		const roleByPhase = {
			WRITER: 'writer',
			GAME_MASTER: 'gameMaster',
			PLOT_PLANNER: 'plotPlanner',
		} as const;
		for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
			const prompt = captured[phase]?.prompt;
			expect(prompt, phase).toBeDefined();
			expect(prompt, phase).toContain(formatPhasePacingGuidance(pacing, roleByPhase[phase]));
			expect(prompt, phase).not.toMatch(/\{\{\w+\}\}/);
		}
	});

	it.each(LOCALES)('%s: guidance-mode prompts are unchanged even when a pacing snapshot exists', async (locale) => {
		await loadLocaleStrings(locale);
		const pacing = reviewPacing();
		const captured = await capturePhasePrompts(locale, 'guidance', pacing, 'rising-action');
		const roleByPhase = {
			WRITER: 'writer',
			GAME_MASTER: 'gameMaster',
			PLOT_PLANNER: 'plotPlanner',
		} as const;

		for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
			const formatted = formatPhasePacingSection(pacing, roleByPhase[phase]);
			const prompt = captured[phase]?.prompt;
			expect(prompt, phase).toBeDefined();
			expect(prompt, phase).not.toContain(formatted);
			expect(prompt, phase).not.toContain('{{phasePacing}}');
			expect(prompt, phase).not.toMatch(/{{\w+}}/);
		}
	});

	it.each(LOCALES)(
		'%s: Writer and GM receive the redacted plan in the shared prefix while the Planner gets the full plan in its tail',
		async (locale) => {
			await loadLocaleStrings(locale);
			const fixture = phaseEventPlan(locale);
			const profileHeader = `## ${ls('common.headers.characterProfiles')}`;
			const captured = await capturePhasePrompts(locale, 'phaseEvent', reviewPacing(), 'rising-action', {
				upcomingScenePlot: fixture.plan,
				scenesSections: ['## Scene 21\n\nScene body'],
				characterProfiles: [`${profileHeader}\n\nElena`],
			});

			const writer = captured.WRITER!;
			const gm = captured.GAME_MASTER!;
			const planner = captured.PLOT_PLANNER!;
			expect(writer).toBeDefined();
			expect(gm).toBeDefined();
			expect(planner).toBeDefined();
			for (const phase of [writer, gm, planner]) {
				expect(phase.prompt, 'unresolved placeholder').not.toMatch(/\{\{\w+\}\}/);
			}

			const sharedPrefix = (phase: CapturedPhase) => {
				const profileIndex = phase.messages.findIndex((m) => m.startsWith(profileHeader));
				expect(profileIndex).toBeGreaterThan(-1);
				return phase.messages.slice(0, profileIndex + 1);
			};
			const writerPrefix = sharedPrefix(writer);
			const gmPrefix = sharedPrefix(gm);
			const plannerPrefix = sharedPrefix(planner);
			expect(gmPrefix).toEqual(writerPrefix);
			expect(plannerPrefix).toEqual(writerPrefix);

			const plotHeader = `# ${ls('common.headers.upcomingScenePlot')}`;
			const plotMessage = writerPrefix.find((m) => m.startsWith(plotHeader));
			expect(plotMessage).toBeDefined();
			const prefixText = writerPrefix.join('\n');
			expect(prefixText).toContain(upcomingScenePlotPhaseEventSummaryDescription());
			expect(prefixText).not.toContain(ls('pipeline.extraction.upcomingScenePlotDescription.phaseEvent'));
			const plotBody = plotMessage!.split('---\n\n').at(-1) ?? '';
			expect(plotBody).toContain(fixture.event);
			expect(plotBody).toContain(fixture.prerequisite);
			expect(plotBody).toContain(fixture.trigger);
			expect(plotBody).not.toContain(fixture.outcome);
			expect(plotBody).not.toContain(fixture.endingAlignment);
			expect(plotBody).not.toContain(ls('pipeline.phaseEvents.labels.outcome'));
			expect(plotBody).not.toContain(ls('pipeline.phaseEvents.labels.endingAlignment'));

			const editorMessage = `## ${ls('common.headers.editorOutput')}\n\nEdited scene.`;
			expect(gm.messages).toContain(editorMessage);
			expect(planner.messages).toContain(editorMessage);
			const editorIndex = planner.messages.indexOf(editorMessage);

			const fullPlanHeader = `# ${ls('pipeline.phaseEvents.headers.fullPreviousPlan')}`;
			expect(fullPlanHeader).toBe(locale === 'en' ? '# Previous Phase Events (Full Plan)' : '# 先前階段事件 (完整計劃)');
			const fullPlanIndex = planner.messages.findIndex((m) => m.startsWith(fullPlanHeader));
			expect(fullPlanIndex).toBeGreaterThan(-1);
			expect(fullPlanIndex).toBeGreaterThan(editorIndex);
			const fullPlanMessage = planner.messages[fullPlanIndex]!;
			expect(fullPlanMessage).toContain(fixture.event);
			expect(fullPlanMessage).toContain(fixture.prerequisite);
			expect(fullPlanMessage).toContain(fixture.trigger);
			expect(fullPlanMessage).toContain(fixture.outcome);
			expect(fullPlanMessage).toContain(fixture.endingAlignment);
			expect(fullPlanMessage).toContain(ls('pipeline.phaseEvents.labels.outcome'));
			expect(fullPlanMessage).toContain(ls('pipeline.phaseEvents.labels.endingAlignment'));

			expect(plannerPrefix.some((m) => m.startsWith(fullPlanHeader))).toBe(false);
			expect(writer.messages.some((m) => m.startsWith(fullPlanHeader))).toBe(false);
			expect(gm.messages.some((m) => m.startsWith(fullPlanHeader))).toBe(false);
		}
	);

	it.each(LOCALES)(
		'%s: Planner does not duplicate the full plan section when the plan is unredacted or in guidance mode',
		async (locale) => {
			await loadLocaleStrings(locale);
			const fullPlanHeader = `# ${ls('pipeline.phaseEvents.headers.fullPreviousPlan')}`;
			const fixture = phaseEventPlan(locale);

			const failOpen = await capturePhasePrompts(locale, 'phaseEvent', reviewPacing(), 'rising-action', {
				upcomingScenePlot: strippedPhaseEventPlan(locale),
			});
			expect(failOpen.PLOT_PLANNER!.messages.some((m) => m.startsWith(fullPlanHeader))).toBe(false);

			const guidance = await capturePhasePrompts(locale, 'guidance', reviewPacing(), 'rising-action', {
				upcomingScenePlot: fixture.plan,
			});
			const guidancePlanner = guidance.PLOT_PLANNER!;
			expect(guidancePlanner.messages.some((m) => m.startsWith(fullPlanHeader))).toBe(false);
			expect(guidancePlanner.messages.join('\n')).toContain(fixture.outcome);
			expect(guidancePlanner.messages.join('\n')).toContain(fixture.endingAlignment);
		}
	);

	it('Planner output is stored verbatim, with no estimate extraction or default insertion', async () => {
		await loadLocaleStrings('en');
		const captured = await capturePhasePrompts('en', 'phaseEvent', reviewPacing(), 'rising-action');
		const planner = captured.PLOT_PLANNER;
		expect(planner).toBeDefined();
		const withLegacySections = '## Standalone Events\n\n- **Event:** A.\n\n## Estimated length\n\n7\n\n## Estimated length\n\n9';
		expect(planner.buildStateUpdate({ content: withLegacySections, reasoning: null, variables: null } as StreamState)).toEqual({
			scenePlot: withLegacySections,
		});
		expect(
			planner.buildStateUpdate({ content: '## Standalone Events\n\n- **Event:** A.', reasoning: null, variables: null } as StreamState)
		).toEqual({ scenePlot: '## Standalone Events\n\n- **Event:** A.' });
	});

	it('triggers the Plot Planner once when entering review even before reevaluationFrequency elapses', async () => {
		await loadLocaleStrings('en');
		const pacing = resolvePhasePacing(PHASE_BUDGETS, 'rising-action', BOUNDARIES, 21);
		expect(pacing.status).toBe('review');
		expect(pacing.overBy).toBe(3);
		expect(pacing.graceScenes).toBe(3);

		executeStreamingPhaseMock.mockImplementation(async (params, state) => {
			const patch: Partial<PipelineState> =
				params.phaseName === 'GAME_MASTER'
					? { gameMasterOutput: 'gm output' }
					: params.phaseName === 'PLOT_PLANNER'
						? { scenePlot: 'refreshed review plot' }
						: {};
			return {
				state: { ...state, ...patch } as PipelineState,
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});

		const trackPhase: TrackPhase = (_phaseName, result) => result.state;

		const enteringReviewCtx = makeCtx('en', 'phaseEvent', pacing, 'rising-action');
		enteringReviewCtx.completedScenes = 20;
		enteringReviewCtx.story.actLine.lastPlotGeneration = 18;
		const enteringResult = await runGamePhases(enteringReviewCtx, {}, trackPhase);
		expect(enteringResult.scenePlot).toBe('refreshed review plot');
		expect(executeStreamingPhaseMock.mock.calls.map(([p]) => p.phaseName)).toContain('PLOT_PLANNER');

		executeStreamingPhaseMock.mockClear();

		const nextScenePacing = resolvePhasePacing(PHASE_BUDGETS, 'rising-action', BOUNDARIES, 22);
		const nextSceneCtx = makeCtx('en', 'phaseEvent', nextScenePacing, 'rising-action');
		nextSceneCtx.completedScenes = 21;
		nextSceneCtx.story.actLine.lastPlotGeneration = 20;
		const nextResult = await runGamePhases(nextSceneCtx, {}, trackPhase);
		expect(nextResult.scenePlot).toBe('previous plot');
		expect(executeStreamingPhaseMock.mock.calls.map(([p]) => p.phaseName)).not.toContain('PLOT_PLANNER');
	});

	it('substitutes removed legacy Writer placeholders in customized prompts instead of leaking raw tokens', async () => {
		await loadLocaleStrings('en');
		const pacing = reviewPacing();
		let writerPrompt = '';
		executeStreamingPhaseMock.mockImplementation(async (params, state) => {
			const messages = params.messages as { content: string }[];
			writerPrompt = messages[messages.length - 1].content;
			return {
				state,
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});
		const ctx = makeCtx('en', 'phaseEvent', pacing, 'rising-action');
		ctx.prompts.phaseEventWriterExtractionPrompt =
			'Legacy custom: {{currentActPhaseProgress}} / {{estimatedPhaseLength}} / {{earlyPhaseThreshold}} / {{latePhaseThreshold}}';
		await runWriterPhase(ctx, {}, (_phaseName, result) => result.state);

		expect(writerPrompt).not.toMatch(/\{\{\w+\}\}/);
		expect(writerPrompt).toContain('Legacy custom: 15 / 12 / 3 / 8');
	});
});
