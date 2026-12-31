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
	line: { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'guidance' } as {
		id: string;
		actId: string;
		name: string;
		isMainLine: boolean;
		createdAt: number;
		plotMode: string;
	},
	ended: false,
};

vi.mock('@tauri-apps/api/core', () => ({
	invoke: vi.fn(async () => {}),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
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

import { allowReadPhaseEventTools, buildReadPhaseEventTools, createReadPhaseEventTool } from '#lib/ai/tools/read-phase-event.ts';
import { buildAskTools, buildTools, guardToolsForPhase, PHASE_TOOLS } from '#lib/ai/tools/tools.ts';
import { parsePhaseEvents } from '#lib/ai/phase-event-parser.ts';
import { createPhaseEventRunTracker } from '#lib/ai/phase-event-status.ts';
import { createNarrativeOverrides, formatPhaseName, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, AssistantContext, PipelineContext, ProfileCompressionState } from '#lib/ai/pipeline/types.ts';
import { ls, loadLocaleStrings } from '#lib/localization/index.ts';
import { log as logger } from '#lib/logging/logger.ts';
import { upcomingScenePlotHeader } from '#lib/definitions/common-headers.ts';
import type { ToolSet } from 'ai';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

interface LocaleFixture {
	plan: string;
	titles: string[];
	both: { query: string; title: string; outcome: string; endingAlignment: string; trigger: string };
	outcomeOnly: { query: string; title: string; outcome: string };
	endingOnly: { query: string; title: string; endingAlignment: string };
	noHidden: { query: string; title: string };
	duplicate: {
		query: string;
		first: { trigger: string; outcome: string; endingAlignment: string };
		second: { trigger: string; outcome: string; endingAlignment: string };
	};
	ambiguous: { query: string; candidates: string[] };
	notFoundQuery: string;
	labels: { outcome: string; endingAlignment: string; trigger: string; section: string };
	sections: { standalone: string; chain: string };
	messages: {
		noPlan: string;
		noHiddenFields: string;
		notFound: string;
		ambiguous: string;
		duplicateHeader: string;
	};
	hiddenSentinels: string[];
}

const FIXTURES: Record<Locale, LocaleFixture> = {
	en: {
		plan: [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals **the sealed letter** with *care*',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
			'',
			'- **Event:** Fading Signal',
			'  - **Trigger:** Ring the bell',
			'  - **Outcome:** Only an outcome **sentinel-outcome**',
			'',
			'- **Event:** Silent Bell',
			'  - **Trigger:** Touch the bell',
			'  - **Ending Alignment:** Only an alignment *sentinel-ending*',
			'',
			'- **Event:** The Open Gate',
			'  - **Trigger:** Walk through the gate',
			'',
			'- **Event:** Twin Omen',
			'  - **Trigger:** First trigger',
			'  - **Outcome:** First hidden **dup-outcome-1**',
			'  - **Ending Alignment:** First alignment *dup-ending-1*',
			'',
			'## Chain Events',
			'',
			'- **Event:** Twin Omen',
			'  - **Prerequisite:** The Vault completed',
			'  - **Trigger:** Second trigger',
			'  - **Outcome:** Second hidden **dup-outcome-2**',
			'  - **Ending Alignment:** Second alignment *dup-ending-2*',
			'',
			'- **Event:** Crimson Moon',
			'  - **Trigger:** Watch the sky',
			'  - **Outcome:** Crimson hidden **ambig-outcome-1**',
			'',
			'- **Event:** Crimson Moon Shrine',
			'  - **Trigger:** Enter the shrine',
			'  - **Outcome:** Shrine hidden **ambig-outcome-2**',
		].join('\n'),
		titles: ['The Vault', 'Fading Signal', 'Silent Bell', 'The Open Gate', 'Twin Omen', 'Twin Omen', 'Crimson Moon', 'Crimson Moon Shrine'],
		both: {
			query: 'The Vault',
			title: 'The Vault',
			trigger: 'Open the vault door',
			outcome: 'The vault reveals **the sealed letter** with *care*',
			endingAlignment: 'Toward **Bad** if *Rosa* lies',
		},
		outcomeOnly: { query: 'Fading Signal', title: 'Fading Signal', outcome: 'Only an outcome **sentinel-outcome**' },
		endingOnly: { query: 'Silent Bell', title: 'Silent Bell', endingAlignment: 'Only an alignment *sentinel-ending*' },
		noHidden: { query: 'The Open Gate', title: 'The Open Gate' },
		duplicate: {
			query: 'Twin Omen',
			first: { trigger: 'First trigger', outcome: 'First hidden **dup-outcome-1**', endingAlignment: 'First alignment *dup-ending-1*' },
			second: { trigger: 'Second trigger', outcome: 'Second hidden **dup-outcome-2**', endingAlignment: 'Second alignment *dup-ending-2*' },
		},
		ambiguous: { query: 'Crimson', candidates: ['Crimson Moon', 'Crimson Moon Shrine'] },
		notFoundQuery: 'Missing Event',
		labels: { outcome: 'Outcome', endingAlignment: 'Ending Alignment', trigger: 'Trigger', section: 'Section' },
		sections: { standalone: 'Standalone Events', chain: 'Chain Events' },
		messages: {
			noPlan: 'No active Phase Events plan with hidden details is available for this turn.',
			noHiddenFields: 'Phase Event "{{eventName}}" has no withheld planning details.',
			notFound: 'No Phase Event matching "{{eventName}}" was found. Available events: {{availableEvents}}',
			ambiguous: 'Multiple Phase Events match "{{eventName}}": {{candidates}}. Call again with the exact event title.',
			duplicateHeader: 'Multiple Phase Events share the title "{{eventName}}":',
		},
		hiddenSentinels: [
			'sentinel-outcome',
			'sentinel-ending',
			'dup-outcome-1',
			'dup-ending-1',
			'dup-outcome-2',
			'dup-ending-2',
			'ambig-outcome-1',
			'ambig-outcome-2',
		],
	},
	'zh-Hant-HK': {
		plan: [
			'# 階段事件',
			'',
			'## 獨立事件',
			'',
			'- **事件:** 密室',
			'  - **觸發條件:** 打開密室大門',
			'  - **結果:** 密室揭示 **密封信件** 與 *線索*',
			'  - **結局傾向:** 若 *羅莎* 說謊則走向 **壞結局**',
			'',
			'- **事件:** 消逝訊號',
			'  - **觸發條件:** 敲響鐘聲',
			'  - **結果:** 只有結果 **sentinel-outcome-zh**',
			'',
			'- **事件:** 靜默之鐘',
			'  - **觸發條件:** 觸碰鐘',
			'  - **結局傾向:** 只有結局 *sentinel-ending-zh*',
			'',
			'- **事件:** 敞開之門',
			'  - **觸發條件:** 走過大門',
			'',
			'- **事件:** 雙子徵兆',
			'  - **觸發條件:** 第一個觸發',
			'  - **結果:** 第一個隱藏 **dup-outcome-zh-1**',
			'  - **結局傾向:** 第一個結局 *dup-ending-zh-1*',
			'',
			'## 連鎖事件',
			'',
			'- **事件:** 雙子徵兆',
			'  - **前置條件:** 密室已完成',
			'  - **觸發條件:** 第二個觸發',
			'  - **結果:** 第二個隱藏 **dup-outcome-zh-2**',
			'  - **結局傾向:** 第二個結局 *dup-ending-zh-2*',
			'',
			'- **事件:** 血月之夜',
			'  - **觸發條件:** 仰望天空',
			'  - **結果:** 血月之夜隱藏 **ambig-outcome-zh-1**',
			'',
			'- **事件:** 血月祭壇',
			'  - **觸發條件:** 進入祭壇',
			'  - **結果:** 血月祭壇隱藏 **ambig-outcome-zh-2**',
		].join('\n'),
		titles: ['密室', '消逝訊號', '靜默之鐘', '敞開之門', '雙子徵兆', '雙子徵兆', '血月之夜', '血月祭壇'],
		both: {
			query: '密室',
			title: '密室',
			trigger: '打開密室大門',
			outcome: '密室揭示 **密封信件** 與 *線索*',
			endingAlignment: '若 *羅莎* 說謊則走向 **壞結局**',
		},
		outcomeOnly: { query: '消逝訊號', title: '消逝訊號', outcome: '只有結果 **sentinel-outcome-zh**' },
		endingOnly: { query: '靜默之鐘', title: '靜默之鐘', endingAlignment: '只有結局 *sentinel-ending-zh*' },
		noHidden: { query: '敞開之門', title: '敞開之門' },
		duplicate: {
			query: '雙子徵兆',
			first: { trigger: '第一個觸發', outcome: '第一個隱藏 **dup-outcome-zh-1**', endingAlignment: '第一個結局 *dup-ending-zh-1*' },
			second: { trigger: '第二個觸發', outcome: '第二個隱藏 **dup-outcome-zh-2**', endingAlignment: '第二個結局 *dup-ending-zh-2*' },
		},
		ambiguous: { query: '血月', candidates: ['血月之夜', '血月祭壇'] },
		notFoundQuery: '不存在的事件',
		labels: { outcome: '結果', endingAlignment: '結局傾向', trigger: '觸發條件', section: '分類' },
		sections: { standalone: '獨立事件', chain: '連鎖事件' },
		messages: {
			noPlan: '本回合沒有包含隱藏細節的進行中階段事件計劃。',
			noHiddenFields: '階段事件「{{eventName}}」沒有暫不顯示的規劃細節。',
			notFound: '找不到符合「{{eventName}}」的階段事件。可用的事件: {{availableEvents}}',
			ambiguous: '有多個階段事件符合「{{eventName}}」: {{candidates}}。請以確切的事件標題再次呼叫。',
			duplicateHeader: '有多個階段事件共用標題「{{eventName}}」:',
		},
		hiddenSentinels: [
			'sentinel-outcome-zh',
			'sentinel-ending-zh',
			'dup-outcome-zh-1',
			'dup-ending-zh-1',
			'dup-outcome-zh-2',
			'dup-ending-zh-2',
			'ambig-outcome-zh-1',
			'ambig-outcome-zh-2',
		],
	},
};

function fillMessage(template: string, params: Record<string, string>): string {
	return template.replace(/\{\{(\w+)}}/g, (_match, key: string) => params[key] ?? '');
}

function executeReadPhaseEvent(toolDef: ReturnType<typeof createReadPhaseEventTool>, eventName: string) {
	const execute = toolDef.execute as unknown as (input: { eventName: string }, options: unknown) => Promise<string>;
	return execute({ eventName }, {});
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
		currentScene: 1,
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

const assistant: AssistantContext = { messageId: 'assistant-1', messageSequence: 1 };
const compression: ProfileCompressionState = {
	completedScenes: 0,
	newActSummary: undefined,
	attemptCount: 0,
	successCount: 0,
};

describe.each(LOCALES)('read-phase-event tool (%s locale)', (locale) => {
	const fixture = FIXTURES[locale];

	beforeEach(async () => {
		await loadLocaleStrings(locale);
	});

	it('allows the tool only in phaseEvent mode with redacted hidden fields', () => {
		const redacted = parsePhaseEvents(fixture.plan);
		expect(redacted.redactedFieldCount).toBeGreaterThan(0);
		expect(allowReadPhaseEventTools('phaseEvent', redacted)).toBe(true);
		expect(allowReadPhaseEventTools('guidance', redacted)).toBe(false);
		expect(allowReadPhaseEventTools('phaseEvent', undefined)).toBe(false);
		expect(allowReadPhaseEventTools('phaseEvent', parsePhaseEvents('# Phase Events\n\n## Standalone Events\n\n- **Event:** Plain'))).toBe(
			false
		);
		expect(allowReadPhaseEventTools('phaseEvent', parsePhaseEvents(''))).toBe(false);
	});

	it('builds the tool only for phaseEvent plans with redacted fields, stripping legacy estimate footers', () => {
		expect(Object.keys(buildReadPhaseEventTools('phaseEvent', fixture.plan))).toEqual(['read-phase-event']);
		expect(Object.keys(buildReadPhaseEventTools('phaseEvent', `${fixture.plan}\n\n## Estimated Scenes\n\n2`))).toEqual([
			'read-phase-event',
		]);
		expect(buildReadPhaseEventTools('phaseEvent', '## Estimated Scenes\n\n2')).toEqual({});
		expect(buildReadPhaseEventTools('phaseEvent', '# Phase Events\n\n## Standalone Events\n\n- **Event:** Plain')).toEqual({});
		expect(buildReadPhaseEventTools('phaseEvent', 'not a valid plan')).toEqual({});
		expect(buildReadPhaseEventTools('phaseEvent', '')).toEqual({});
		expect(buildReadPhaseEventTools('phaseEvent', '   ')).toEqual({});
		expect(buildReadPhaseEventTools('phaseEvent', undefined)).toEqual({});
		expect(buildReadPhaseEventTools('guidance', fixture.plan)).toEqual({});
		expect(buildReadPhaseEventTools(undefined, fixture.plan)).toEqual({});
	});

	it('returns both hidden fields with inline formatting and localized labels', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));
		const result = await executeReadPhaseEvent(toolDef, fixture.both.query);

		expect(result).toBe(
			[
				`### ${fixture.both.title}`,
				`- **${fixture.labels.outcome}:** ${fixture.both.outcome}`,
				`- **${fixture.labels.endingAlignment}:** ${fixture.both.endingAlignment}`,
			].join('\n')
		);
		expect(result).toContain('**');
		expect(result).toContain('*');
	});

	it('omits absent fields without empty bullets', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));

		const outcomeOnly = await executeReadPhaseEvent(toolDef, fixture.outcomeOnly.query);
		expect(outcomeOnly).toBe(
			[`### ${fixture.outcomeOnly.title}`, `- **${fixture.labels.outcome}:** ${fixture.outcomeOnly.outcome}`].join('\n')
		);
		expect(outcomeOnly).not.toContain(fixture.labels.endingAlignment);

		const endingOnly = await executeReadPhaseEvent(toolDef, fixture.endingOnly.query);
		expect(endingOnly).toBe(
			[`### ${fixture.endingOnly.title}`, `- **${fixture.labels.endingAlignment}:** ${fixture.endingOnly.endingAlignment}`].join('\n')
		);
		expect(endingOnly).not.toContain(`- **${fixture.labels.outcome}:**`);
	});

	it('returns the localized noHiddenFields message when the event has no hidden fields', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));
		const result = await executeReadPhaseEvent(toolDef, fixture.noHidden.query);
		expect(result).toBe(fillMessage(fixture.messages.noHiddenFields, { eventName: fixture.noHidden.title }));
	});

	it('lists exact duplicate titles with section, trigger, and hidden fields for each event', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));
		const result = await executeReadPhaseEvent(toolDef, fixture.duplicate.query);

		const expected = [
			fillMessage(fixture.messages.duplicateHeader, { eventName: fixture.duplicate.query }),
			'',
			`### ${fixture.duplicate.query}`,
			`- **${fixture.labels.section}:** ${fixture.sections.standalone}`,
			`- **${fixture.labels.trigger}:** ${fixture.duplicate.first.trigger}`,
			`- **${fixture.labels.outcome}:** ${fixture.duplicate.first.outcome}`,
			`- **${fixture.labels.endingAlignment}:** ${fixture.duplicate.first.endingAlignment}`,
			'',
			`### ${fixture.duplicate.query}`,
			`- **${fixture.labels.section}:** ${fixture.sections.chain}`,
			`- **${fixture.labels.trigger}:** ${fixture.duplicate.second.trigger}`,
			`- **${fixture.labels.outcome}:** ${fixture.duplicate.second.outcome}`,
			`- **${fixture.labels.endingAlignment}:** ${fixture.duplicate.second.endingAlignment}`,
		].join('\n');
		expect(result).toBe(expected);
	});

	it('lists candidate titles only for ambiguous queries and leaks no hidden fields', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));
		const result = await executeReadPhaseEvent(toolDef, fixture.ambiguous.query);

		expect(result).toBe(
			fillMessage(fixture.messages.ambiguous, {
				eventName: fixture.ambiguous.query,
				candidates: fixture.ambiguous.candidates.join(', '),
			})
		);
		for (const sentinel of fixture.hiddenSentinels) {
			expect(result).not.toContain(sentinel);
		}
	});

	it('lists available titles for unmatched and whitespace-only queries and leaks no hidden fields', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));
		const availableEvents = fixture.titles.join(', ');

		const notFound = await executeReadPhaseEvent(toolDef, fixture.notFoundQuery);
		expect(notFound).toBe(fillMessage(fixture.messages.notFound, { eventName: fixture.notFoundQuery, availableEvents }));

		const whitespace = await executeReadPhaseEvent(toolDef, '   ');
		expect(whitespace).toBe(fillMessage(fixture.messages.notFound, { eventName: '   ', availableEvents }));

		for (const result of [notFound, whitespace]) {
			for (const sentinel of fixture.hiddenSentinels) {
				expect(result).not.toContain(sentinel);
			}
			for (const title of fixture.titles) {
				expect(result).toContain(title);
			}
		}
	});

	it('returns the localized noPlan message for an empty parsed plan', async () => {
		const toolDef = createReadPhaseEventTool({ events: [], summaryMarkdown: '', redactedFieldCount: 0, reconciledStates: new Map() });
		expect(await executeReadPhaseEvent(toolDef, 'The Vault')).toBe(fixture.messages.noPlan);
	});

	it('allows repeated calls within the same turn', async () => {
		const toolDef = createReadPhaseEventTool(parsePhaseEvents(fixture.plan));

		const first = await executeReadPhaseEvent(toolDef, fixture.both.query);
		const second = await executeReadPhaseEvent(toolDef, fixture.outcomeOnly.query);
		const third = await executeReadPhaseEvent(toolDef, fixture.ambiguous.query);
		const fourth = await executeReadPhaseEvent(toolDef, fixture.outcomeOnly.query);

		expect(first).toContain(fixture.both.outcome);
		expect(second).toContain(fixture.outcomeOnly.outcome);
		expect(third).toBe(
			fillMessage(fixture.messages.ambiguous, {
				eventName: fixture.ambiguous.query,
				candidates: fixture.ambiguous.candidates.join(', '),
			})
		);
		expect(fourth).toContain(fixture.outcomeOnly.outcome);
	});
});

