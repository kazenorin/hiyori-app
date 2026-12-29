import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { ToolSet } from 'ai';

const inventorySettings = vi.hoisted(() => ({ inventoryAvailable: false }));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => inventorySettings.inventoryAvailable,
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
import { executeGmPhase, type PipelineRunContext } from '#lib/ai/pipeline/runners.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];
const PLOT_MODES = ['guidance', 'phaseEvent'] as const;
const LOCALE_PLOT_MODES = LOCALES.flatMap((locale) => PLOT_MODES.map((plotMode) => [locale, plotMode] as const));

const ROLE_HEADING: Record<Locale, string> = { en: '# Your Role', 'zh-Hant-HK': '# 你的角色' };
let lastRequestTools: ToolSet | undefined;

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

const GM_PROMPT_FILES = import.meta.glob('../fs/*/prompts/game-master/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function promptFile(locale: Locale, name: string): string {
	const key = `../fs/${locale}/prompts/game-master/${name}.md`;
	const text = GM_PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled GM prompt not found: ${key}`);
	return text;
}

function gmPrompts(locale: Locale) {
	return {
		guidanceGameMasterExtractionPrompt: promptFile(locale, 'guidance-game-master-extraction-prompt'),
		phaseEventGameMasterExtractionPrompt: promptFile(locale, 'phase-event-game-master-extraction-prompt'),
	};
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

function makeCtx(locale: Locale, plotMode: 'guidance' | 'phaseEvent', currentActPhase: ActPhase | null): PipelineRunContext {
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
		prompts: {
			generalInstructions: '',
			mainChatSystemPrompt: '',
			writerOutputTemplate: '',
			writerRole: '',
			characterNamingRules: '',
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: '',
			epilogueWriterExtractionPrompt: '',
			reliveReconciliationPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: '',
			...gmPrompts(locale),
		},
		effectiveTargetWordCount: '400',
		currentScene: '8',
		completedScenes: 7,
		directorNotes: '',
		skipReviewerEditor: false,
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
				actPhaseBoundaries: currentActPhase ? [{ phase: 'introduction', sceneNumber: 1 }] : [],
				lastPlotGeneration: null,
				actNumber: 1,
				phasePacing: null,
				currentScene: 8,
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
		compression: { completedScenes: 7, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

async function renderGmTail(
	locale: Locale,
	plotMode: 'guidance' | 'phaseEvent',
	currentActPhase: ActPhase | null,
	tools?: ToolSet
): Promise<string> {
	await loadLocaleStrings(locale);
	let rendered: { content: string }[] = [];
	lastRequestTools = undefined;
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		rendered = params.messages as { content: string }[];
		lastRequestTools = params.tools;
		return {
			state: { ...state } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	await executeGmPhase({ ...makeCtx(locale, plotMode, currentActPhase), tools }, { editorOutput: 'Edited scene text.' });
	const tail = rendered.map((m) => m.content).find((c) => c.includes(ROLE_HEADING[locale]));
	if (tail === undefined) throw new Error('extraction prompt not found in GM messages');
	return tail;
}

describe('GM prompt assembly', () => {
	beforeAll(async () => {
		await loadLocaleStrings('en');
	});

	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: every GM prompt file resolves to non-empty bundled content', (locale) => {
		for (const [name, text] of Object.entries(gmPrompts(locale))) {
			expect(text.trim().length, name).toBeGreaterThan(0);
		}
	});

	it('en and zh GM prompts have positional heading parity for both phase-event and guidance', () => {
		const en = gmPrompts('en');
		const zh = gmPrompts('zh-Hant-HK');
		for (const key of Object.keys(en) as (keyof typeof en)[]) {
			const enLevels = headingsOutsideFences(en[key]).map((h) => h.match(/^#+/)![0]);
			const zhLevels = headingsOutsideFences(zh[key]).map((h) => h.match(/^#+/)![0]);
			expect(enLevels.length, key).toBeGreaterThan(0);
			expect(zhLevels, key).toEqual(enLevels);
		}
	});

	it.each(LOCALES)('%s: renders GM prompts with all placeholders resolved and parser headers intact', async (locale) => {
		const expectedHeaders =
			locale === 'en'
				? ['# Game Data', '## Active Plot Threads', '## Decision Context', '## Decisions']
				: ['# 遊戲資料', '## 現有劇情線索', '## 回應脈絡', '## 回應選項'];

		for (const plotMode of PLOT_MODES) {
			const tail = await renderGmTail(locale, plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null);
			expect(tail, plotMode).not.toMatch(/{{\w+}}/);
			expect(tail, plotMode).not.toMatch(/\n{3,}/);
			for (const header of expectedHeaders) {
				expect(tail, `${plotMode} ${header}`).toContain(header);
			}
		}
	});

	it.each(LOCALES)(
		'%s: phase-event GM requires targeting, mandatory resolution, no-plan fallback, and 5-slot template parity',
		async (locale) => {
			const tail = await renderGmTail(locale, 'phaseEvent', 'rising-action');

			const requiredSnippets =
				locale === 'en'
					? [
							'`Prerequisite`',
							'`Trigger`',
							'`Precondition`',
							'`Open Threads`',
							'# Phase Event Status Updates',
							'Status tags are bookkeeping only',
							'**No Spoilers:**',
							'Event Steering',
							'at least 2 decisions',
							'decisive resolving move',
							'If no plan or fitting event exists',
							'Optional contextual or side-thread choice',
						]
					: [
							'前置條件',
							'`觸發條件`',
							'`先決條件`',
							'`未解線索`',
							'# 階段事件狀態更新',
							'狀態標記僅供追蹤記錄',
							'**不得劇透:**',
							'事件引導',
							'至少 2 個選項',
							'決定性的解決行動',
							'若沒有規劃或無契合事件',
							'可選的情境或支線選項',
						];
			for (const snippet of requiredSnippets) {
				expect(tail, snippet).toContain(snippet);
			}
			const preconditionToken = locale === 'en' ? '`Precondition`' : '`先決條件`';
			expect(tail.split(preconditionToken).length - 1, preconditionToken).toBeGreaterThanOrEqual(2);

			// Steering must not be relegated to an optional 5th choice or leak internal plan labels into player-facing Decision Context.
			const forbiddenSnippets =
				locale === 'en'
					? ['subtle guiding option', 'Subtle guiding choice (optional)']
					: ['低調地為下一階段事件鋪墊的引導選項', '低調的引導選項 (可選)'];
			for (const snippet of forbiddenSnippets) {
				expect(tail, snippet).not.toContain(snippet);
			}

			// GM never receives the deferred outcome fields and must not call Writer-only phase-event tools.
			const deferredFieldSnippets =
				locale === 'en'
					? ['`Outcome`', '`Ending Alignment`', 'read-phase-event', 'update-phase-event-status']
					: ['`結果`', '`結局傾向`', 'read-phase-event', 'update-phase-event-status'];
			for (const snippet of deferredFieldSnippets) {
				expect(tail, snippet).not.toContain(snippet);
			}
		}
	);

	it.each(LOCALES)(
		'%s: guidance GM resolves act plot, upcoming scene plot, and editor output headers with a no-plan fallback',
		async (locale) => {
			const tail = await renderGmTail(locale, 'guidance', null);
			await loadLocaleStrings(locale);

			expect(tail).toContain(`# ${ls('common.headers.actPlot')}`);
			expect(tail).toContain(`# ${ls('common.headers.upcomingScenePlot')}`);
			expect(tail).toContain(`## ${ls('common.headers.editorOutput')}`);
			expect(tail).toContain(locale === 'en' ? 'If `# Upcoming Scene Plot` is absent' : '若沒有 `# 下一場景劇情`');
			expect(tail).not.toContain('劇情大綱');
			expect(tail).not.toMatch(/{{\w+}}/);
			expect(tail).not.toMatch(/\n{3,}/);
		}
	);

	it.each(LOCALES)('%s: renders the read-only tool lookup note only when tools are bound', async (locale) => {
		await loadLocaleStrings(locale);
		const note = ls('pipeline.extraction.gameMaster.lookupToolsNote');
		const trimmedNote = note.trim();
		const reviewLabel = locale === 'en' ? 'Review Context' : '審閱脈絡';
		const noteTools = { 'read-lore': {} } as unknown as ToolSet;

		for (const plotMode of PLOT_MODES) {
			const phase = plotMode === 'phaseEvent' ? 'rising-action' : null;
			const withTools = await renderGmTail(locale, plotMode, phase, noteTools);
			expect(withTools, plotMode).toContain(note);
			expect(withTools, plotMode).not.toContain('{{gmLookupToolsNote}}');
			const withToolsReview = withTools.split('\n').find((line) => line.includes(reviewLabel));
			expect(withToolsReview, plotMode).toBeDefined();
			expect(withToolsReview, plotMode).toBe(withToolsReview!.trimEnd());
			expect(withToolsReview!.trimEnd().endsWith(note), plotMode).toBe(true);
			expect(withToolsReview!, plotMode).not.toMatch(locale === 'en' ? /\. {2,}/ : /。 {2,}/);

			const withoutTools = await renderGmTail(locale, plotMode, phase);
			expect(withoutTools, plotMode).not.toContain(note);
			expect(withoutTools, plotMode).not.toContain(trimmedNote);
			expect(withoutTools, plotMode).not.toContain('{{gmLookupToolsNote}}');
			const withoutToolsReview = withoutTools.split('\n').find((line) => line.includes(reviewLabel));
			expect(withoutToolsReview, plotMode).toBeDefined();
			expect(withoutToolsReview, plotMode).toBe(withoutToolsReview!.trimEnd());
			expect(withoutToolsReview!, plotMode).not.toMatch(locale === 'en' ? /\. {2,}/ : /。 {2,}/);
			expect(withoutToolsReview!.trimEnd(), plotMode).toMatch(locale === 'en' ? /\.$/ : /。$/);
		}
	});

	it.each(LOCALE_PLOT_MODES)('%s %s: keeps inventory tool instructions when the GM request binds tools', async (locale, plotMode) => {
		inventorySettings.inventoryAvailable = true;
		try {
			const tools = {
				'query-inventory': {},
				'update-inventory': {},
			} as unknown as ToolSet;
			const tail = await renderGmTail(locale, plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null, tools);
			expect(lastRequestTools).toBe(tools);
			expect(tail).toContain('`query-inventory`');
			expect(tail).toContain('`update-inventory`');
			expect(tail).toContain(locale === 'en' ? 'Record Changes (Tools)' : '記錄變更');
			expect(tail).not.toMatch(/\n{3,}/);
		} finally {
			inventorySettings.inventoryAvailable = false;
		}
	});

	it.each(LOCALE_PLOT_MODES)(
		'%s %s: omits inventory tool instructions and the record-changes step when inventory is disabled even if tools are bound',
		async (locale, plotMode) => {
			inventorySettings.inventoryAvailable = false;
			const tail = await renderGmTail(locale, plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null, {
				'query-inventory': {},
				'update-inventory': {},
			} as unknown as ToolSet);
			expect(tail).not.toContain('query-inventory');
			expect(tail).not.toContain('update-inventory');
			expect(tail).not.toContain(locale === 'en' ? 'Record Changes (Tools)' : '記錄變更');
			expect(tail).not.toContain('{{gmRecordChangesStep}}');
		}
	);

	it.each(LOCALE_PLOT_MODES)(
		'%s %s: omits inventory tool instructions and the record-changes step when the GM request binds no tools',
		async (locale, plotMode) => {
			inventorySettings.inventoryAvailable = true;
			try {
				const tail = await renderGmTail(locale, plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null);
				expect(lastRequestTools).toBeUndefined();
				expect(tail).not.toContain('query-inventory');
				expect(tail).not.toContain('update-inventory');
				expect(tail).not.toContain(locale === 'en' ? 'Record Changes (Tools)' : '記錄變更');
				expect(tail).not.toContain('{{inventoryToolsInstruction}}');
				expect(tail).not.toContain('{{gmRecordChangesStep}}');
				expect(tail).not.toContain('{{gmLookupToolsNote}}');
			} finally {
				inventorySettings.inventoryAvailable = false;
			}
		}
	);
});
