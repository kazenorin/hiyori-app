import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
	story: { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 } as {
		id: string;
		name: string;
		locale: string;
		createdAt: number;
		updatedAt: number;
	} | null,
	act: {
		id: 'a1',
		storyId: 's1',
		name: 'Act',
		actNumber: 1,
		continuesFromActLineId: null,
		createdAt: 0,
		updatedAt: 0,
	} as {
		id: string;
		storyId: string;
		name: string;
		actNumber: number;
		continuesFromActLineId: string | null;
		createdAt: number;
		updatedAt: number;
	} | null,
	line: { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'phaseEvent' },
	ended: false,
};

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => {}) }));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));
vi.mock('#lib/db/stories.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/stories.ts')>()),
	getStory: vi.fn(async () => state.story),
}));
vi.mock('#lib/db/acts.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/acts.ts')>()),
	getAct: vi.fn(async () => state.act),
	traceActLineChain: vi.fn(async () => []),
}));
vi.mock('#lib/db/act-lines.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/act-lines.ts')>()),
	getActLine: vi.fn(async () => state.line),
	isActLineEnded: vi.fn(async () => state.ended),
	recordActPhaseTransition: vi.fn(async () => {}),
	recordEnding: vi.fn(async () => {}),
}));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	getEmbeddingProviderConfig: () => undefined,
	getCharacterNameSuggestionMode: () => 'ai',
	settings: { phaseAdvancementThreshold: 0, playerDivergenceThreshold: 0 },
}));
vi.mock('#lib/features/memory/index.ts', () => ({ Memory: class {} }));
vi.mock('ai', async (importOriginal) => ({
	...(await importOriginal<typeof import('ai')>()),
	tool: (definition: unknown) => definition,
}));

import { allowUpdatePhaseEventStatusTools, createUpdatePhaseEventStatusTool } from '#lib/ai/tools/update-phase-event-status.ts';
import { createReadPhaseEventTool } from '#lib/ai/tools/read-phase-event.ts';
import { buildAskTools, buildTools, guardToolsForBackgroundPhase, guardToolsForPhase, PHASE_TOOLS } from '#lib/ai/tools/tools.ts';
import { SIDE_EFFECTING_TOOLS } from '#lib/ai/tools/phase-guard.ts';
import { parsePhaseEvents } from '#lib/ai/phase-event-parser.ts';
import {
	createPhaseEventRunTracker,
	PHASE_EVENT_ALIGNMENT_MAX_POINTS,
	PHASE_EVENT_ALIGNMENT_MIN_POINTS,
	type PhaseEventStatus,
} from '#lib/ai/phase-event-status.ts';
import { createNarrativeOverrides, ENDING_TYPES, formatPhaseName, type ActPhase, type EndingType } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, AssistantContext, PipelineContext, ProfileCompressionState } from '#lib/ai/pipeline/types.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { log as logger } from '#lib/logging/logger.ts';
import type { ToolSet } from 'ai';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PLANS: Record<Locale, { plan: string; vault: string; moon: string; moonShrine: string; dup: string; secret: string }> = {
	en: {
		plan: [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** Secret-outcome-en',
			'  - **Ending Alignment:** Secret-ending-en',
			'',
			'- **Event:** Twin Omen',
			'  - **Trigger:** First trigger',
			'  - **Outcome:** Secret-dup-1',
			'',
			'## Chain Events',
			'',
			'- **Event:** Twin Omen',
			'  - **Trigger:** Second trigger',
			'  - **Outcome:** Secret-dup-2',
			'',
			'- **Event:** Crimson Moon',
			'  - **Trigger:** Watch the sky',
			'  - **Outcome:** Secret-moon-1',
			'',
			'- **Event:** Crimson Moon Shrine',
			'  - **Trigger:** Enter the shrine',
			'  - **Outcome:** Secret-moon-2',
		].join('\n'),
		vault: 'The Vault',
		moon: 'Crimson',
		moonShrine: 'Crimson Moon Shrine',
		dup: 'Twin Omen',
		secret: 'Secret-',
	},
	'zh-Hant-HK': {
		plan: [
			'# 階段事件',
			'',
			'## 獨立事件',
			'',
			'- **事件:** 密室',
			'  - **觸發條件:** 打開密室大門',
			'  - **結果:** 機密結果-zh',
			'  - **結局傾向:** 機密結局-zh',
			'',
			'- **事件:** 雙子徵兆',
			'  - **觸發條件:** 第一個觸發',
			'  - **結果:** 機密重複-1',
			'',
			'## 連鎖事件',
			'',
			'- **事件:** 雙子徵兆',
			'  - **觸發條件:** 第二個觸發',
			'  - **結果:** 機密重複-2',
			'',
			'- **事件:** 血月之夜',
			'  - **觸發條件:** 仰望天空',
			'  - **結果:** 機密血月-1',
			'',
			'- **事件:** 血月祭壇',
			'  - **觸發條件:** 進入祭壇',
			'  - **結果:** 機密血月-2',
		].join('\n'),
		vault: '密室',
		moon: '血月',
		moonShrine: '血月祭壇',
		dup: '雙子徵兆',
		secret: '機密',
	},
};

