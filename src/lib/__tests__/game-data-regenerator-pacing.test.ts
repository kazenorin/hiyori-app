import { describe, expect, it, vi, beforeEach } from 'vitest';

const PHASE_EVENT_GM_PROMPT =
	'PHASE EVENT GM\n\n{{currentScene}}\n{{currentActPhase}}\n{{phasePacing}}\n{{actPhaseBoundaries}}\n{{endingAlignment}}\n{{inventoryToolsInstruction}}\nEND';
const GUIDANCE_GM_PROMPT = 'GUIDANCE GM\n\n{{currentScene}}\n{{phasePacing}}\n{{endingAlignment}}\n{{inventoryToolsInstruction}}\nEND';

const settingsState = vi.hoisted(() => ({ inventoryAvailable: false }));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getDefaultPlotMode: () => 'phaseEvent',
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => settingsState.inventoryAvailable,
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

const dbSpies = vi.hoisted(() => ({
	getActPhase: vi.fn(async (_actLineId: string, _options?: { beforeSequence?: number }) => 'rising-action' as const),
	getActPhaseBoundaries: vi.fn(async (_actLineId: string, _options?: { beforeSequence?: number }) => [
		{ phase: 'introduction' as const, sceneNumber: 1 },
		{ phase: 'rising-action' as const, sceneNumber: 6 },
	]),
	getPhaseEventAlignmentPoints: vi.fn(
		async (
			_actLineId: string,
			_options?: { beforeSequence?: number; upToSequence?: number }
		): Promise<PhaseEventAlignmentPointEntry[]> => []
	),
}));

vi.mock('#lib/db/act-lines.ts', () => ({
	getActPhase: dbSpies.getActPhase,
	getActPhaseBoundaries: dbSpies.getActPhaseBoundaries,
}));