describe('read-phase-event tool wiring', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		state.story = { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 };
		state.act = {
			id: 'a1',
			storyId: 's1',
			name: 'Act',
			actNumber: 1,
			continuesFromActLineId: null,
			createdAt: 0,
			updatedAt: 0,
		};
		state.line = { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'phaseEvent' };
		state.ended = false;
	});

	it('adds read-phase-event to buildTools only for phaseEvent with a redacted plan', async () => {
		const plan = FIXTURES.en.plan;
		const overrides = createNarrativeOverrides();

		const withRedactedPlan = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: plan }),
			overrides,
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(withRedactedPlan ?? {})).toContain('read-phase-event');
		expect(withRedactedPlan?.['read-phase-event'].description).toBe(
			ls('tools.readPhaseEvent.description', { upcomingScenePlotHeader: upcomingScenePlotHeader() })
		);

		const withEstimateFooter = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: `${plan}\n\n## Estimated Scenes\n\n2` }),
			overrides,
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(withEstimateFooter ?? {})).toContain('read-phase-event');

		const unredacted = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({
				upcomingScenePlot: '# Phase Events\n\n## Standalone Events\n\n- **Event:** Plain\n  - **Trigger:** Open',
			}),
			overrides,
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(unredacted ?? {})).not.toContain('read-phase-event');

		const missingPlan = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: undefined }),
			overrides,
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(missingPlan ?? {})).not.toContain('read-phase-event');

		const guidance = await buildTools(
			's1',
			makeActLine({ plotMode: 'guidance' }),
			assistant,
			makePipelineContext({ plotMode: 'guidance', upcomingScenePlot: plan }),
			overrides,
			compression,
			createPhaseEventRunTracker()
		);
		expect(Object.keys(guidance ?? {})).not.toContain('read-phase-event');
	});

	it('gates read-phase-event as Writer/Reconciliation-only with plain-string no-ops elsewhere', async () => {
		expect(PHASE_TOOLS.WRITER).toContain('read-phase-event');
		expect(PHASE_TOOLS.RECONCILIATION).toEqual(PHASE_TOOLS.WRITER);
		expect(PHASE_TOOLS.RECONCILIATION).toContain('read-phase-event');
		for (const phase of [
			'REVIEWER',
			'EDITOR',
			'GAME_MASTER',
			'PLOT_PLANNER',
			'SUMMARIZER',
			'TEMPLATE_FITTER',
			'CHARACTER_PROFILE_COMPRESSOR',
		] as const) {
			expect(PHASE_TOOLS[phase]).not.toContain('read-phase-event');
		}

		const tools = await buildTools(
			's1',
			makeActLine(),
			assistant,
			makePipelineContext({ upcomingScenePlot: FIXTURES.en.plan }),
			createNarrativeOverrides(),
			compression,
			createPhaseEventRunTracker()
		);
		const original = tools?.['read-phase-event'];
		expect(original).toBeDefined();

		vi.mocked(logger.debug).mockClear();
		const writerGuarded = guardToolsForPhase(tools, 'WRITER')!;
		expect(writerGuarded['read-phase-event'].execute).toBe(original!.execute);
		expect(
			await executeReadPhaseEvent(writerGuarded['read-phase-event'] as ReturnType<typeof createReadPhaseEventTool>, 'The Vault')
		).toContain('The vault reveals **the sealed letter** with *care*');
		const foundLogCalls = vi.mocked(logger.debug).mock.calls.map((args) => args.join(' '));
		expect(
			foundLogCalls.some((line) => line.includes('read-phase-event') && line.includes('The Vault') && line.includes('status=found'))
		).toBe(true);
		expect(foundLogCalls.some((line) => line.includes('sealed letter') || line.includes('Bittersweet'))).toBe(false);

		const reconciliationGuarded = guardToolsForPhase(tools, 'RECONCILIATION')!;
		expect(reconciliationGuarded['read-phase-event'].execute).toBe(original!.execute);
		expect(
			await executeReadPhaseEvent(reconciliationGuarded['read-phase-event'] as ReturnType<typeof createReadPhaseEventTool>, 'The Vault')
		).toContain('The vault reveals **the sealed letter** with *care*');
		for (const writerTool of ['update-phase-event-status', 'read-scene', 'suggest-character-name'] as const) {
			expect(tools?.[writerTool], writerTool).toBeDefined();
			expect(reconciliationGuarded[writerTool].execute, writerTool).toBe(tools?.[writerTool].execute);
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
			vi.mocked(logger.debug).mockClear();
			const guarded = guardToolsForPhase(tools, phase)!;
			expect(guarded['read-phase-event'].description).toBe(original!.description);
			expect(guarded['read-phase-event'].inputSchema).toBe(original!.inputSchema);
			const result = await executeReadPhaseEvent(guarded['read-phase-event'] as ReturnType<typeof createReadPhaseEventTool>, 'The Vault');
			expect(typeof result).toBe('string');
			expect(result).toBe(ls('tools.guarded.notAllowed', { tool: 'read-phase-event', phase: formatPhaseName(phase) }));
			expect(result).not.toContain('The vault reveals');
			const blockedLogCalls = vi.mocked(logger.debug).mock.calls.map((args) => args.join(' '));
			expect(blockedLogCalls.some((line) => line.includes('read-phase-event') && line.includes(phase))).toBe(true);
		}
	});

	it('keeps read-phase-event out of buildAskTools', async () => {
		state.line = { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'phaseEvent' };
		const askTools = await buildAskTools('s1', { id: 'l1', actId: 'a1' });
		expect(Object.keys(askTools ?? {})).not.toContain('read-phase-event');
	});

	it.each(LOCALES)('%s: returns withheld State Delta and Constraints alongside Outcome and Ending Alignment', async (locale) => {
		await loadLocaleStrings(locale);
		const plan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** Sealed Briefing',
						'  - **Precondition:** Protagonist holds the seal.',
						'  - **Trigger:** Present the seal.',
						'  - **Outcome:** Official delivers a two-point verdict.',
						'  - **State Delta:** Official becomes a cautious ally; archive pass gained.',
						'  - **Constraints:** Never name the sponsor.',
						'  - **Ending Alignment:** Advances Ending 2.',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 密封簡報',
						'  - **先決條件:** 主角持有蠟印。',
						'  - **觸發條件:** 出示蠟印。',
						'  - **結果:** 官員給出兩點裁決。',
						'  - **狀態變化:** 官員轉為謹慎盟友；獲得檔案通行證。',
						'  - **約束條件:** 不得說出資助者姓名。',
						'  - **結局傾向:** 推進結局 2。',
					].join('\n');

		const parsed = parsePhaseEvents(plan);
		const toolDef = createReadPhaseEventTool(parsed);
		const output = await executeReadPhaseEvent(toolDef, locale === 'en' ? 'Sealed Briefing' : '密封簡報');

		if (locale === 'en') {
			expect(output).toContain('- **Outcome:** Official delivers a two-point verdict.');
			expect(output).toContain('- **State Delta:** Official becomes a cautious ally; archive pass gained.');
			expect(output).toContain('- **Constraints:** Never name the sponsor.');
			expect(output).toContain('- **Ending Alignment:** Advances Ending 2.');
		} else {
			expect(output).toContain('- **結果:** 官員給出兩點裁決。');
			expect(output).toContain('- **狀態變化:** 官員轉為謹慎盟友；獲得檔案通行證。');
			expect(output).toContain('- **約束條件:** 不得說出資助者姓名。');
			expect(output).toContain('- **結局傾向:** 推進結局 2。');
		}
	});
});