function runUpdateTool(
	toolDef: ReturnType<typeof createUpdatePhaseEventStatusTool>,
	input: {
		eventName: string;
		fromStatus: PhaseEventStatus;
		toStatus: PhaseEventStatus;
		endingAlignment?: { alignment: EndingType; points: number };
	}
) {
	const execute = toolDef.execute as unknown as (
		args: {
			eventName: string;
			fromStatus: PhaseEventStatus;
			toStatus: PhaseEventStatus;
			endingAlignment?: { alignment: EndingType; points: number };
		},
		options: unknown
	) => Promise<{ result: string }>;
	return execute(input, {});
}

function parseToolInput(toolDef: ReturnType<typeof createUpdatePhaseEventStatusTool>, input: unknown) {
	return (
		toolDef.inputSchema as unknown as {
			safeParse: (value: unknown) => { success: boolean };
		}
	).safeParse(input);
}

function makeActLine(overrides: Partial<ActLineContext> = {}): ActLineContext {
	return {
		id: 'l1',
		actId: 'a1',
		name: 'Main',
		isMainLine: true,
		createdAt: 0,
		plotMode: 'phaseEvent',
		currentActPhase: 'rising-action' as ActPhase,
		actPhaseBoundaries: [],
		lastPlotGeneration: null,
		actNumber: 1,
		phasePacing: null,
		currentScene: 4,
		...overrides,
	};
}

function makePipelineContext(overrides: Partial<PipelineContext> = {}): PipelineContext {
	return {
		worldContent: '',
		actPlot: '',
		previousActSummaries: [],
		summarizationPoint: 0,
		characterProfiles: [],
		actSummaryAtSP: '',
		scenesSections: [],
		plotMode: 'phaseEvent',
		...overrides,
	};
}

const assistant: AssistantContext = { messageId: 'assistant-1', messageSequence: 7 };
const compression: ProfileCompressionState = { completedScenes: 3, newActSummary: undefined, attemptCount: 0, successCount: 0 };

