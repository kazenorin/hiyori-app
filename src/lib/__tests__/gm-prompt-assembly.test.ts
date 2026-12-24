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
import { loadLocaleStrings } from '#lib/localization/index.ts';
import { executeGmPhase, type PipelineRunContext } from '#lib/ai/pipeline/runners.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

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
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: '',
			epilogueWriterExtractionPrompt: '',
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

	it('en and zh GM prompt files have the same heading shape', () => {
		const en = gmPrompts('en');
		const zh = gmPrompts('zh-Hant-HK');
		for (const key of Object.keys(en) as (keyof typeof en)[]) {
			const enLevels = headingsOutsideFences(en[key]).map((h) => h.match(/^#+/)![0]);
			const zhLevels = headingsOutsideFences(zh[key]).map((h) => h.match(/^#+/)![0]);
			expect(zhLevels, key).toEqual(enLevels);
		}
	});

	it.each(LOCALES)('%s: renders GM prompts with all placeholders resolved and parser headers intact', async (locale) => {
		const expectedHeaders =
			locale === 'en'
				? ['# Game Data', '## Active Plot Threads', '## Decision Context', '## Decisions']
				: ['# 遊戲資料', '## 現有劇情線索', '## 回應脈絡', '## 回應選項'];

		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderGmTail(locale, plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null);
			expect(tail, plotMode).not.toMatch(/{{\w+}}/);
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

	it('keeps inventory tool instructions when the GM request binds tools', async () => {
		inventorySettings.inventoryAvailable = true;
		try {
			const tools = {
				'query-inventory': {},
				'update-inventory': {},
			} as unknown as ToolSet;
			const tail = await renderGmTail('en', 'guidance', null, tools);
			expect(lastRequestTools).toBe(tools);
			expect(tail).toContain('`query-inventory`');
			expect(tail).toContain('`update-inventory`');
		} finally {
			inventorySettings.inventoryAvailable = false;
		}
	});

	it('omits inventory tool instructions when inventory is disabled even if the GM request binds tools', async () => {
		inventorySettings.inventoryAvailable = false;
		const tail = await renderGmTail('en', 'guidance', null, {
			'query-inventory': {},
			'update-inventory': {},
		} as unknown as ToolSet);
		expect(tail).not.toContain('query-inventory');
		expect(tail).not.toContain('update-inventory');
	});

	it.each(['guidance', 'phaseEvent'] as const)(
		'omits inventory tool instructions when the GM request binds no tools (%s)',
		async (plotMode) => {
			inventorySettings.inventoryAvailable = true;
			try {
				const tail = await renderGmTail('en', plotMode, plotMode === 'phaseEvent' ? 'rising-action' : null);
				expect(lastRequestTools).toBeUndefined();
				expect(tail).not.toContain('query-inventory');
				expect(tail).not.toContain('update-inventory');
				expect(tail).not.toContain('{{inventoryToolsInstruction}}');
			} finally {
				inventorySettings.inventoryAvailable = false;
			}
		}
	);
});