vi.mock('#lib/db/phase-event-statuses.ts', () => ({
	getPhaseEventAlignmentPoints: dbSpies.getPhaseEventAlignmentPoints,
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
import { runGameMasterRegeneration, type GameMasterRegenerationInput } from '#lib/ai/game-data-regenerator.ts';
import { formatPhasePacingGuidance, formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { formatEndingAlignmentSection } from '#lib/definitions/ending-alignment-section.ts';
import { scoreEndingAlignment } from '#lib/ai/ending-alignment-scoring.ts';
import { formatActPhaseBoundariesSection, gmPhaseTransitionSection } from '#lib/definitions/pipeline-sections.ts';
import {
	getLocalizedActPhase,
	phaseEventEndingAlignmentLabel,
	phaseEventNewPhasePlanHeader,
	phaseEventOutcomeLabel,
	phaseEventPhaseTransitionHeader,
	upcomingScenePlotPhaseEventSummaryDescription,
} from '#lib/definitions/pipeline-prompts.ts';
import { parseActPlotPhaseBudgets, resolvePhasePacing } from '#lib/ai/act-phase-pacing.ts';
import type { PipelineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { ResolvedPhaseEventState } from '#lib/ai/phase-event-status.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { ActLineMeta, ActPhaseBoundary } from '#lib/db/act-lines.ts';
import type { PhaseEventAlignmentPointEntry } from '#lib/db/phase-event-statuses.ts';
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

type GmRegenerationOverrides = Pick<GameMasterRegenerationInput, 'messageSequence' | 'advancedToPhase' | 'newPhaseScenePlot'>;
let lastRegenerationTools: unknown;

async function regenerateGm(
	plotMode: 'guidance' | 'phaseEvent',
	upcomingScenePlot?: string,
	phaseEventStates?: ResolvedPhaseEventState[],
	overrides?: GmRegenerationOverrides
): Promise<string> {
	let prompt = '';
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		const messages = params.messages as { content: string }[];
		prompt = messages.map((m) => m.content).join('\n\n');
		lastRegenerationTools = params.tools;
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
		...overrides,
	});

	expect(result?.decisions).toEqual(['Hold the gate.']);
	return prompt;
}

function reviewPacing() {
	const pacing = resolvePhasePacing(parseActPlotPhaseBudgets(budgetedActPlot()), 'rising-action', BOUNDARIES, 21);
	expect(pacing.status).toBe('review');
	return pacing;
}

function alignmentEntry(overrides: Partial<PhaseEventAlignmentPointEntry> = {}): PhaseEventAlignmentPointEntry {
	return {
		id: 'pes-1',
		messageId: 'm-1',
		messageSequence: 10,
		sceneNumber: 10,
		eventTitle: 'The Vault',
		fromStatus: 'active',
		toStatus: 'resolved',
		transitionKind: 'resolving',
		actPhase: 'climax',
		alignment: 'good',
		points: 5,
		createdAt: 1,
		...overrides,
	};
}

describe('game-data regeneration phase pacing', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		loadLocaleStringsSpy.mockClear();
		executeStreamingPhaseMock.mockReset();
		dbSpies.getActPhase.mockClear();
		dbSpies.getActPhaseBoundaries.mockClear();
		dbSpies.getPhaseEventAlignmentPoints.mockClear();
	});

	it('passes the same formatted pacing facts to the regenerated GM prompt', async () => {
		const prompt = await regenerateGm('phaseEvent');
		const formatted = formatPhasePacingSection(reviewPacing(), 'gameMaster');

		expect(loadLocaleStringsSpy).toHaveBeenCalledWith('en', 'story-1', 'Story');
		expect(prompt).toContain('PHASE EVENT GM');
		expect(prompt).toContain(formatted);
		expect(prompt).toContain(formatPhasePacingGuidance(reviewPacing(), 'gameMaster'));
		expect(prompt).not.toContain('{{phasePacing}}');
		expect(prompt).not.toMatch(/\{\{\w+\}\}/);
	});

	it('does not attach pacing facts in guidance mode', async () => {
		const prompt = await regenerateGm('guidance');
		const formatted = formatPhasePacingSection(reviewPacing(), 'gameMaster');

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
		expect(prompt).toContain(upcomingScenePlotPhaseEventSummaryDescription());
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

	it('injects retired resolved events under ## Resolved Events in the regenerated GM prompt without leaking outcomes', async () => {
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** Secret vault outcome',
			'  - **Ending Alignment:** Secret ending alignment',
		].join('\n');

		const states: ResolvedPhaseEventState[] = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 18, updatedScene: 18 },
			{ title: 'Retired Omen', normalizedTitle: 'retired omen', status: 'resolved', resolvedScene: 20, updatedScene: 20 },
		];

		const prompt = await regenerateGm('phaseEvent', plan, states);

		expect(prompt).toContain('## Resolved Events');
		expect(prompt).toContain('- **Retired Omen** — Resolved (Scene 20)');
		expect(prompt).toContain('- **Status:** Active (since Scene 18)');
		expect(prompt).not.toContain('Secret vault outcome');
		expect(prompt).not.toContain('Secret ending alignment');
	});

	it('scopes phase and boundary lookups before the regenerated message sequence', async () => {
		await regenerateGm('phaseEvent', undefined, undefined, { messageSequence: 14 });

		expect(dbSpies.getActPhase).toHaveBeenCalledWith('line-1', { beforeSequence: 14 });
		expect(dbSpies.getActPhaseBoundaries).toHaveBeenCalledWith('line-1', { beforeSequence: 14 });
	});

	it('queries tip phase context with no options when no message sequence is supplied', async () => {
		await regenerateGm('phaseEvent');

		expect(dbSpies.getActPhase).toHaveBeenCalledWith('line-1');
		expect(dbSpies.getActPhaseBoundaries).toHaveBeenCalledWith('line-1');
		expect(dbSpies.getPhaseEventAlignmentPoints).toHaveBeenCalledWith('line-1', undefined);
	});

	it('loads phaseEvent alignment points up to the message sequence and renders ### Ending Alignment', async () => {
		const entries = [alignmentEntry()];
		dbSpies.getPhaseEventAlignmentPoints.mockResolvedValueOnce(entries);

		const prompt = await regenerateGm('phaseEvent', undefined, undefined, { messageSequence: 14 });

		expect(dbSpies.getPhaseEventAlignmentPoints).toHaveBeenCalledWith('line-1', { upToSequence: 14 });
		const expected = formatEndingAlignmentSection(scoreEndingAlignment(entries), 'rising-action', 'gameMaster');
		expect(expected).toContain(`### ${ls('pipeline.endingAlignment.heading')}`);
		expect(prompt).toContain(expected);
		expect(prompt).not.toContain('{{endingAlignment}}');
	});

	it('renders ending alignment against the advanced phase when advancing with a message sequence', async () => {
		const entries = [alignmentEntry()];
		dbSpies.getPhaseEventAlignmentPoints.mockResolvedValueOnce(entries);

		const prompt = await regenerateGm('phaseEvent', undefined, undefined, {
			messageSequence: 14,
			advancedToPhase: 'climax',
		});

		expect(dbSpies.getPhaseEventAlignmentPoints).toHaveBeenCalledWith('line-1', { upToSequence: 14 });
		const expected = formatEndingAlignmentSection(scoreEndingAlignment(entries), 'climax', 'gameMaster');
		expect(expected).toContain(`### ${ls('pipeline.endingAlignment.heading')}`);
		expect(expected).toContain(ls('pipeline.endingAlignment.labels.currentPhase', { phase: getLocalizedActPhase('climax') }));
		expect(prompt).toContain(expected);
		expect(prompt).not.toContain('{{endingAlignment}}');
	});

	it('guidance mode never queries alignment points and emits no ### Ending Alignment', async () => {
		const heading = `### ${ls('pipeline.endingAlignment.heading')}`;
		const firstPrompt = await regenerateGm('guidance');
		expect(dbSpies.getPhaseEventAlignmentPoints).not.toHaveBeenCalled();
		expect(firstPrompt).not.toContain(heading);
		expect(firstPrompt).not.toContain('{{endingAlignment}}');

		dbSpies.getPhaseEventAlignmentPoints.mockClear();
		const scopedPrompt = await regenerateGm('guidance', undefined, undefined, { messageSequence: 14 });
		expect(dbSpies.getPhaseEventAlignmentPoints).not.toHaveBeenCalled();
		expect(scopedPrompt).not.toContain(heading);
		expect(scopedPrompt).not.toContain('{{endingAlignment}}');
	});

	it('invokes the GM-3 new-phase plan flow when advancing a phase with a parseable plan', async () => {
		const outcome = 'New secret outcome';
		const endingAlignment = 'Toward **Bad** if *Rosa* lies';
		const secondOutcome = 'Second new secret outcome';
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Clocktower Gate',
			'  - **Prerequisite:** The brass key',
			'  - **Trigger:** Ascend the clocktower',
			`  - **Outcome:** ${outcome}`,
			`  - **Ending Alignment:** ${endingAlignment}`,
			'',
			'- **Event:** The Last Bell',
			'  - **Trigger:** Ring the bell',
			`  - **Outcome:** ${secondOutcome}`,
		].join('\n');

		const prompt = await regenerateGm('phaseEvent', undefined, undefined, {
			advancedToPhase: 'climax',
			newPhaseScenePlot: plan,
		});

		const nextPhaseLabel = getLocalizedActPhase('climax');
		const boundaries = [...BOUNDARIES, { phase: 'climax' as const, sceneNumber: 21, isSeeded: false }];
		const expectedPacing = resolvePhasePacing(parseActPlotPhaseBudgets(budgetedActPlot()), 'climax', boundaries, 21);
		expect(expectedPacing).toMatchObject({ phase: 'climax', scenesInPhase: 0 });
		const formattedPacing = formatPhasePacingSection(expectedPacing, 'gameMaster');
		const formattedBoundaries = formatActPhaseBoundariesSection(boundaries).join('\n');

		expect(prompt).toContain(`PHASE EVENT GM\n\n21\n${nextPhaseLabel}\n${formattedPacing}\n${formattedBoundaries}`);
		expect(prompt).toContain(`# ${phaseEventNewPhasePlanHeader(nextPhaseLabel)}`);
		expect(prompt).toContain('The Clocktower Gate');
		expect(prompt).toContain('The Last Bell');
		expect(prompt).not.toContain(outcome);
		expect(prompt).not.toContain(endingAlignment);
		expect(prompt).not.toContain(secondOutcome);
		expect(prompt).not.toContain(`**${phaseEventOutcomeLabel()}:**`);
		expect(prompt).not.toContain(`**${phaseEventEndingAlignmentLabel()}:**`);
		expect(prompt).not.toContain(`# ${phaseEventPhaseTransitionHeader(21)}`);
		expect(prompt).not.toMatch(/\{\{\w+\}\}/);
		expect(prompt).toContain(budgetedActPlot());
	});

	it.each([
		['missing', undefined],
		[
			'unredacted',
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
	])('falls back to the Phase Transition notice when the new-phase plot is %s', async (_label, newPhaseScenePlot) => {
		const prompt = await regenerateGm('phaseEvent', undefined, undefined, {
			advancedToPhase: 'climax',
			...(newPhaseScenePlot !== undefined ? { newPhaseScenePlot } : {}),
		});

		const nextPhaseLabel = getLocalizedActPhase('climax');
		expect(prompt).toContain(gmPhaseTransitionSection(21, 'rising-action', 'climax'));
		expect(prompt).toContain(`# ${phaseEventPhaseTransitionHeader(21)}`);
		expect(prompt).not.toContain(`# ${phaseEventNewPhasePlanHeader(nextPhaseLabel)}`);
		expect(prompt).not.toContain('Leaky Event');
		expect(prompt).not.toContain('Leak-secret-value');
		expect(prompt).toContain(`PHASE EVENT GM\n\n21\n${nextPhaseLabel}`);
	});

	it('omits inventory tool instructions when regeneration binds no tools', async () => {
		settingsState.inventoryAvailable = true;
		try {
			const guidancePrompt = await regenerateGm('guidance');
			expect(lastRegenerationTools).toBeUndefined();
			const phaseEventPrompt = await regenerateGm('phaseEvent');
			expect(lastRegenerationTools).toBeUndefined();

			for (const prompt of [guidancePrompt, phaseEventPrompt]) {
				expect(prompt).not.toContain('{{inventoryToolsInstruction}}');
				expect(prompt).not.toContain('query-inventory');
				expect(prompt).not.toContain('update-inventory');
			}
		} finally {
			settingsState.inventoryAvailable = false;
		}
	});
});