describe.each(LOCALES)('update-phase-event-status tool (%s locale)', (locale) => {
	const fx = PLANS[locale];

	beforeEach(async () => {
		await loadLocaleStrings(locale);
		vi.mocked(logger.debug).mockClear();
	});

	it('read-phase-event stays strictly read-only and never mutates status', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const readTool = createReadPhaseEventTool(parsed);
		const readExecute = readTool.execute as unknown as (args: { eventName: string }, opts: unknown) => Promise<string>;

		const readResult = await readExecute({ eventName: fx.vault }, {});
		expect(readResult).toContain(fx.secret);
		expect(tracker.getCurrentStatus(fx.vault.toLowerCase())).toBe('untriggered');
		expect(tracker.getTransitions()).toEqual([]);
	});

	it('transitions untriggered -> active -> resolved, logs scene + normalized title, and blocks mismatches/reversals', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 4, 'rising-action', tracker);

		// Wrong fromStatus while untriggered -> rejected.
		const mismatch = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'active', toStatus: 'resolved' });
		expect(mismatch.result).not.toContain(fx.secret);
		expect(tracker.getTransitions()).toEqual([]);

		// Valid untriggered -> active.
		const activated = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'untriggered', toStatus: 'active' });
		expect(activated.result).toContain(fx.vault);
		expect(tracker.getCurrentStatus(fx.vault.toLowerCase())).toBe('active');
		expect(tracker.getTransitions()).toEqual([
			{
				title: fx.vault,
				normalizedTitle: fx.vault.toLowerCase(),
				fromStatus: 'untriggered',
				toStatus: 'active',
				sceneNumber: 4,
				actPhase: 'rising-action',
				endingAlignment: undefined,
			},
		]);

		const debugLines = vi.mocked(logger.debug).mock.calls.map((args) => args.join(' '));
		expect(
			debugLines.some(
				(line) =>
					line.includes('update-phase-event-status') &&
					line.includes('scene=4') &&
					line.includes(`event="${fx.vault.toLowerCase()}"`) &&
					line.includes('untriggered -> active')
			)
		).toBe(true);

		// Reversal active -> untriggered -> rejected.
		const reversal = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'active', toStatus: 'untriggered' });
		expect(reversal.result).toContain(fx.vault);
		expect(tracker.getCurrentStatus(fx.vault.toLowerCase())).toBe('active');

		// Same status -> rejected.
		const same = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'active', toStatus: 'active' });
		expect(same.result).toContain(fx.vault);
		expect(tracker.getTransitions()).toHaveLength(1);

		// Valid active -> resolved.
		const resolved = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'active', toStatus: 'resolved' });
		expect(resolved.result).toContain(fx.vault);
		expect(tracker.getCurrentStatus(fx.vault.toLowerCase())).toBe('resolved');

		// Terminal resolved -> active rejected.
		const afterResolved = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'resolved', toStatus: 'active' });
		expect(afterResolved.result).toContain(fx.vault);
		expect(tracker.getTransitions()).toHaveLength(2);
	});

	it('allows single-scene direct transition untriggered -> resolved', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 6, 'climax', tracker);

		const res = await runUpdateTool(toolDef, { eventName: fx.moonShrine, fromStatus: 'untriggered', toStatus: 'resolved' });
		expect(res.result).toContain(fx.moonShrine);
		expect(tracker.getCurrentStatus(fx.moonShrine.toLowerCase())).toBe('resolved');
		expect(tracker.getTransitions()).toEqual([
			{
				title: fx.moonShrine,
				normalizedTitle: fx.moonShrine.toLowerCase(),
				fromStatus: 'untriggered',
				toStatus: 'resolved',
				sceneNumber: 6,
				actPhase: 'climax',
				endingAlignment: undefined,
			},
		]);
	});

	it('handles not-found, ambiguous, duplicate, and empty plan without leaking hidden fields', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 4, null, tracker);

		const notFound = await runUpdateTool(toolDef, { eventName: 'No Such Event', fromStatus: 'untriggered', toStatus: 'active' });
		const ambiguous = await runUpdateTool(toolDef, { eventName: fx.moon, fromStatus: 'untriggered', toStatus: 'active' });
		const duplicate = await runUpdateTool(toolDef, { eventName: fx.dup, fromStatus: 'untriggered', toStatus: 'active' });

		for (const res of [notFound, ambiguous, duplicate]) {
			expect(res.result).not.toContain(fx.secret);
		}
		expect(tracker.getTransitions()).toEqual([]);

		const emptyTool = createUpdatePhaseEventStatusTool(
			{ events: [], summaryMarkdown: '', redactedFieldCount: 0, reconciledStates: new Map() },
			4,
			null,
			tracker
		);
		const noPlan = await runUpdateTool(emptyTool, { eventName: fx.vault, fromStatus: 'untriggered', toStatus: 'active' });
		expect(noPlan.result).toBe(ls('tools.updatePhaseEventStatus.messages.noPlan'));
	});

	it('keeps endingAlignment optional and records alignment with the active phase on valid transitions', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 4, 'rising-action', tracker);

		const plain = await runUpdateTool(toolDef, { eventName: fx.vault, fromStatus: 'untriggered', toStatus: 'active' });
		expect(plain.result).toBe(
			ls('tools.updatePhaseEventStatus.messages.success', {
				eventName: fx.vault,
				from: `\`untriggered\` (${ls('pipeline.phaseEvents.statuses.untriggered')})`,
				to: `\`active\` (${ls('pipeline.phaseEvents.statuses.active')})`,
			})
		);
		expect(tracker.getTransitions()).toHaveLength(1);
		expect(tracker.getTransitions()[0].endingAlignment).toBeUndefined();
		expect(tracker.getTransitions()[0].actPhase).toBe('rising-action');

		const aligned = await runUpdateTool(toolDef, {
			eventName: fx.vault,
			fromStatus: 'active',
			toStatus: 'resolved',
			endingAlignment: { alignment: 'bittersweet', points: 4 },
		});
		expect(aligned.result).toBe(
			ls('tools.updatePhaseEventStatus.messages.successWithAlignment', {
				eventName: fx.vault,
				fromStatus: `\`active\` (${ls('pipeline.phaseEvents.statuses.active')})`,
				toStatus: `\`resolved\` (${ls('pipeline.phaseEvents.statuses.resolved')})`,
				alignment: 'bittersweet',
				points: '4',
			})
		);
		const alignmentLogLines = vi.mocked(logger.debug).mock.calls.map((args) => args.join(' '));
		expect(
			alignmentLogLines.some(
				(line) =>
					line.includes('update-phase-event-status') &&
					line.includes(`event="${fx.vault.toLowerCase()}"`) &&
					line.includes('active -> resolved') &&
					line.includes('alignment=bittersweet points=4')
			)
		).toBe(true);
		expect(tracker.getTransitions()).toHaveLength(2);
		expect(tracker.getTransitions()[1]).toMatchObject({
			title: fx.vault,
			fromStatus: 'active',
			toStatus: 'resolved',
			sceneNumber: 4,
			actPhase: 'rising-action',
			endingAlignment: { alignment: 'bittersweet', points: 4 },
		});
	});

	it('rejects invalid transitions before recording any alignment points', async () => {
		const parsed = parsePhaseEvents(fx.plan);
		const tracker = createPhaseEventRunTracker();
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 4, 'rising-action', tracker);

		const rejected = await runUpdateTool(toolDef, {
			eventName: fx.vault,
			fromStatus: 'active',
			toStatus: 'resolved',
			endingAlignment: { alignment: 'good', points: 5 },
		});
		expect(rejected.result).toContain(fx.vault);
		expect(tracker.getTransitions()).toEqual([]);

		const sameStatus = await runUpdateTool(toolDef, {
			eventName: fx.vault,
			fromStatus: 'untriggered',
			toStatus: 'untriggered',
			endingAlignment: { alignment: 'bad', points: 2 },
		});
		expect(sameStatus.result).toContain(fx.vault);
		expect(tracker.getTransitions()).toEqual([]);
	});
});

