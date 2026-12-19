import { describe, expect, it, vi, beforeEach } from 'vitest';

const PHASE_EVENT_GM_PROMPT = 'PHASE EVENT GM\n\n{{currentScene}}\n{{currentActPhase}}\n{{phasePacing}}\n{{actPhaseBoundaries}}';
const GUIDANCE_GM_PROMPT = 'GUIDANCE GM\n\n{{currentScene}}\n{{phasePacing}}';

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getDefaultPlotMode: () => 'phaseEvent',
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

vi.mock('#lib/ai/chat/pipeline-config.ts', () => ({
	buildPipelineProviderConfigs: () => ({
		plotPlanner: undefined,
		writer: undefined,
		reviewer: undefined,
		editor: undefined,
		gameMaster: { model: 'gm-test-model' },
		summarizer: undefined,
		minorTaskAgent: undefined,
	}),
}));

vi.mock('#lib/ai/chat/pipeline-callbacks.ts', () => ({
	createOptionalCallbacks: (overrides: Record<string, unknown> = {}) => ({
		onPhaseStart: () => {},
		onPhaseStream: () => {},
		onPhaseRetry: () => {},
		onPhaseComplete: () => {},
		onPhaseFailed: () => {},
		onError: () => {},
		onAllComplete: () => {},
		...overrides,
	}),
}));

vi.mock('#lib/ai/pipeline/prompt-loader.ts', () => ({
	loadPrompts: async () => ({
		generalInstructions: '',
		mainChatSystemPrompt: '',
		guidanceGameMasterExtractionPrompt: GUIDANCE_GM_PROMPT,
		phaseEventGameMasterExtractionPrompt: PHASE_EVENT_GM_PROMPT,
	}),
}));

vi.mock('#lib/db/act-lines.ts', () => ({
	getActPhase: async () => 'rising-action',
	getActPhaseBoundaries: async () => [
		{ phase: 'introduction', sceneNumber: 1 },
		{ phase: 'rising-action', sceneNumber: 6 },
	],
}));

vi.mock('#lib/ai/pipeline/phase-executor.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/pipeline/phase-executor.ts')>();
	return { ...actual, executeStreamingPhase: vi.fn() };
});

const loadLocaleStringsSpy = vi.fn(async (_locale: string, _storyId?: string, _storyName?: string) => {});

vi.mock('#lib/localization/index.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/localization/index.ts')>();
	return {
		...actual,
		loadLocaleStrings: async (locale: string, storyId?: string, storyName?: string) => {
			loadLocaleStringsSpy(locale, storyId, storyName);
			return actual.loadLocaleStrings(locale, storyId, storyName);
		},
	};
});

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { runGameMasterRegeneration } from '#lib/ai/game-data-regenerator.ts';
import { formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { parseActPlotPhaseBudgets, resolvePhasePacing } from '#lib/ai/act-phase-pacing.ts';
import type { PipelineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { ResolvedPhaseEventState } from '#lib/ai/phase-event-status.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { ActLineMeta, ActPhaseBoundary } from '#lib/db/act-lines.ts';
import type { Story } from '#lib/db/stories.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const BOUNDARIES: ActPhaseBoundary[] = [
	{ phase: 'introduction', sceneNumber: 1 },
	{ phase: 'rising-action', sceneNumber: 6 },
];

const PHASE_BUDGETS = { introduction: 5, 'rising-action': 12, climax: 6, 'falling-action': 4, resolution: 3 } as const;

function budgetedActPlot(): string {
	return [
		'# Act Plot',
		'',
		`### ${ls('pipeline.headers.phaseBudgets')}`,
		'',
		`- **${getLocalizedActPhase('introduction')}:** ${PHASE_BUDGETS.introduction}`,
		`- **${getLocalizedActPhase('rising-action')}:** ${PHASE_BUDGETS['rising-action']}`,
		`- **${getLocalizedActPhase('climax')}:** ${PHASE_BUDGETS.climax}`,
		`- **${getLocalizedActPhase('falling-action')}:** ${PHASE_BUDGETS['falling-action']}`,
		`- **${getLocalizedActPhase('resolution')}:** ${PHASE_BUDGETS.resolution}`,
	].join('\n');
}

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

function makeContext(
	plotMode: 'guidance' | 'phaseEvent',
	upcomingScenePlot?: string,
	phaseEventStates?: ResolvedPhaseEventState[]
): PipelineContext {
	return {
		worldContent: '',
		actPlot: budgetedActPlot(),
		previousActSummaries: [],
		summarizationPoint: 0,
		characterProfiles: [],
		actSummaryAtSP: '',
		scenesSections: [],
		...(upcomingScenePlot !== undefined ? { upcomingScenePlot } : {}),
		...(phaseEventStates !== undefined ? { phaseEventStates } : {}),
		plotMode,
	};
}

async function regenerateGm(
	plotMode: 'guidance' | 'phaseEvent',
	upcomingScenePlot?: string,
	phaseEventStates?: ResolvedPhaseEventState[]
): Promise<string> {
	let prompt = '';
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		const messages = params.messages as { content: string }[];
		prompt = messages.map((m) => m.content).join('\n\n');
		return {
			state: {
				...state,
				gameMasterOutput: 'Game Master output',
				gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Hold the gate.'] },
			} as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});

	const result = await runGameMasterRegeneration({
		story: { id: 'story-1', name: 'Story' } as Story,
		actLine: {
			id: 'line-1',
			actId: 'act-1',
			name: 'Main Line',
			isMainLine: true,
			createdAt: 0,
			plotMode,
		} as ActLineMeta,
		actNumber: 1,
		sceneNumber: 21,
		editorOutput: 'Edited scene text.',
		context: makeContext(plotMode, upcomingScenePlot, phaseEventStates),
		abortSignal: new AbortController().signal,
	});

	expect(result?.decisions).toEqual(['Hold the gate.']);
	return prompt;
}

