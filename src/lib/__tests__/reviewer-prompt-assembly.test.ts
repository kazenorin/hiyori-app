import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const settingsMock = vi.hoisted(() => ({
	isReviewerEnabled: vi.fn(() => true),
	isQuickReview: vi.fn(() => false),
	isPlotPlannerEnabled: vi.fn(() => true),
	getReevaluationFrequency: vi.fn(() => 5),
	isMemoryAvailable: vi.fn(() => false),
	isInventoryAvailable: vi.fn(() => false),
	isPhraseHighlightingEnabled: vi.fn(() => false),
}));

vi.mock('#lib/stores/settings.svelte.ts', () => settingsMock);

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
import { runReviewerEditorPhases, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import {
	actPlotHeader,
	actSummaryHeader,
	characterProfilesHeader,
	directorNotesHeader,
	playerResponseHeader,
	summaryHeader,
	upcomingScenePlotHeader,
	writerOutputHeader,
} from '#lib/definitions/common-headers.ts';
import {
	quickReviewerInventoryToolsInstruction,
	quickReviewerMemoryToolsInstruction,
	reviewerInventoryToolsInstruction,
	reviewerMemoryToolsInstruction,
} from '#lib/definitions/pipeline-prompts.ts';
import { reviewerAcceptsAsIs } from '#lib/ai/reviewer-output-parser.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides } from '#lib/ai/narrative-types.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPT_FILES = import.meta.glob('../fs/*/prompts/reviewer/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const PROMPT_NAMES = ['reviewer-prompt', 'quick-reviewer-prompt'] as const;
type PromptName = (typeof PROMPT_NAMES)[number];

const ROLE_HEADING: Record<Locale, string> = { en: '# Your Role', 'zh-Hant-HK': '# 你的角色' };

const HEADER_PLACEHOLDERS = [
	'writerOutputHeader',
	'directorNotesHeader',
	'actPlotHeader',
	'upcomingScenePlotHeader',
	'characterProfilesHeader',
	'playerResponseHeader',
] as const;

function promptFile(locale: Locale, name: PromptName): string {
	const key = `../fs/${locale}/prompts/reviewer/${name}.md`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled reviewer prompt not found: ${key}`);
	return text;
}

/** Headings only, with code fences stripped so the embedded template's own headers are not counted. */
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

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

interface RenderOptions {
	locale: Locale;
	quick: boolean;
	plotMode: 'guidance' | 'phaseEvent';
	completedScenes?: number;
	currentScene?: string;
	actNumber?: number;
	memoryAvailable?: boolean;
	inventoryAvailable?: boolean;
}

function makeCtx(opts: RenderOptions): PipelineRunContext {
	const completedScenes = opts.completedScenes ?? 7;
	const currentScene = opts.currentScene ?? '8';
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
			reviewerExtractionPrompt: promptFile(opts.locale, 'reviewer-prompt'),
			quickReviewerExtractionPrompt: promptFile(opts.locale, 'quick-reviewer-prompt'),
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: '',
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
				currentActPhase: opts.plotMode === 'phaseEvent' ? 'rising-action' : null,
				actPhaseBoundaries: opts.plotMode === 'phaseEvent' ? [{ phase: 'rising-action' as const, sceneNumber: 7, isSeeded: false }] : [],
				lastPlotGeneration: null,
				actNumber: opts.actNumber ?? 1,
				phasePacing: null,
				currentScene: Number(currentScene),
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

async function renderReviewer(opts: RenderOptions): Promise<string> {
	settingsMock.isQuickReview.mockReturnValue(opts.quick);
	settingsMock.isMemoryAvailable.mockReturnValue(opts.memoryAvailable ?? false);
	settingsMock.isInventoryAvailable.mockReturnValue(opts.inventoryAvailable ?? false);

	const captured: Record<string, string[]> = {};
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		captured[params.phaseName] = (params.messages as { content: string }[]).map((message) => message.content);
		return {
			state: { ...state } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	await runReviewerEditorPhases(makeCtx(opts), {}, trackPhase);

	const prompt = (captured.REVIEWER ?? []).find((content) => content.includes(ROLE_HEADING[opts.locale]));
	if (prompt === undefined) throw new Error('reviewer extraction prompt not found');
	return prompt;
}

async function withLocale<T>(locale: Locale, fn: () => Promise<T>): Promise<T> {
	await loadLocaleStrings(locale);
	try {
		return await fn();
	} finally {
		await loadLocaleStrings('en');
	}
}

describe('reviewer prompt assembly', () => {
	beforeAll(async () => {
		await loadLocaleStrings('en');
	});

	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
		settingsMock.isReviewerEnabled.mockReturnValue(true);
		settingsMock.isQuickReview.mockReturnValue(false);
		settingsMock.isMemoryAvailable.mockReturnValue(false);
		settingsMock.isInventoryAvailable.mockReturnValue(false);
	});

	it.each(LOCALES)('%s: both reviewer prompt files resolve to non-empty bundled content', (locale) => {
		for (const name of PROMPT_NAMES) {
			expect(promptFile(locale, name).trim().length, name).toBeGreaterThan(0);
		}
	});

	it('en and zh reviewer prompt files have the same heading shape', () => {
		for (const name of PROMPT_NAMES) {
			const enLevels = headingsOutsideFences(promptFile('en', name)).map((heading) => heading.match(/^#+/)![0]);
			const zhLevels = headingsOutsideFences(promptFile('zh-Hant-HK', name)).map((heading) => heading.match(/^#+/)![0]);
			expect(zhLevels, name).toEqual(enLevels);
		}
	});

	it.each(LOCALES)('%s: both reviewer prompts reference localized section header placeholders', (locale) => {
		for (const name of PROMPT_NAMES) {
			const text = promptFile(locale, name);
			for (const placeholder of HEADER_PLACEHOLDERS) {
				expect(text, `${name} {{${placeholder}}}`).toContain(`{{${placeholder}}}`);
			}
		}
	});

	it('zh-Hant-HK full reviewer drops the stale overthinking bullet', () => {
		expect(promptFile('zh-Hant-HK', 'reviewer-prompt')).not.toContain('避免過度思考');
	});

	it('zh-Hant-HK quick reviewer states that the reviewer is not a character within the game world', () => {
		expect(promptFile('zh-Hant-HK', 'quick-reviewer-prompt')).toContain('你不是遊戲世界中的角色');
	});

	it.each(LOCALES)('%s: rendered reviewer prompts resolve section headers in both plot modes', async (locale) => {
		await withLocale(locale, async () => {
			const expectedHeaders = [
				`## ${writerOutputHeader()}`,
				`## ${directorNotesHeader()}`,
				`# ${actPlotHeader()}`,
				`# ${upcomingScenePlotHeader()}`,
				`## ${characterProfilesHeader()}`,
				`### ${playerResponseHeader()}`,
			];
			for (const quick of [false, true]) {
				for (const plotMode of ['guidance', 'phaseEvent'] as const) {
					const label = `${quick ? 'quick' : 'full'} ${plotMode}`;
					const rendered = await renderReviewer({ locale, quick, plotMode });
					expect(rendered, label).not.toMatch(/\{\{\w+\}\}/);
					expect(rendered, label).not.toMatch(/\n{3,}/);
					for (const header of expectedHeaders) {
						expect(rendered, `${label} header ${header}`).toContain(header);
					}
					if (quick) {
						expect(rendered, `${label} header act summary`).toContain(`# ${actSummaryHeader()}`);
					}
				}
			}
		});
	});

	it.each(LOCALES)('%s: memory and inventory tool instructions are omitted on Act 1 Scene 1 and present afterward', async (locale) => {
		await withLocale(locale, async () => {
			for (const quick of [false, true]) {
				const label = quick ? 'quick' : 'full';
				const memory = (quick ? quickReviewerMemoryToolsInstruction() : reviewerMemoryToolsInstruction()).trim();
				const inventory = (quick ? quickReviewerInventoryToolsInstruction() : reviewerInventoryToolsInstruction()).trim();
				expect(memory, `${label} memory instruction`).not.toBe('');
				expect(inventory, `${label} inventory instruction`).not.toBe('');

				for (const plotMode of ['guidance', 'phaseEvent'] as const) {
					const opening = await renderReviewer({
						locale,
						quick,
						plotMode,
						completedScenes: 0,
						currentScene: '1',
						actNumber: 1,
						memoryAvailable: true,
						inventoryAvailable: true,
					});
					expect(opening, `${label} ${plotMode}`).not.toContain(memory);
					expect(opening, `${label} ${plotMode}`).not.toContain(inventory);
					expect(opening, `${label} ${plotMode}`).not.toContain('{{memoryToolsInstruction}}');
					expect(opening, `${label} ${plotMode}`).not.toContain('{{inventoryToolsInstruction}}');
				}

				const continuing = await renderReviewer({
					locale,
					quick,
					plotMode: 'guidance',
					completedScenes: 7,
					actNumber: 1,
					memoryAvailable: true,
					inventoryAvailable: true,
				});
				expect(continuing, label).toContain(memory);
				expect(continuing, label).toContain(inventory);
			}
		});
	});

	it.each(LOCALES)('%s: reviewerAcceptsAsIs accepts the rendered zero-violation template from both prompts', async (locale) => {
		await withLocale(locale, async () => {
			for (const quick of [false, true]) {
				for (const plotMode of ['guidance', 'phaseEvent'] as const) {
					const label = `${quick ? 'quick' : 'full'} ${plotMode}`;
					const rendered = await renderReviewer({ locale, quick, plotMode });
					const blocks = [...rendered.matchAll(/```markdown\s*\n([\s\S]*?)```/g)];
					expect(blocks.length, label).toBeGreaterThanOrEqual(2);
					const noViolationsTemplate = blocks[blocks.length - 1]![1]!;
					expect(reviewerAcceptsAsIs(blocks[0]![1]!), label).toBe(false);
					expect(noViolationsTemplate, label).toContain(`## ${summaryHeader()}`);
					expect(reviewerAcceptsAsIs(noViolationsTemplate), label).toBe(true);
				}
			}
		});
	});
});
