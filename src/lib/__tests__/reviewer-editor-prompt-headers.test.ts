import { describe, it, expect, vi, beforeEach } from 'vitest';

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
import { actPlotHeader, characterProfilesHeader, upcomingScenePlotHeader } from '#lib/definitions/common-headers.ts';
import { createNarrativeOverrides } from '#lib/ai/narrative-types.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPT_FILES = {
	...import.meta.glob('../fs/*/prompts/reviewer/*.md', { eager: true, query: '?raw', import: 'default' }),
	...import.meta.glob('../fs/*/prompts/editor/*.md', { eager: true, query: '?raw', import: 'default' }),
} as Record<string, string>;

function promptFile(locale: Locale, relativePath: string): string {
	const key = `../fs/${locale}/prompts/${relativePath}`;
	const text = PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

function makeCtx(locale: Locale): PipelineRunContext {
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
			reviewerExtractionPrompt: promptFile(locale, 'reviewer/reviewer-prompt.md'),
			quickReviewerExtractionPrompt: promptFile(locale, 'reviewer/quick-reviewer-prompt.md'),
			editorExtractionPrompt: promptFile(locale, 'editor/editor-prompt.md'),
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
				plotMode: 'guidance',
				currentActPhase: null,
				actPhaseBoundaries: [],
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
			plotMode: 'guidance',
		},
		compression: { completedScenes: 7, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

async function capturePrompts(locale: Locale): Promise<Record<string, string[]>> {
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
	await runReviewerEditorPhases(makeCtx(locale), {}, trackPhase);
	return captured;
}

describe('reviewer and editor prompt headers', () => {
	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: resolves section headers in the reviewer prompt', async (locale) => {
		await loadLocaleStrings(locale);
		const captured = await capturePrompts(locale);
		const reviewer = (captured.REVIEWER ?? []).join('\n');

		expect(reviewer).not.toMatch(/\{\{\w+\}\}/);
		for (const header of [`## ${characterProfilesHeader()}`, `# ${actPlotHeader()}`, `# ${upcomingScenePlotHeader()}`]) {
			expect(reviewer).toContain(header);
		}
		expect((captured.EDITOR ?? []).join('\n')).not.toMatch(/\{\{\w+\}\}/);
	});
});