describe('update-phase-event-status endingAlignment schema', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
	});

	it('accepts every EndingType with integer points in the 1..5 bounds', () => {
		const parsed = parsePhaseEvents(PLANS.en.plan);
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 1, 'introduction', createPhaseEventRunTracker());
		for (const alignment of ENDING_TYPES) {
			for (const points of [PHASE_EVENT_ALIGNMENT_MIN_POINTS, 3, PHASE_EVENT_ALIGNMENT_MAX_POINTS]) {
				const parsedInput = parseToolInput(toolDef, {
					eventName: PLANS.en.vault,
					fromStatus: 'untriggered',
					toStatus: 'active',
					endingAlignment: { alignment, points },
				});
				expect(parsedInput.success, `${alignment}:${points}`).toBe(true);
			}
		}
	});

	it('rejects out-of-range, fractional, unknown alignment, and partial endingAlignment inputs', () => {
		const parsed = parsePhaseEvents(PLANS.en.plan);
		const toolDef = createUpdatePhaseEventStatusTool(parsed, 1, 'introduction', createPhaseEventRunTracker());
		const base = { eventName: PLANS.en.vault, fromStatus: 'untriggered', toStatus: 'active' };
		const invalidInputs = [
			{ ...base, endingAlignment: { alignment: 'good', points: 0 } },
			{ ...base, endingAlignment: { alignment: 'good', points: 6 } },
			{ ...base, endingAlignment: { alignment: 'good', points: 2.5 } },
			{ ...base, endingAlignment: { alignment: 'neutral', points: 3 } },
			{ ...base, endingAlignment: { alignment: 'good' } },
			{ ...base, endingAlignment: { points: 3 } },
		];
		for (const input of invalidInputs) {
			expect(parseToolInput(toolDef, input).success, JSON.stringify(input)).toBe(false);
		}

		expect(parseToolInput(toolDef, base).success).toBe(true);
	});
});