function reviewPacing() {
	const pacing = resolvePhasePacing(parseActPlotPhaseBudgets(budgetedActPlot()), 'rising-action', BOUNDARIES, 21);
	expect(pacing.status).toBe('review');
	return pacing;
}

describe('game-data regeneration phase pacing', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		loadLocaleStringsSpy.mockClear();
		executeStreamingPhaseMock.mockReset();
	});

	it('passes the same formatted pacing facts to the regenerated GM prompt', async () => {
		const prompt = await regenerateGm('phaseEvent');
		const formatted = formatPhasePacingSection(reviewPacing());

		expect(loadLocaleStringsSpy).toHaveBeenCalledWith('en', 'story-1', 'Story');
		expect(prompt).toContain('PHASE EVENT GM');
		expect(prompt).toContain(formatted);
		expect(prompt).toContain(ls('pipeline.phasePacing.guidance.review').trim());
		expect(prompt).not.toContain('{{phasePacing}}');
	});

	it('does not attach pacing facts in guidance mode', async () => {
		const prompt = await regenerateGm('guidance');
		const formatted = formatPhasePacingSection(reviewPacing());

		expect(prompt).toContain('GUIDANCE GM');
		expect(prompt).not.toContain(formatted);
		expect(prompt).not.toContain('{{phasePacing}}');
	});

	it('projects phase-event hidden fields out of the regenerated GM prompt', async () => {
		const outcome = 'The vault reveals the sealed letter';
		const endingAlignment = 'Toward **Bad** if *Rosa* lies';
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Prerequisite:** Have the brass key',
			'  - **Trigger:** Open the vault door',
			`  - **Outcome:** ${outcome}`,
			`  - **Ending Alignment:** ${endingAlignment}`,
			'',
			'## Open Threads',
			'',
			'- **Thread:** The missing ledger',
			'  - **Status:** developing',
		].join('\n');

		const prompt = await regenerateGm('phaseEvent', plan);

		expect(prompt).toContain('# Upcoming Scene Plot');
		expect(prompt).toContain('**Event:** The Vault');
		expect(prompt).toContain('**Trigger:** Open the vault door');
		expect(prompt).toContain('The missing ledger');
		expect(prompt).toContain(ls('pipeline.extraction.upcomingScenePlotDescription.phaseEventSummary'));
		expect(prompt).not.toContain('**Outcome:**');
		expect(prompt).not.toContain('**Ending Alignment:**');
		expect(prompt).not.toContain(outcome);
		expect(prompt).not.toContain(endingAlignment);
	});

	it('leaves guidance-mode upcoming plots untouched during regeneration', async () => {
		const outcome = 'The vault reveals the sealed letter';
		const endingAlignment = 'Toward **Bad** if *Rosa* lies';
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			`  - **Trigger:** Open the vault door`,
			`  - **Outcome:** ${outcome}`,
			`  - **Ending Alignment:** ${endingAlignment}`,
		].join('\n');

		const prompt = await regenerateGm('guidance', plan);

		expect(prompt).toContain(outcome);
		expect(prompt).toContain(endingAlignment);
	});

	it('annotates persisted phaseEventStates in regenerated GM prompt without leaking outcomes', async () => {
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** Secret vault outcome',
			'  - **Ending Alignment:** Secret ending alignment',
			'',
			'- **Event:** Blood Moon',
			'  - **Trigger:** Enter the shrine',
			'  - **Outcome:** Secret moon outcome',
		].join('\n');

		const states: ResolvedPhaseEventState[] = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 18, updatedScene: 18 },
			{ title: 'Blood Moon', normalizedTitle: 'blood moon', status: 'resolved', activatedScene: 19, resolvedScene: 21, updatedScene: 21 },
		];

		const prompt = await regenerateGm('phaseEvent', plan, states);

		expect(prompt).toContain('- **Status:** Active (since Scene 18)');
		expect(prompt).toContain('- **Status:** Resolved (Scene 21)');
		expect(prompt).not.toContain('Secret vault outcome');
		expect(prompt).not.toContain('Secret ending alignment');
		expect(prompt).not.toContain('Secret moon outcome');
		expect(prompt).not.toContain('# Active Phase Events (Planned Reference)');
	});
});
