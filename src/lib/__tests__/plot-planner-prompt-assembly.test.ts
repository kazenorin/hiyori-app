import { describe, expect, it, vi, beforeAll, beforeEach } from 'vitest';

/**
 * Drives the real Plot Planner prompt assembly through runGamePhases with the bundled prompt
 * files injected, mirroring the Writer/ending-alignment wiring tests. Assertions cover heading
 * parity, placeholder resolution, section ordering, Act 1 Scene 1 tool gating, and the guidance
 * prompt's plot-planner framing.
 */
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
	// Always available so the Act 1 Scene 1 omission proves the opening-scene gate, not a disabled tool.
	isMemoryAvailable: () => true,
	isInventoryAvailable: () => true,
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
import { runGamePhases, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import {
	actPlotHeader,
	actSummaryHeader,
	characterProfilesHeader,
	editorOutputHeader,
	scenesHeader,
} from '#lib/definitions/common-headers.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { ActPhase } from '#lib/ai/narrative-types.ts';
import { createNarrativeOverrides } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];
type PlotMode = 'guidance' | 'phaseEvent';
type PlannerPromptName = 'phase-event-plot-planner-prompt' | 'guidance-plot-planner-prompt';

const PROMPT_NAMES: readonly PlannerPromptName[] = ['phase-event-plot-planner-prompt', 'guidance-plot-planner-prompt'];

