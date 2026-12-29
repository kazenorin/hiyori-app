import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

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
import { loadLocaleStrings } from '#lib/localization/index.ts';
import { runReviewerEditorPhases, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import {
	actPlotHeader,
	actSummaryHeader,
	directorNotesHeader,
	reviewerOutputHeader,
	writerOutputHeader,
} from '#lib/definitions/common-headers.ts';
import { formatActPhaseBoundariesSection } from '#lib/definitions/pipeline-sections.ts';
import { createNarrativeOverrides } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const ROLE_HEADING: Record<Locale, string> = { en: '# Your Role', 'zh-Hant-HK': '# 你的角色' };

const REQUIRED_PLACEHOLDERS = [
	'writerOutputHeader',
	'reviewerOutputHeader',
	'directorNotesHeader',
	'actPlotHeader',
	'actSummaryHeader',
	'targetWordCount',
	'currentScene',
	'writerOutputTemplate',
	'actPhaseBoundaries',
] as const;

const PROMPT_FILES = {
	...import.meta.glob('../fs/*/prompts/editor/*.md', { eager: true, query: '?raw', import: 'default' }),
	...import.meta.glob('../fs/*/prompts/writer/writer-output-template.md', {
		eager: true,
		query: '?raw',
		import: 'default',
	}),
} as Record<string, string>;

function promptFile(locale: Locale, relativePath: string): string {
	const key = `../fs/${locale}/prompts/${relativePath}`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

function editorPrompt(locale: Locale): string {
	return promptFile(locale, 'editor/editor-prompt.md');
}

function writerOutputTemplate(locale: Locale): string {
	return promptFile(locale, 'writer/writer-output-template.md');
}

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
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

function makeCtx(locale: Locale, plotMode: 'guidance' | 'phaseEvent'): PipelineRunContext {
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
			writerOutputTemplate: writerOutputTemplate(locale),
			writerRole: '',
			characterNamingRules: '',
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: '',
			epilogueWriterExtractionPrompt: '',
			reliveReconciliationPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: editorPrompt(locale),
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: '',
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt: '',
		},
		effectiveTargetWordCount: '400',
		currentScene: '8',
		completedScenes: 7,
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
				currentActPhase: plotMode === 'phaseEvent' ? 'introduction' : null,
				actPhaseBoundaries: plotMode === 'phaseEvent' ? [{ phase: 'introduction', sceneNumber: 1 }] : [],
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

async function renderEditorPrompt(locale: Locale, plotMode: 'guidance' | 'phaseEvent'): Promise<string> {
	let captured: { content: string }[] = [];
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		captured = params.messages as { content: string }[];
		return {
			state: { ...state } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	const state: PipelineState = {
		writerOutput: '## Scene Title\n\nOriginal prose in Scene 8.',
		reviewerOutput: 'A flagged violation from the reviewer.',
	};
	await runReviewerEditorPhases(makeCtx(locale, plotMode), state, trackPhase);
	const prompt = captured.map((message) => message.content).find((content) => content.includes(ROLE_HEADING[locale]));
	if (prompt === undefined) throw new Error('editor extraction prompt not found in editor messages');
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

describe('editor prompt assembly', () => {
	beforeAll(async () => {
		await loadLocaleStrings('en');
	});

	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: editor prompt files resolve to non-empty bundled content', (locale) => {
		expect(editorPrompt(locale).trim().length).toBeGreaterThan(0);
		expect(writerOutputTemplate(locale).trim().length).toBeGreaterThan(0);
	});

	it('en and zh-Hant-HK editor prompts have positional heading parity', () => {
		const enHeadings = headingsOutsideFences(editorPrompt('en'));
		const zhHeadings = headingsOutsideFences(editorPrompt('zh-Hant-HK'));
		const levels = (headings: string[]) => headings.map((heading) => heading.match(/^#+/)![0]);
		expect(zhHeadings).toHaveLength(enHeadings.length);
		expect(levels(zhHeadings)).toEqual(levels(enHeadings));
	});

	it.each(LOCALES)('%s: editor prompt declares every runtime placeholder', (locale) => {
		const raw = editorPrompt(locale);
		for (const placeholder of REQUIRED_PLACEHOLDERS) {
			expect(raw, `{{${placeholder}}}`).toContain(`{{${placeholder}}}`);
		}
	});

	it.each(LOCALES)('%s: editor prompt has no broken bold labels', (locale) => {
		expect(editorPrompt(locale)).not.toMatch(/\*\*[^*\n]+ \*\*/);
	});

	it.each(LOCALES)('%s: editor prompt has no phantom Review Rules reference', (locale) => {
		const raw = editorPrompt(locale);
		expect(raw).not.toContain('_Review Rules_');
		expect(raw).not.toContain('*審閱規則*');
		expect(raw).not.toContain('Review Rules');
		expect(raw).not.toContain('審閱規則');
	});

	it.each(LOCALES)('%s: editor prompt keeps the no-tools guard and scene-title anchor', (locale) => {
		const raw = editorPrompt(locale);
		const noToolsGuard =
			locale === 'en'
				? 'Do not call any tools for this task; respond with the edited scene only.'
				: '請勿為此任務呼叫任何工具；僅回應編輯後的場景。';
		const sceneTitleAnchor = locale === 'en' ? '`## Scene Title`' : '`## 場景標題`';
		expect(raw).toContain(noToolsGuard);
		expect(raw).toContain(sceneTitleAnchor);
	});

	it.each(LOCALES)('%s: editor prompt resolves all placeholders cleanly in guidance and phaseEvent modes', async (locale) => {
		await withLocale(locale, async () => {
			const boundaries = [{ phase: 'introduction' as const, sceneNumber: 1 }];
			const expectedBoundaries = formatActPhaseBoundariesSection(boundaries).join('\n');
			const currentSceneSnippet = locale === 'en' ? 'Scene 8' : '場景 8';
			const templateBody = locale === 'en' ? '## Narrative Body' : '## 敘事正文';

			for (const plotMode of ['guidance', 'phaseEvent'] as const) {
				const prompt = await renderEditorPrompt(locale, plotMode);
				expect(prompt, plotMode).not.toMatch(/\{\{\w+\}\}/);
				expect(prompt, plotMode).not.toMatch(/\n{3,}/);
				expect(prompt, plotMode).toContain(`## ${writerOutputHeader()}`);
				expect(prompt, plotMode).toContain(`## ${reviewerOutputHeader()}`);
				expect(prompt, plotMode).toContain(`## ${directorNotesHeader()}`);
				expect(prompt, plotMode).toContain(`# ${actPlotHeader()}`);
				expect(prompt, plotMode).toContain(`# ${actSummaryHeader()}`);
				expect(prompt, plotMode).toContain(currentSceneSnippet);
				expect(prompt, plotMode).toContain('400');
				expect(prompt, plotMode).toContain(templateBody);
				if (plotMode === 'phaseEvent') {
					expect(prompt).toContain(expectedBoundaries);
				} else {
					expect(prompt).not.toContain(expectedBoundaries);
				}
			}
		});
	});
});