describe('update-phase-event-status wiring & phase guards', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
	});

	it('registers in buildTools for phaseEvent plans with >=1 event (including unredacted) and reconciles tracker states', async () => {
		const unredactedPlan = '# Phase Events\n\n## Standalone Events\n\n- **Event:** Plain.\n  - **Trigger:** Open';

		expect(allowUpdatePhaseEventStatusTools('phaseEvent', parsePhaseEvents(unredactedPlan))).toBe(true);
		expect(allowUpdatePhaseEventStatusTools('guidance', parsePhaseEvents(unredactedPlan))).toBe(false);

		const tracker = createPhaseEventRunTracker([
			{ title: 'Plain', normalizedTitle: 'plain', status: 'active', activatedScene: 2, updatedScene: 2 },
			{ title: 'Retired', normalizedTitle: 'retired', status: 'resolved', resolvedScene: 1, updatedScene: 1 },
		]);
		const withUnredacted = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: unredactedPlan }),
			createNarrativeOverrides(),
			compression,
			tracker
		);
		expect(Object.keys(withUnredacted ?? {})).toContain('update-phase-event-status');
		expect(Object.keys(withUnredacted ?? {})).not.toContain('read-phase-event');
		expect(tracker.getCurrentStatus('plain.')).toBe('active');
		expect(tracker.getCurrentStatus('retired')).toBe('untriggered');

		const invalidPlanTools = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: 'not a plan' }),
			createNarrativeOverrides(),
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(invalidPlanTools ?? {})).not.toContain('update-phase-event-status');

		const noPlanTools = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: undefined }),
			createNarrativeOverrides(),
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(noPlanTools ?? {})).not.toContain('update-phase-event-status');

		const guidanceTools = await buildTools(
			's1',
			makeActLine({ plotMode: 'guidance' }),
			assistant,
			makePipelineContext({ plotMode: 'guidance', upcomingScenePlot: unredactedPlan }),
			createNarrativeOverrides(),
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(guidanceTools ?? {})).not.toContain('update-phase-event-status');

		const askTools = await buildAskTools('s1', { id: 'l1', actId: 'a1' });
		expect(Object.keys(askTools ?? {})).not.toContain('update-phase-event-status');
	});

	it('classifies update-phase-event-status as side-effecting, Writer/Reconciliation-only, schema-identical, and result-shaped on no-op', async () => {
		expect(SIDE_EFFECTING_TOOLS.has('update-phase-event-status')).toBe(true);
		expect(PHASE_TOOLS.WRITER).toContain('update-phase-event-status');
		expect(PHASE_TOOLS.RECONCILIATION).toEqual(PHASE_TOOLS.WRITER);
		expect(PHASE_TOOLS.RECONCILIATION).toContain('update-phase-event-status');
		for (const phase of [
			'REVIEWER',
			'EDITOR',
			'GAME_MASTER',
			'PLOT_PLANNER',
			'SUMMARIZER',
			'TEMPLATE_FITTER',
			'CHARACTER_PROFILE_COMPRESSOR',
		] as const) {
			expect(PHASE_TOOLS[phase]).not.toContain('update-phase-event-status');
		}

		const builtTracker = createPhaseEventRunTracker();
		const tools = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: PLANS.en.plan }),
			createNarrativeOverrides(),
			compression,
			builtTracker
		);
		const original = tools!['update-phase-event-status'];

		const writerTools = guardToolsForPhase(tools, 'WRITER')!;
		expect(writerTools['update-phase-event-status'].execute).toBe(original.execute);

		const reconciliationTools = guardToolsForPhase(tools, 'RECONCILIATION')!;
		expect(reconciliationTools['update-phase-event-status'].execute).toBe(original.execute);
		for (const writerTool of ['read-phase-event', 'read-scene', 'suggest-character-name'] as const) {
			expect(tools?.[writerTool], writerTool).toBeDefined();
			expect(reconciliationTools[writerTool].execute, writerTool).toBe(tools?.[writerTool].execute);
		}

		const blockedInventory = { description: 'inv', inputSchema: {}, execute: async () => 'inv' };
		const toolsWithBlocked = { ...tools, 'update-inventory': blockedInventory } as unknown as ToolSet;
		const reconBlocked = guardToolsForPhase(toolsWithBlocked, 'RECONCILIATION')!;
		const reconNotAllowed = (tool: string) => ls('tools.guarded.notAllowed', { tool, phase: formatPhaseName('RECONCILIATION') });
		expect(reconBlocked['update-character-profile'].description).toBe(tools!['update-character-profile'].description);
		expect(reconBlocked['update-character-profile'].inputSchema).toBe(tools!['update-character-profile'].inputSchema);
		expect(await reconBlocked['update-character-profile'].execute!({}, {} as never)).toBe(reconNotAllowed('update-character-profile'));
		expect(reconBlocked['update-inventory'].description).toBe(blockedInventory.description);
		expect(reconBlocked['update-inventory'].inputSchema).toBe(blockedInventory.inputSchema);
		expect(await reconBlocked['update-inventory'].execute!({}, {} as never)).toBe(reconNotAllowed('update-inventory'));

		for (const phase of ['GAME_MASTER', 'REVIEWER', 'EDITOR', 'PLOT_PLANNER'] as const) {
			const guarded = guardToolsForPhase(tools, phase)!;
			expect(guarded['update-phase-event-status'].description).toBe(original.description);
			expect(guarded['update-phase-event-status'].inputSchema).toBe(original.inputSchema);
			const res = await runUpdateTool(guarded['update-phase-event-status'] as ReturnType<typeof createUpdatePhaseEventStatusTool>, {
				eventName: 'The Vault',
				fromStatus: 'untriggered',
				toStatus: 'active',
			});
			expect(res).toEqual({
				result: ls('tools.guarded.notAllowed', { tool: 'update-phase-event-status', phase: formatPhaseName(phase) }),
			});
		}

		const bgGuarded = guardToolsForBackgroundPhase(tools, 'SUMMARIZER')!;
		const bgRes = await runUpdateTool(bgGuarded['update-phase-event-status'] as ReturnType<typeof createUpdatePhaseEventStatusTool>, {
			eventName: 'The Vault',
			fromStatus: 'untriggered',
			toStatus: 'active',
		});
		expect(bgRes).toEqual({
			result: ls('tools.guarded.notAllowed', { tool: 'update-phase-event-status', phase: formatPhaseName('SUMMARIZER') }),
		});
		expect(builtTracker?.getTransitions()).toEqual([]);
	});
});