const PROMPT_FILES = import.meta.glob('../fs/*/prompts/plot-planner/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const CHARACTER_NAMING_RULES_FILES = import.meta.glob('../fs/*/prompts/character/character-naming-rules.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const BOUNDARIES: ActPhaseBoundary[] = [
	{ phase: 'introduction', sceneNumber: 1 },
	{ phase: 'rising-action', sceneNumber: 6 },
];

function promptFile(locale: Locale, name: PlannerPromptName): string {
	const key = `../fs/${locale}/prompts/plot-planner/${name}.md`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled plot planner prompt not found: ${key}`);
	return text;
}

function characterNamingRules(locale: Locale): string {
	const key = `../fs/${locale}/prompts/character/character-naming-rules.md`;
	const text = CHARACTER_NAMING_RULES_FILES[key];
	if (text === undefined) throw new Error(`bundled character naming rules not found: ${key}`);
	return text;
}

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

/** Heading levels only, with code fences stripped so the embedded template's headers are excluded. */
function headingsOutsideFences(text: string): string[] {
	let inFence = false;
	return text
		.split('\n')
		.filter((line) => {
			if (/^```/.test(line.trim())) inFence = !inFence;
			return !inFence && /^#{1,4}\s/.test(line);
		})
		.map((line) => line.match(/^#+/)![0]);
}

interface RenderOptions {
	locale: Locale;
	plotMode: PlotMode;
	currentActPhase?: ActPhase | null;
	completedScenes?: number;
	currentScene?: string;
	actNumber?: number;
}

function makeCtx(opts: RenderOptions): PipelineRunContext {
	const completedScenes = opts.completedScenes ?? 7;
	const currentScene = opts.currentScene ?? String(completedScenes + 1);
	const actNumber = opts.actNumber ?? 1;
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
			characterNamingRules: characterNamingRules(opts.locale),
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: '',
			epilogueWriterExtractionPrompt: '',
			reliveReconciliationPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: promptFile(opts.locale, 'guidance-plot-planner-prompt'),
			phaseEventPlotPlannerExtractionPrompt: promptFile(opts.locale, 'phase-event-plot-planner-prompt'),
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt: '',
		},
		effectiveTargetWordCount: '400',
		currentScene,
		completedScenes,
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
				plotMode: opts.plotMode,
				currentActPhase: opts.currentActPhase ?? (opts.plotMode === 'phaseEvent' ? 'rising-action' : null),
				actPhaseBoundaries: BOUNDARIES,
				lastPlotGeneration: null,
				actNumber,
				phasePacing: null,
				currentScene: Number(currentScene),
				endingAlignmentEntries: null,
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
			plotMode: opts.plotMode,
		},
		compression: { completedScenes, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

async function renderPlannerPrompt(opts: RenderOptions): Promise<string> {
	let captured = '';
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		if (params.phaseName === 'PLOT_PLANNER') {
			const contents = (params.messages as { content: string }[]).map((m) => m.content);
			captured = contents[contents.length - 1] ?? '';
		}
		return {
			state: { ...state, scenePlot: 'planner output' } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	// Pre-seed GM output so only the Plot Planner runs for this render.
	await runGamePhases(makeCtx(opts), { gameMasterOutput: 'gm output' }, trackPhase);
	if (!captured) throw new Error('plot planner prompt was not captured');
	return captured;
}

async function withLocale<T>(locale: Locale, fn: () => Promise<T>): Promise<T> {
	await loadLocaleStrings(locale);
	try {
		return await fn();
	} finally {
		await loadLocaleStrings('en');
	}
}

describe('plot planner prompt assembly', () => {
	beforeAll(async () => {
		await loadLocaleStrings('en');
	});

	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(PROMPT_NAMES)('%s has matching en/zh-Hant-HK heading levels positionally', (name) => {
		const enLevels = headingsOutsideFences(promptFile('en', name));
		const zhLevels = headingsOutsideFences(promptFile('zh-Hant-HK', name));
		expect(enLevels.length).toBeGreaterThan(0);
		expect(zhLevels).toEqual(enLevels);
	});

	it.each(LOCALES)('%s: both prompt files resolve to non-empty bundled content', (locale) => {
		for (const name of PROMPT_NAMES) {
			expect(promptFile(locale, name).trim().length, name).toBeGreaterThan(0);
		}
	});

	it.each(LOCALES)('%s: phase-event and guidance prompts resolve every placeholder with no 3+ consecutive newlines', async (locale) => {
		await withLocale(locale, async () => {
			for (const plotMode of ['phaseEvent', 'guidance'] as const) {
				const rendered = await renderPlannerPrompt({ locale, plotMode });
				expect(rendered, plotMode).not.toMatch(/\{\{\w+\}\}/);
				expect(rendered, plotMode).not.toMatch(/(?:\r?\n){3,}/);
			}
		});
	});

	it.each(LOCALES)(
		'%s: phase-event prompt resolves the Resolved Events heading and states system-managed non-recreation rules',
		async (locale) => {
			await withLocale(locale, async () => {
				const rendered = await renderPlannerPrompt({ locale, plotMode: 'phaseEvent' });
				const resolvedHeading = locale === 'en' ? 'Resolved Events' : '已解決事件';
				expect(rendered).toContain(`## ${resolvedHeading}`);
				expect(rendered).not.toContain('{{phaseEventResolvedHeader}}');
				const snippets =
					locale === 'en'
						? [
								'Event `Status` and any `## Resolved Events` subsection are strictly system-managed',
								'never output a `Status` field on Standalone or Chain Events or a `## Resolved Events` section',
								'Do not recreate or re-plan already-resolved events',
							]
						: [
								'事件的 `狀態` 及任何 `## 已解決事件` 區段完全由系統自動管理',
								'請勿在獨立事件或連鎖事件中輸出 `狀態` 欄位，亦切勿輸出 `## 已解決事件` 區段',
								'切勿重新建立或重複規劃已解決的事件',
							];
				for (const snippet of snippets) expect(rendered, snippet).toContain(snippet);
			});
		}
	);

	it.each(LOCALES)('%s: Pre-Output Verification sits after Refresh Guidance and before Output Format', (locale) => {
		const phaseEvent = promptFile(locale, 'phase-event-plot-planner-prompt');
		const labels =
			locale === 'en'
				? {
						refresh: '## Refresh Guidance',
						preOutput: '## Pre-Output Verification',
						output: '## Output Format',
						task: '# Task',
					}
				: {
						refresh: '## 更新規劃指引',
						preOutput: '## 輸出前驗證',
						output: '## 輸出格式',
						task: '# 任務',
					};

		const refreshAt = phaseEvent.indexOf(labels.refresh);
		const preOutputAt = phaseEvent.indexOf(labels.preOutput);
		const outputAt = phaseEvent.indexOf(labels.output);
		expect(refreshAt).toBeGreaterThan(-1);
		expect(preOutputAt).toBeGreaterThan(refreshAt);
		expect(outputAt).toBeGreaterThan(preOutputAt);
		expect(phaseEvent.split(labels.preOutput).length - 1).toBe(1);

		const guidance = promptFile(locale, 'guidance-plot-planner-prompt');
		const guidanceTaskAt = guidance.indexOf(labels.task);
		const guidancePreOutputAt = guidance.indexOf(labels.preOutput);
		const guidanceOutputAt = guidance.indexOf(labels.output);
		expect(guidancePreOutputAt).toBeGreaterThan(guidanceTaskAt);
		expect(guidanceOutputAt).toBeGreaterThan(guidancePreOutputAt);
		expect(guidance.split(labels.preOutput).length - 1).toBe(1);
	});

	it.each(LOCALES)('%s: memory and inventory tool instructions are omitted on Act 1 Scene 1 and included later', async (locale) => {
		await withLocale(locale, async () => {
			const memoryInstruction = ls('pipeline.memoryTools.plotPlanner').trim();
			const inventoryInstruction = ls('pipeline.inventoryTools.plotPlanner').trim();
			for (const plotMode of ['phaseEvent', 'guidance'] as const) {
				const opening = await renderPlannerPrompt({
					locale,
					plotMode,
					completedScenes: 0,
					currentScene: '1',
					actNumber: 1,
					currentActPhase: plotMode === 'phaseEvent' ? 'introduction' : null,
				});
				expect(opening, `${plotMode}: memory`).not.toContain(memoryInstruction);
				expect(opening, `${plotMode}: inventory`).not.toContain(inventoryInstruction);
				expect(opening, `${plotMode}: memory placeholder`).not.toContain('{{memoryToolsInstruction}}');
				expect(opening, `${plotMode}: inventory placeholder`).not.toContain('{{inventoryToolsInstruction}}');

				const later = await renderPlannerPrompt({ locale, plotMode, completedScenes: 7, currentScene: '8', actNumber: 1 });
				expect(later, `${plotMode}: memory`).toContain(memoryInstruction);
				expect(later, `${plotMode}: inventory`).toContain(inventoryInstruction);

				const actTwoOpening = await renderPlannerPrompt({
					locale,
					plotMode,
					completedScenes: 0,
					currentScene: '1',
					actNumber: 2,
					currentActPhase: plotMode === 'phaseEvent' ? 'introduction' : null,
				});
				expect(actTwoOpening, `${plotMode}: act 2 memory`).toContain(memoryInstruction);
				expect(actTwoOpening, `${plotMode}: act 2 inventory`).toContain(inventoryInstruction);
			}
		});
	});

	it('guidance prompt uses plot-planner framing and resolves its localized headers', async () => {
		const en = promptFile('en', 'guidance-plot-planner-prompt');
		const zh = promptFile('zh-Hant-HK', 'guidance-plot-planner-prompt');
		expect(en).not.toMatch(/\bnarrator\b/i);
		expect(zh).not.toContain('敘述者');
		expect(en).not.toContain('Medium-Term');
		expect(en).not.toContain('Act Plot');
		expect(zh).not.toContain('章節劇情');
		expect(en).toContain('Allow expanded narrative output to facilitate this');
		expect(zh).toContain('允許擴展敘事輸出以促成此事');

		for (const locale of LOCALES) {
			const raw = promptFile(locale, 'guidance-plot-planner-prompt');
			expect(raw, 'actPlotHeader placeholder').toContain('{{actPlotHeader}}');
			expect(raw, 'editorOutputHeader placeholder').toContain('{{editorOutputHeader}}');

			expect(characterNamingRules(locale)).not.toMatch(/^#/m);
			for (const name of PROMPT_NAMES) {
				expect(promptFile(locale, name), name).toContain('{{characterNamingRules}}');
			}

			await withLocale(locale, async () => {
				const rendered = await renderPlannerPrompt({ locale, plotMode: 'guidance' });
				expect(rendered).toContain(`# ${actPlotHeader()}`);
				expect(rendered).toContain(`# ${actSummaryHeader()}`);
				expect(rendered).toContain(`# ${scenesHeader()}`);
				expect(rendered).toContain(`## ${editorOutputHeader()}`);
				expect(rendered).not.toContain('{{actPlotHeader}}');
				expect(rendered).not.toContain('{{editorOutputHeader}}');
			});
		}
	});

	it.each(LOCALES)('%s: both plot planner prompts align with writer naming rules and defer registration', async (locale) => {
		const expectedSnippets =
			locale === 'en'
				? [
						'### Character Naming',
						'**Keep minor NPCs unnamed:**',
						'**Source names from the tool:**',
						'`suggest-character-name`',
						'**ALWAYS**',
						'**DO NOT** invent names',
						'**Placeholder labels:**',
						'"The Masked Courier"',
						'"Unknown"',
						'**Defer registration to the Writer:**',
						'Do not call `introduce-character`',
						'No character names are invented without calling `suggest-character-name`',
					]
				: [
						'### 角色命名',
						'**次要 NPC 不具名:**',
						'**從工具取得名字:**',
						'`suggest-character-name`',
						'**必須**',
						'**絕不能**自行捏造名字',
						'**佔位標籤:**',
						'「蒙面信使」',
						'「不明」',
						'**將角色註冊留給寫手:**',
						'切勿呼叫 `introduce-character`',
						'未經呼叫 `suggest-character-name` 不得自行捏造角色名字',
					];

		await withLocale(locale, async () => {
			for (const plotMode of ['phaseEvent', 'guidance'] as const) {
				const rendered = await renderPlannerPrompt({ locale, plotMode });
				for (const snippet of expectedSnippets) {
					expect(rendered, `${plotMode}: ${snippet}`).toContain(snippet);
				}
				expect(rendered, `${plotMode}: characterProfilesHeader`).toContain(`## ${characterProfilesHeader()}`);
				expect(rendered, `${plotMode}: actSummaryHeader`).toContain(`# ${actSummaryHeader()}`);
				expect(rendered, `${plotMode}: unresolved placeholders`).not.toMatch(/\{\{\w+\}\}/);
			}
		});
	});
});
