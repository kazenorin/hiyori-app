import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

/**
 * Unlike writer-prompt-context.test.ts, this file does NOT mock `#lib/localization`: the
 * assertions here compare prompt text against the real header labels the pipeline emits, so
 * `ls()` must return real values. loadLocaleStrings() falls back to the bundled YAML when the
 * Tauri filesystem is absent (the case under vitest), which logs one warning and works.
 */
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
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { runWriterPhase, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import {
	getLocalizedActPhase,
	writerClosingSceneRules,
	writerDirectorNotesReinforcementPhrase,
	writerOpeningSceneNote,
	writerProvidedDirectorNotes,
	writerProvidedScenes,
	writerProvidedUpcomingScenePlotGuidance,
	writerProvidedUpcomingScenePlotPhaseEvent,
	writerPhaseAdvancement,
	writerReadDistantSceneToolInstruction,
	writerReadSceneToolInstruction,
	writerScenePrioritiesHeader,
	writerSkipPreviousSceneRead,
	writerTurnOfEventsReinforcementPhrase,
	phaseEventActiveReferenceHeader,
} from '#lib/definitions/pipeline-prompts.ts';
import {
	actPlotHeader,
	actSummaryHeader,
	backgroundHeader,
	characterProfilesHeader,
	directorNotesHeader,
	narrativeBodyHeader,
	playerResponseHeader,
	sceneTitleHeader,
	scenesHeader,
	storySoFarHeader,
	turnOfEventsHeader,
	upcomingScenePlotHeader,
	worldContentHeader,
} from '#lib/definitions/common-headers.ts';
import type { ToolSet } from 'ai';
import type { PhasePacing } from '#lib/ai/act-phase-pacing.ts';
import type { EndingAlignmentEntry } from '#lib/ai/ending-alignment-scoring.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const ROLE_HEADING: Record<Locale, string> = { en: '# Your Role', 'zh-Hant-HK': '# 你的角色' };

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

/**
 * Mirrors how src/lib/fs/prompts.ts bundles the assets (eager `?raw` glob), so the test reads the
 * exact text that ships. The exported PromptLoader interface only exposes async load methods, and
 * LocalizedPromptFile.getDefaultContent is private to createLoader, so the glob is the synchronous
 * route to the bundled content.
 */
const WRITER_PROMPT_FILES = import.meta.glob('../fs/*/prompts/writer/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const GENERAL_INSTRUCTIONS_FILES = import.meta.glob('../fs/*/prompts/general-instructions.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const CHARACTER_NAMING_RULES_FILES = import.meta.glob('../fs/*/prompts/character/character-naming-rules.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function promptFile(locale: Locale, name: string): string {
	const key = `../fs/${locale}/prompts/writer/${name}.md`;
	const text = WRITER_PROMPT_FILES[key];
	if (text === undefined) throw new Error(`bundled writer prompt not found: ${key}`);
	return text;
}

function generalInstructions(locale: Locale): string {
	const key = `../fs/${locale}/prompts/general-instructions.md`;
	const text = GENERAL_INSTRUCTIONS_FILES[key];
	if (text === undefined) throw new Error(`bundled general instructions not found: ${key}`);
	return text;
}

function characterNamingRules(locale: Locale): string {
	const key = `../fs/${locale}/prompts/character/character-naming-rules.md`;
	const text = CHARACTER_NAMING_RULES_FILES[key];
	if (text === undefined) throw new Error(`bundled character naming rules not found: ${key}`);
	return text;
}

/** Real bundled prompt text, with no AppData or filesystem dependency. */
function writerPrompts(locale: Locale) {
	return {
		writerRole: promptFile(locale, 'writer-role'),
		characterNamingRules: characterNamingRules(locale),
		guidanceWriterExtractionPrompt: promptFile(locale, 'guidance-writer-extraction-prompt'),
		phaseEventWriterExtractionPrompt: promptFile(locale, 'phase-event-writer-extraction-prompt'),
		epilogueWriterExtractionPrompt: promptFile(locale, 'epilogue-writer-extraction-prompt'),
		reliveReconciliationPrompt: promptFile(locale, 'relive-reconciliation-prompt'),
		writerOutputTemplate: promptFile(locale, 'writer-output-template'),
	};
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

function countOccurrences(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

interface RenderOptions {
	locale: Locale;
	plotMode: 'guidance' | 'phaseEvent';
	currentActPhase?: ActPhase | null;
	phasePacing?: PhasePacing | null;
	endingAlignmentEntries?: EndingAlignmentEntry[] | null;
	tools?: ToolSet;
	epilogueEndingType?: string;
	summarizationPoint?: number;
	previousTurnOfEvents?: string;
	directorNotes?: string;
	completedScenes?: number;
	currentScene?: string;
	upcomingScenePlot?: string;
	actNumber?: number;
}

function makeCtx(opts: RenderOptions): PipelineRunContext {
	const completedScenes = opts.completedScenes ?? 7;
	const currentScene = opts.currentScene ?? '8';
	const upcomingScenePlot = 'upcomingScenePlot' in opts ? opts.upcomingScenePlot : completedScenes > 0 ? 'previous plot' : undefined;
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
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: '',
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt: '',
			...writerPrompts(opts.locale),
		},
		effectiveTargetWordCount: '400',
		currentScene,
		completedScenes,
		directorNotes: opts.directorNotes ?? '',
		skipReviewerEditor: false,
		previousTurnOfEvents: opts.previousTurnOfEvents,
		previousScenePlot: 'previous plot',
		tools: opts.tools,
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
				currentActPhase: opts.currentActPhase ?? null,
				actPhaseBoundaries: [],
				lastPlotGeneration: null,
				actNumber,
				phasePacing: opts.phasePacing ?? null,
				endingAlignmentEntries: opts.endingAlignmentEntries,
				currentScene: Number(currentScene),
			} as ActLineContext,
		},
		assistant: { messageId: 'msg-1', messageSequence: 1 },
		narrativeOverrides: createNarrativeOverrides(),
		context: {
			worldContent: '',
			actPlot: '',
			previousActSummaries: [],
			summarizationPoint: opts.summarizationPoint ?? 0,
			characterProfiles: [],
			actSummaryAtSP: '',
			scenesSections: [],
			upcomingScenePlot,
			plotMode: opts.plotMode,
		},
		compression: { completedScenes, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

/**
 * Render the real writer tail by driving runWriterPhase with the real bundled prompt files
 * injected. Mirrors renderWriterMessages() in writer-prompt-context.test.ts, but returns only
 * the extraction-prompt message rather than every message joined.
 */
async function renderTail(opts: RenderOptions): Promise<string> {
	let rendered: { content: string }[] = [];
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		rendered = params.messages as { content: string }[];
		return {
			state: { ...state } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	await runWriterPhase(makeCtx(opts), {}, trackPhase, opts.epilogueEndingType);
	// With worldContent/actPlot/scenes/profiles all empty the shared prefix contributes no
	// messages, so the tail is the extraction prompt plus a Director's Notes message when set.
	const tail = rendered.map((m) => m.content).find((c) => c.includes(ROLE_HEADING[opts.locale]));
	if (tail === undefined) throw new Error('extraction prompt not found in writer messages');
	return tail;
}

async function withLocale<T>(locale: Locale, fn: () => Promise<T>): Promise<T> {
	await loadLocaleStrings(locale);
	try {
		return await fn();
	} finally {
		await loadLocaleStrings('en');
	}
}

describe('writer prompt assembly', () => {
	beforeAll(async () => {
		await loadLocaleStrings('en');
	});

	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: every prompt file resolves to non-empty bundled content', (locale) => {
		for (const [name, text] of Object.entries(writerPrompts(locale))) {
			expect(text.trim().length, name).toBeGreaterThan(0);
		}
	});

	it('en and zh prompt files have the same heading shape', () => {
		// Structural parity: same heading count and same levels, compared positionally.
		const en = writerPrompts('en');
		const zh = writerPrompts('zh-Hant-HK');
		for (const key of Object.keys(en) as (keyof typeof en)[]) {
			const enLevels = headingsOutsideFences(en[key]).map((h) => h.match(/^#+/)![0]);
			const zhLevels = headingsOutsideFences(zh[key]).map((h) => h.match(/^#+/)![0]);
			expect(zhLevels, key).toEqual(enLevels);
		}
	});

	/**
	 * General instructions broaden character consistency beyond NPCs while allowing organic
	 * growth; writer-role is the single authoritative home for Writer character fidelity,
	 * voice-as-cadence guidance, anti-caricature, protagonist precedence, and `character-details`
	 * lookup. Extraction prompts keep `Grounding check` purely factual, with only the phase-event
	 * loop-breaking bullet carrying a local in-character guard.
	 */
	it.each(LOCALES)(
		'%s: general instructions and writer prompts enforce character fidelity while allowing organic growth',
		async (locale) => {
			const general = generalInstructions(locale);
			const prompts = writerPrompts(locale);
			const role = prompts.writerRole;

			const generalLabel = locale === 'en' ? 'Character Consistency:' : '角色一致性:';
			const npcOnlyLabel = locale === 'en' ? 'Reactive NPCs' : '反應性 NPC';
			const generalChecks =
				locale === 'en'
					? ['personality', 'voice', 'goals', 'relationships', 'develop characters organically']
					: ['性格', '語氣', '目標', '關係', '自然成長與轉變'];
			expect(general).toContain(generalLabel);
			expect(general).not.toContain(npcOnlyLabel);
			for (const snippet of generalChecks) {
				expect(general, `general instructions: ${snippet}`).toContain(snippet);
			}

			const roleChecks =
				locale === 'en'
					? [
							'`character-details`',
							'`Other Characters`',
							'**Character Fidelity:**',
							'`## {{characterProfilesHeader}}`',
							'`Logline`',
							'`Traits`',
							'`Voice`',
							'`Goal`',
							'`Relationships`',
							'`State`',
							'rather than a line to repeat',
							'caricature',
							'compliant plot devices',
							'`### {{playerResponseHeader}}`',
							'starting point, not a rigid cage',
						]
					: [
							'`character-details`',
							'`其他角色`',
							'**角色一致性:**',
							'`## {{characterProfilesHeader}}`',
							'`概述`',
							'`特質`',
							'`語氣`',
							'`目標`',
							'`關係`',
							'`狀態`',
							'而非照搬重複的台詞',
							'臉譜化刻板印象',
							'順從的劇情工具',
							'`### {{playerResponseHeader}}`',
							'起點而非僵硬牢籠',
						];
			for (const snippet of roleChecks) {
				expect(role, `writer role: ${snippet}`).toContain(snippet);
			}

			const roleHeading = locale === 'en' ? '**Character Fidelity:**' : '**角色一致性:**';
			for (const plotMode of ['guidance', 'phaseEvent'] as const) {
				const tail = await renderTail({ locale, plotMode });
				expect(countOccurrences(tail, roleHeading), plotMode).toBe(1);
				expect(tail, plotMode).toContain('`character-details`');
			}
			const epilogueTail = await renderTail({ locale, plotMode: 'guidance', epilogueEndingType: 'good' });
			expect(countOccurrences(epilogueTail, roleHeading), 'epilogue').toBe(1);

			await loadLocaleStrings(locale);
			const loopGuard = locale === 'en' ? 'Keep every beat in character:' : '每個節拍都須符合角色性格:';
			expect(ls('pipeline.phasePacing.guidance.roles.writer.review')).toContain(loopGuard);

			const loglineToken = locale === 'en' ? '`Logline`' : '`概述`';
			for (const key of ['guidanceWriterExtractionPrompt', 'phaseEventWriterExtractionPrompt', 'epilogueWriterExtractionPrompt'] as const) {
				expect(prompts[key], `${key} grounding check stays factual`).not.toContain(loglineToken);
			}
		}
	);

	it.each(LOCALES)('%s: renders a writer tail with every placeholder resolved', async (locale) => {
		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderTail({ locale, plotMode, summarizationPoint: 5 });
			expect(tail, plotMode).not.toMatch(/{{\w+}}/);
			expect(countOccurrences(tail, ROLE_HEADING[locale]), plotMode).toBe(1);
		}
	});

	it.each(LOCALES)('%s: writer prompt section headers come from locale strings', async (locale) => {
		const variants = [
			{
				key: 'guidanceWriterExtractionPrompt',
				plotMode: 'guidance',
				epilogueEndingType: undefined,
				placeholders: [
					'worldContentHeader',
					'storySoFarHeader',
					'actPlotHeader',
					'actSummaryHeader',
					'characterProfilesHeader',
					'upcomingScenePlotHeader',
				],
			},
			{
				key: 'phaseEventWriterExtractionPrompt',
				plotMode: 'phaseEvent',
				epilogueEndingType: undefined,
				placeholders: [
					'worldContentHeader',
					'storySoFarHeader',
					'actPlotHeader',
					'actSummaryHeader',
					'characterProfilesHeader',
					'playerResponseHeader',
					'upcomingScenePlotHeader',
					'phaseEventActiveReferenceHeader',
					'scenesHeader',
				],
			},
			{
				key: 'epilogueWriterExtractionPrompt',
				plotMode: 'guidance',
				epilogueEndingType: 'good',
				placeholders: [
					'worldContentHeader',
					'storySoFarHeader',
					'actPlotHeader',
					'actSummaryHeader',
					'characterProfilesHeader',
					'scenesHeader',
				],
			},
		] as const;

		for (const variant of variants) {
			const text = writerPrompts(locale)[variant.key];
			for (const placeholder of variant.placeholders) {
				expect(text, `${variant.key} ${placeholder}`).toContain(`{{${placeholder}}}`);
			}
		}

		for (const placeholder of [
			'directorNotesHeader',
			'worldContentHeader',
			'actPlotHeader',
			'actSummaryHeader',
			'characterProfilesHeader',
			'scenesHeader',
			'playerResponseHeader',
		] as const) {
			expect(writerPrompts(locale).writerRole, `writerRole ${placeholder}`).toContain(`{{${placeholder}}}`);
		}

		await withLocale(locale, async () => {
			const renderedByPlaceholder: Record<string, string> = {
				worldContentHeader: `# ${worldContentHeader()}`,
				storySoFarHeader: `# ${storySoFarHeader()}`,
				actPlotHeader: `# ${actPlotHeader()}`,
				actSummaryHeader: `# ${actSummaryHeader()}`,
				characterProfilesHeader: `## ${characterProfilesHeader()}`,
				directorNotesHeader: `## ${directorNotesHeader()}`,
				playerResponseHeader: `### ${playerResponseHeader()}`,
				upcomingScenePlotHeader: `# ${upcomingScenePlotHeader()}`,
				phaseEventActiveReferenceHeader: `# ${phaseEventActiveReferenceHeader()}`,
				scenesHeader: `# ${scenesHeader()}`,
			};
			for (const variant of variants) {
				const tail = await renderTail({
					locale,
					plotMode: variant.plotMode,
					epilogueEndingType: variant.epilogueEndingType,
					currentActPhase: variant.plotMode === 'phaseEvent' ? 'rising-action' : null,
				});
				for (const placeholder of variant.placeholders) {
					expect(tail, `${variant.key} ${placeholder}`).toContain(renderedByPlaceholder[placeholder]);
				}
				expect(tail, `${variant.key} directorNotesHeader`).toContain(renderedByPlaceholder.directorNotesHeader);
			}
		});
	});

	it.each(LOCALES)('%s: writer locale sub-prompts resolve their section-header placeholders', async (locale) => {
		await withLocale(locale, async () => {
			for (const key of [
				'openingSceneNote',
				'providedScenes',
				'providedUpcomingScenePlotGuidance',
				'providedUpcomingScenePlotPhaseEvent',
				'readSceneTool',
				'phaseAdvancement',
			]) {
				expect(ls(`pipeline.extraction.writer.${key}`), key).toMatch(/\{\{\w+Header\}\}/);
			}

			const resolved: [string, string[]][] = [
				[writerOpeningSceneNote(), [`# ${upcomingScenePlotHeader()}`]],
				[
					writerProvidedScenes(7),
					[
						`# ${scenesHeader()}`,
						`### ${sceneTitleHeader()}`,
						`### ${backgroundHeader()}`,
						`### ${narrativeBodyHeader()}`,
						`### ${turnOfEventsHeader()}`,
						`### ${playerResponseHeader()}`,
					],
				],
				[writerProvidedUpcomingScenePlotGuidance('8'), [`# ${upcomingScenePlotHeader()}`]],
				[writerProvidedUpcomingScenePlotPhaseEvent(getLocalizedActPhase('rising-action')), [`# ${upcomingScenePlotHeader()}`]],
				[writerReadSceneToolInstruction(), [`# ${scenesHeader()}`]],
				[writerPhaseAdvancement(getLocalizedActPhase('rising-action'), false), [`# ${actPlotHeader()}`]],
			];
			for (const [text, expectedHeaders] of resolved) {
				expect(text).not.toMatch(/{{\w+}}/);
				for (const header of expectedHeaders) expect(text).toContain(header);
			}
		});
	});

	/**
	 * The evidence map is the writer's addressable referent for grounding. A name the runtime
	 * never emits makes the writer confidently describe content that was never sent — the class
	 * of defect fixed in commit 1b90e50.
	 */
	it.each(LOCALES)('%s: guidance evidence map names only sections the runtime can emit', async (locale) => {
		// KNOWN LIMITATION: these allow-lists are hand-copied from common.headers.* rather than read
		// via ls(); re-check the lists whenever a common.headers.* value changes.
		const allowed =
			locale === 'en'
				? ['# World Content', '# Story So Far', '# Act Plot', '# Act Summary', '# Scenes', '# Upcoming Scene Plot', '## Character Profiles']
				: ['# 世界觀內容', '# 故事回顧', '# 章節劇情', '# 章節摘要', '# 場景', '# 下一場景劇情', '## 角色檔案'];
		const extractNamed = (text: string) => {
			const map = text
				.split('\n')
				.filter((l) => l.startsWith('- `#'))
				.join('\n');
			return [...map.matchAll(/`#{1,2} [^`]+`/g)].map((m) => m[0].slice(1, -1));
		};

		await withLocale(locale, async () => {
			const tail = await renderTail({ locale, plotMode: 'guidance' });
			const renderedNamed = extractNamed(tail);
			const dynamicNames = locale === 'en' ? ['# Scenes', '# Upcoming Scene Plot'] : ['# 場景', '# 下一場景劇情'];
			for (const name of dynamicNames) expect(renderedNamed, name).toContain(name);
			for (const name of renderedNamed) expect(allowed, name).toContain(name);
		});
	});

	/**
	 * The story's `# Act Plot` message states each phase's purpose story-specifically, so the
	 * writer's generic table is redundant — and it named only 4 of the 5 phases the runtime
	 * defines, with labels that did not match what {{currentActPhase}} substitutes to.
	 */
	it.each(LOCALES)('%s: phase-event prompt carries no generic phase-purpose table', (locale) => {
		const text = writerPrompts(locale).phaseEventWriterExtractionPrompt;
		expect(text).not.toContain(locale === 'en' ? 'Phase Core Purposes' : '階段核心目的參考');
		expect(text).not.toMatch(/^\|/m);
	});

	/**
	 * writerRole and one variant are concatenated into a single message, so a section present in
	 * both is paid for twice. The role's copy of the cast rules is the stricter one ("ALWAYS use
	 * names from the tool / DO NOT invent"); the variant copies were weaker *and* later in the
	 * message, where recency favours them.
	 */
	it.each(LOCALES)('%s: character-introduction rules appear exactly once in the assembled prompt', async (locale) => {
		const heading = locale === 'en' ? '### Character Naming' : '### 角色命名';
		const placeholderLabel = locale === 'en' ? 'The Masked Courier' : '蒙面信使';
		const bannedPlaceholder = locale === 'en' ? '"Unknown"' : '「不明」';
		expect(writerPrompts(locale).writerRole).toContain('{{characterNamingRules}}');
		expect(characterNamingRules(locale)).not.toMatch(/^#/m);
		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderTail({ locale, plotMode });
			expect(countOccurrences(tail, heading), plotMode).toBe(1);
			expect(countOccurrences(tail, 'suggest-character-name'), plotMode).toBe(1);
			expect(countOccurrences(tail, 'introduce-character'), plotMode).toBe(1);
			expect(tail, plotMode).toContain(placeholderLabel);
			expect(tail, plotMode).toContain(bannedPlaceholder);
			expect(tail, plotMode).not.toContain('{{characterNamingRules}}');
		}
	});

	/**
	 * Every retrieval tool belongs to the role's single tool list, gated by scene/act availability
	 * and bound tools; the variants keep only the conditional `{{skipPreviousSceneRead}}` caveat.
	 */
	it.each(LOCALES)('%s: retrieval-tool guidance has one home and gates scene tools by act and opening scene', async (locale) => {
		const role = writerPrompts(locale).writerRole;
		expect(role).toContain('{{readSceneToolInstruction}}');
		expect(role).toContain('{{readDistantSceneToolInstruction}}');
		for (const variant of ['guidanceWriterExtractionPrompt', 'phaseEventWriterExtractionPrompt'] as const) {
			expect(writerPrompts(locale)[variant]).not.toContain('read-distant-scene');
			expect(writerPrompts(locale)[variant]).not.toContain('{{readSceneToolInstruction}}');
			expect(writerPrompts(locale)[variant]).not.toContain('{{readDistantSceneToolInstruction}}');
		}

		await withLocale(locale, async () => {
			const readSceneLine = writerReadSceneToolInstruction();
			const readDistantLine = writerReadDistantSceneToolInstruction();
			const stubTool = {} as ToolSet[string];

			// Act 1 opening scene: no prior scenes in this act and no prior acts.
			const act1Opening = await renderTail({ locale, plotMode: 'phaseEvent', actNumber: 1, completedScenes: 0, currentScene: '1' });
			expect(act1Opening).not.toContain(readSceneLine);
			expect(act1Opening).not.toContain(readDistantLine);

			// Act 1 continuing scene: read-scene applies, read-distant-scene stays omitted.
			const act1Continuing = await renderTail({ locale, plotMode: 'guidance', actNumber: 1, completedScenes: 7, currentScene: '8' });
			expect(act1Continuing).toContain(readSceneLine);
			expect(act1Continuing).not.toContain(readDistantLine);

			// Act 2 opening scene: no prior scenes in this act yet, but prior acts exist.
			const act2Opening = await renderTail({ locale, plotMode: 'phaseEvent', actNumber: 2, completedScenes: 0, currentScene: '1' });
			expect(act2Opening).not.toContain(readSceneLine);
			expect(act2Opening).toContain(readDistantLine);

			// Act 2 continuing scene: both retrieval tools apply.
			const act2Continuing = await renderTail({ locale, plotMode: 'guidance', actNumber: 2, completedScenes: 3, currentScene: '4' });
			expect(act2Continuing).toContain(readSceneLine);
			expect(act2Continuing).toContain(readDistantLine);

			// Explicit ctx.tools gates both lines when bound tools are provided.
			const noSceneTools = await renderTail({
				locale,
				plotMode: 'guidance',
				actNumber: 2,
				completedScenes: 3,
				currentScene: '4',
				tools: {},
			});
			expect(noSceneTools).not.toContain(readSceneLine);
			expect(noSceneTools).not.toContain(readDistantLine);

			const distantOnly = await renderTail({
				locale,
				plotMode: 'guidance',
				actNumber: 1,
				completedScenes: 3,
				currentScene: '4',
				tools: { 'read-distant-scene': stubTool },
			});
			expect(distantOnly).not.toContain(readSceneLine);
			expect(distantOnly).toContain(readDistantLine);
		});
	});

	it.each(LOCALES)('%s: writer-role deduplicates evaluate-risk and CG rules and stays accurate across plot modes', (locale) => {
		const role = writerPrompts(locale).writerRole;
		expect(countOccurrences(role, 'evaluate-risk')).toBe(1);
		expect(role).toContain(locale === 'en' ? '**before writing any scene text**' : '**撰寫任何場景文字之前**');
		expect(role).not.toContain(locale === 'en' ? 'pacing decisions' : '節奏決定');

		const writingRulesHeading = locale === 'en' ? '## Writing Rules' : '## 寫作規則';
		const writingRulesSection = role.slice(role.indexOf(writingRulesHeading));
		expect(writingRulesSection).not.toContain('CG');
		expect(writingRulesSection).not.toContain('evaluate-risk');
	});

	/**
	 * The field guidance moves to the always-present role (one authoring site for all three
	 * variants) while each variant keeps `## Output Format` — the mandate plus the fenced template —
	 * last, because that is the position nearest generation. Distinct heading names keep the two
	 * concerns from colliding in one message.
	 */
	it.each(LOCALES)('%s: output field guidance appears exactly once, in the role', async (locale) => {
		const fields = locale === 'en' ? '## Output Fields' : '## 輸出欄位';
		const format = locale === 'en' ? '## Output Format' : '## 輸出格式';
		const cgLine = locale === 'en' ? 'Visual Novel style artwork description' : '視覺小說風格的插圖描述';
		expect(countOccurrences(writerPrompts(locale).writerRole, fields)).toBe(1);
		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderTail({ locale, plotMode });
			expect(countOccurrences(tail, fields), plotMode).toBe(1);
			expect(countOccurrences(tail, format), plotMode).toBe(1);
			expect(countOccurrences(tail, cgLine), plotMode).toBe(1);
			expect(tail.trimEnd().endsWith('```'), plotMode).toBe(true);
		}
	});

	/**
	 * The Director's Notes reinforcement is "absolute priority" per the role's first rule, yet it
	 * used to render as an indented sub-bullet of a *tool instruction* line. One named slot, right
	 * after the evidence map, gives all three priorities coherent salience.
	 */
	it.each(LOCALES)('%s: priority block sits after the evidence map and before the output format', async (locale) => {
		// Derived from ls(), not hardcoded: the header is the one heading in this block that the
		// pipeline injects at runtime, so it follows whichever locale the test environment loaded.
		const heading = `## ${writerScenePrioritiesHeader()}`;
		const profiles = locale === 'en' ? '## Character Profiles' : '## 角色檔案';
		const format = locale === 'en' ? '## Output Format' : '## 輸出格式';
		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderTail({
				locale,
				plotMode,
				directorNotes: 'Keep the ending bleak.',
				previousTurnOfEvents: 'The bridge collapsed behind them.',
			});
			const at = tail.indexOf(heading);
			expect(at, plotMode).toBeGreaterThan(tail.indexOf(profiles));
			expect(tail.indexOf(format), plotMode).toBeGreaterThan(at);
			// Assert the phrase CONTENT arrives, not a line count: the block sits in the middle of a
			// long prompt, so slicing heading-to-Output-Format and counting non-blank lines would pass
			// even if the block were empty. Expected strings come from ls() so they cannot drift from
			// the YAML the way a hard-coded literal would.
			const directorPhrase = writerDirectorNotesReinforcementPhrase().trim();
			expect(tail, `${plotMode} director's-notes phrase`).toContain(directorPhrase);
			expect(tail, `${plotMode} turn-of-events phrase`).toContain(writerTurnOfEventsReinforcementPhrase().trim());
			const phraseAt = tail.indexOf(directorPhrase);
			expect(phraseAt, plotMode).toBeGreaterThan(at);
			expect(phraseAt, plotMode).toBeLessThan(tail.indexOf(format, at));
		}
	});

	/**
	 * substituteToolsLine removes the whole placeholder line when the value is empty, satisfying the
	 * project convention that an empty templated value leaves no orphan line behind. Whitespace-only
	 * lines are the failure mode; genuinely empty lines are acceptable.
	 *
	 * Phase-event mode only: resolveActEndInstruction returns the end-of-act instruction
	 * unconditionally in guidance mode, so "no priority applies" is unreachable there.
	 */
	it.each(LOCALES)('%s: nothing is left behind when no priority applies', async (locale) => {
		const tail = await renderTail({ locale, plotMode: 'phaseEvent' });
		expect(tail).not.toContain(writerScenePrioritiesHeader());
		expect(tail).not.toMatch(/{{\w+}}/);
		expect(tail).not.toMatch(/^[ \t]+$/m);
	});

	/**
	 * The epilogue's evidence map must still name Character Profiles, since the role's grounding
	 * bullet defers to each task's own section enumeration.
	 */
	it.each(LOCALES)('%s: epilogue evidence map covers Character Profiles', async (locale) => {
		await withLocale(locale, async () => {
			const tail = await renderTail({ locale, plotMode: 'guidance', epilogueEndingType: 'good' });
			expect(tail).toContain(`- \`## ${characterProfilesHeader()}\``);
			// upcomingScenePlot is undefined for the epilogue, so the map must not claim it.
			expect(tail).not.toContain(upcomingScenePlotHeader());
			expect(tail.split('\n').filter((l) => l.startsWith('- `#')).length).toBeGreaterThanOrEqual(3);
		});
	});

	it.each(LOCALES)('%s: role grounding bullet defers to the task enumeration', (locale) => {
		const role = writerPrompts(locale).writerRole;
		const prefix = locale === 'en' ? '- **Grounding:**' : '- **根據脈絡:**';
		const grounding = role.split('\n').find((l) => l.startsWith(prefix));
		expect(grounding, 'grounding bullet').toBeDefined();
		expect(grounding).not.toContain(locale === 'en' ? 'World Content' : '世界觀內容');
	});

	/** The epilogue gained five placeholders with its evidence map, so it needs render coverage too. */
	it.each(LOCALES)('%s: epilogue tail resolves every placeholder', async (locale) => {
		const tail = await renderTail({ locale, plotMode: 'guidance', epilogueEndingType: 'bittersweet', summarizationPoint: 5 });
		expect(tail).not.toMatch(/{{\w+}}/);
		expect(countOccurrences(tail, ROLE_HEADING[locale])).toBe(1);
		expect(tail).toContain('bittersweet');
		expect(tail).not.toMatch(/^[ \t]+$/m);
	});

	/**
	 * Ordinary playable scenes must end decision-ready (unresolved move, no forced cliffhanger, no
	 * choice list — GM creates options), while explicitly yielding to act-closing scenes,
	 * epilogues, and Director's Notes.
	 */
	it.each(LOCALES)('%s: assembled normal scenes include the decision-ready ending rule and its exceptions', async (locale) => {
		const heading = locale === 'en' ? '## Scene Endings' : '## 場景結尾';
		const decisionPhrase = locale === 'en' ? 'decision-ready' : '可供決策的節點';
		const gmPhrase = locale === 'en' ? 'Game Master' : 'GM';
		const exceptionPhrase = locale === 'en' ? 'act-closing scene, an epilogue' : '章節收尾場景、尾聲';
		for (const plotMode of ['guidance', 'phaseEvent'] as const) {
			const tail = await renderTail({
				locale,
				plotMode,
				currentActPhase: plotMode === 'phaseEvent' ? 'rising-action' : null,
			});
			expect(countOccurrences(tail, heading), plotMode).toBe(1);
			expect(tail, plotMode).toContain(decisionPhrase);
			expect(tail, plotMode).toContain(gmPhrase);
			expect(tail, plotMode).toContain(exceptionPhrase);
		}
	});

	/**
	 * Preserves both act-closing finality paths (guidance unconditionally, phaseEvent from
	 * falling-action onward) and keeps early phase-event scenes free of act-closing rules.
	 */
	it.each(LOCALES)('%s: act-closing and epilogue prompts retain closure and no-cliffhanger rules', async (locale) => {
		const closingRuleSnippet = writerClosingSceneRules().split('\n')[0].trim();

		const guidanceTail = await renderTail({ locale, plotMode: 'guidance' });
		expect(guidanceTail).toContain('`end-act`');
		expect(guidanceTail).toContain(closingRuleSnippet);

		const earlyPhaseTail = await renderTail({ locale, plotMode: 'phaseEvent', currentActPhase: 'introduction' });
		expect(earlyPhaseTail).not.toContain('`end-act`');
		expect(earlyPhaseTail).not.toContain(closingRuleSnippet);

		for (const endPhase of ['falling-action', 'resolution'] as const) {
			const latePhaseTail = await renderTail({ locale, plotMode: 'phaseEvent', currentActPhase: endPhase });
			expect(latePhaseTail, endPhase).toContain('`end-act`');
			expect(latePhaseTail, endPhase).toContain(closingRuleSnippet);
		}

		const epilogueTail = await renderTail({ locale, plotMode: 'guidance', epilogueEndingType: 'good' });
		const epilogueNoCliffhanger =
			locale === 'en' ? 'Do NOT introduce new conflicts, plot threads, or cliffhangers.' : '請勿引入新的衝突、劇情線索或懸念。';
		expect(epilogueTail).toContain(epilogueNoCliffhanger);
		expect(epilogueTail).not.toContain('`end-act`');
		expect(epilogueTail).not.toContain('`advance-phase`');
	});

	/**
	 * Phase-event writer scenes must connect the player's chosen response back to the planner's
	 * event contract (`Trigger` / `Prerequisite` / `Outcome`), fall back cleanly when no plan
	 * exists, and gate phase advancement vs. act conclusion according to phase and tool binding.
	 */
	it.each(LOCALES)('%s: phase-event prompt handles event contract, no-plan fallback, and act-closing choice', async (locale) => {
		await withLocale(locale, async () => {
			const risingTail = await renderTail({ locale, plotMode: 'phaseEvent', currentActPhase: 'rising-action' });
			const requiredSnippets =
				locale === 'en'
					? [
							'## Phase Events',
							'### Player Response',
							'`Trigger`',
							'`Prerequisite`',
							'`Outcome`',
							'`Ending Alignment`',
							'`read-phase-event`',
							'`update-phase-event-status`',
							'**before writing any scene text**',
							'1. **Active event:**',
							'2. **Triggered event:**',
							'3. **Otherwise:**',
							'unfulfilled intent, not canon',
							'### Phase Advancement',
						]
					: [
							'## 階段事件',
							'### 玩家回應',
							'`觸發條件`',
							'`前置條件`',
							'`結果`',
							'`結局傾向`',
							'`read-phase-event`',
							'`update-phase-event-status`',
							'**撰寫任何場景文字之前**',
							'1. **進行中的事件:**',
							'2. **已觸發的事件:**',
							'3. **其他情況:**',
							'尚未實現的意圖，並非正史',
							'### 階段推進',
						];

			for (const snippet of requiredSnippets) {
				expect(risingTail, snippet).toContain(snippet);
			}
			const concludeClause = locale === 'en' ? 'choose to conclude the act' : '決定結束本章節';
			const conclusionHeading = locale === 'en' ? '### Act Conclusion' : '### 章節收尾';
			expect(risingTail).not.toContain(concludeClause);
			expect(risingTail).not.toContain(conclusionHeading);

			const fallingTail = await renderTail({ locale, plotMode: 'phaseEvent', currentActPhase: 'falling-action' });
			expect(fallingTail).toContain(locale === 'en' ? '### Phase Advancement' : '### 階段推進');
			expect(fallingTail).toContain(concludeClause);
			expect(fallingTail).toContain(conclusionHeading);
			expect(fallingTail).toContain(locale === 'en' ? '**before writing any scene text**' : '在撰寫任何場景文字之前');
			expect(fallingTail).not.toContain(`## ${writerScenePrioritiesHeader()}`);
		});
	});

	it.each(LOCALES)('%s: phase advancement is omitted when unavailable and replaced by Act Conclusion in resolution', async (locale) => {
		await withLocale(locale, async () => {
			const advancementHeading = locale === 'en' ? '### Phase Advancement' : '### 階段推進';
			const conclusionHeading = locale === 'en' ? '### Act Conclusion' : '### 章節收尾';
			const pacingHeading = `### ${ls('pipeline.phasePacing.heading')}`;
			const alignmentHeading = `### ${ls('pipeline.endingAlignment.heading')}`;
			const stubTool = {} as ToolSet[string];

			// Resolution: omits Phase Advancement and places Act Conclusion after Phase Pacing and Ending Alignment.
			const resolutionTail = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'resolution',
				phasePacing: { phase: 'resolution', referenceScenes: 4, scenesInPhase: 2, overBy: 0, graceScenes: 2, status: 'within' },
				endingAlignmentEntries: [{ alignment: 'good', points: 2, actPhase: 'climax', transitionKind: 'resolving' }],
			});
			expect(resolutionTail).not.toContain(advancementHeading);
			expect(resolutionTail).not.toContain('`advance-phase`');
			expect(resolutionTail).toContain(conclusionHeading);
			expect(resolutionTail).toContain('`end-act`');
			expect(resolutionTail).not.toContain(`## ${writerScenePrioritiesHeader()}`);
			expect(resolutionTail).not.toMatch(/\n{3,}/);
			expect(resolutionTail.indexOf(alignmentHeading)).toBeGreaterThan(resolutionTail.indexOf(pacingHeading));
			expect(resolutionTail.indexOf(conclusionHeading)).toBeGreaterThan(resolutionTail.indexOf(alignmentHeading));

			// Falling action: context (Pacing, Ending Alignment) precedes Act Conclusion, which precedes Phase Advancement.
			const fallingTail = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'falling-action',
				phasePacing: { phase: 'falling-action', referenceScenes: 6, scenesInPhase: 4, overBy: 0, graceScenes: 2, status: 'within' },
				endingAlignmentEntries: [{ alignment: 'good', points: 2, actPhase: 'climax', transitionKind: 'resolving' }],
			});
			expect(fallingTail.indexOf(alignmentHeading)).toBeGreaterThan(fallingTail.indexOf(pacingHeading));
			expect(fallingTail.indexOf(conclusionHeading)).toBeGreaterThan(fallingTail.indexOf(alignmentHeading));
			expect(fallingTail.indexOf(advancementHeading)).toBeGreaterThan(fallingTail.indexOf(conclusionHeading));

			// Early phase below 0.5x threshold: omits both Phase Advancement and Act Conclusion.
			const earlyBlockedTail = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'rising-action',
				phasePacing: { phase: 'rising-action', referenceScenes: 12, scenesInPhase: 2, overBy: 0, graceScenes: 3, status: 'within' },
			});
			expect(earlyBlockedTail).not.toContain(advancementHeading);
			expect(earlyBlockedTail).not.toContain(conclusionHeading);
			expect(earlyBlockedTail).not.toMatch(/\n{3,}/);

			// Eligible turn (scenesInPhase >= threshold): includes Phase Advancement with localized currentActPhase after Ending Alignment.
			const eligibleTail = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'rising-action',
				phasePacing: { phase: 'rising-action', referenceScenes: 12, scenesInPhase: 6, overBy: 0, graceScenes: 3, status: 'within' },
				endingAlignmentEntries: [{ alignment: 'good', points: 1, actPhase: 'rising-action', transitionKind: 'resolving' }],
			});
			expect(eligibleTail).toContain(advancementHeading);
			expect(eligibleTail).toContain(getLocalizedActPhase('rising-action'));
			expect(eligibleTail.indexOf(alignmentHeading)).toBeGreaterThan(eligibleTail.indexOf(pacingHeading));
			expect(eligibleTail.indexOf(advancementHeading)).toBeGreaterThan(eligibleTail.indexOf(alignmentHeading));

			// Explicit ctx.tools gates both sections.
			const withoutAdvanceTool = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'rising-action',
				tools: { 'end-act': stubTool },
			});
			expect(withoutAdvanceTool).not.toContain(advancementHeading);

			const withAdvanceTool = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'rising-action',
				phasePacing: { phase: 'rising-action', referenceScenes: 12, scenesInPhase: 1, overBy: 0, graceScenes: 3, status: 'within' },
				tools: { 'advance-phase': stubTool },
			});
			expect(withAdvanceTool).toContain(advancementHeading);

			const withoutEndActTool = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				currentActPhase: 'resolution',
				tools: {},
			});
			expect(withoutEndActTool).not.toContain(conclusionHeading);
			expect(withoutEndActTool).not.toContain('`end-act`');

			// Guidance and epilogue never emit Phase Advancement or Act Conclusion headings.
			const guidanceTail = await renderTail({ locale, plotMode: 'guidance' });
			expect(guidanceTail).not.toContain(advancementHeading);
			expect(guidanceTail).not.toContain(conclusionHeading);
			expect(guidanceTail).toContain(`## ${writerScenePrioritiesHeader()}`);

			const epilogueTail = await renderTail({ locale, plotMode: 'guidance', epilogueEndingType: 'good' });
			expect(epilogueTail).not.toContain(advancementHeading);
			expect(epilogueTail).not.toContain(conclusionHeading);
		});
	});

	it.each(LOCALES)('%s: opening scene omits prior-scene context and resolves every placeholder', async (locale) => {
		await withLocale(locale, async () => {
			const openingNote = writerOpeningSceneNote();
			const scenesBullet = locale === 'en' ? '- `# Scenes`' : '- `# 場景`';
			const plotBullet = locale === 'en' ? '- `# Upcoming Scene Plot`' : '- `# 下一場景劇情`';
			for (const plotMode of ['guidance', 'phaseEvent'] as const) {
				const tail = await renderTail({
					locale,
					plotMode,
					completedScenes: 0,
					currentScene: '1',
					upcomingScenePlot: undefined,
					currentActPhase: plotMode === 'phaseEvent' ? 'introduction' : null,
				});
				expect(tail, plotMode).not.toContain('Scene 0');
				expect(tail, plotMode).not.toContain('場景 0');
				expect(tail, plotMode).toContain(openingNote);
				expect(tail, plotMode).not.toContain(scenesBullet);
				expect(tail, plotMode).not.toContain(plotBullet);
				expect(tail, plotMode).not.toContain(writerSkipPreviousSceneRead(0));
				expect(tail, plotMode).not.toMatch(/{{\w+}}/);
				expect(tail, plotMode).not.toMatch(/^[ \t]+$/m);
				expect(tail, plotMode).not.toMatch(/\n{3,}/);
			}
		});
	});

	it.each(LOCALES)('%s: opening scene with Director Notes composes cleanly (Scene 1 regeneration)', async (locale) => {
		await withLocale(locale, async () => {
			const openingNote = writerOpeningSceneNote();
			const directorMapItem = writerProvidedDirectorNotes().trim();
			const directorPhrase = writerDirectorNotesReinforcementPhrase().trim();
			for (const plotMode of ['guidance', 'phaseEvent'] as const) {
				const tail = await renderTail({
					locale,
					plotMode,
					completedScenes: 0,
					currentScene: '1',
					upcomingScenePlot: undefined,
					directorNotes: 'Start in medias res during the storm.',
					currentActPhase: plotMode === 'phaseEvent' ? 'introduction' : null,
				});
				expect(tail, plotMode).toContain(openingNote);
				expect(tail, plotMode).toContain(directorMapItem);
				expect(tail, plotMode).toContain(`## ${writerScenePrioritiesHeader()}`);
				expect(tail, plotMode).toContain(directorPhrase);
				expect(tail, plotMode).not.toContain('Scene 0');
				expect(tail, plotMode).not.toContain('場景 0');
				expect(tail, plotMode).not.toMatch(/{{\w+}}/);
				expect(tail, plotMode).not.toMatch(/^[ \t]+$/m);
				expect(tail, plotMode).not.toMatch(/\n{3,}/);
			}
		});
	});

	it.each(LOCALES)('%s: continuing scene with an Upcoming Scene Plot includes the localized plot bullet', async (locale) => {
		await withLocale(locale, async () => {
			const guidanceTail = await renderTail({
				locale,
				plotMode: 'guidance',
				completedScenes: 7,
				currentScene: '8',
				upcomingScenePlot: '## Beat\nConfront the informant.',
			});
			expect(guidanceTail).toContain(writerProvidedUpcomingScenePlotGuidance('8'));
			expect(guidanceTail).toContain(writerProvidedScenes(7));
			expect(guidanceTail).toContain(writerSkipPreviousSceneRead(7));
			expect(guidanceTail).not.toContain(writerOpeningSceneNote());

			const phaseEventTail = await renderTail({
				locale,
				plotMode: 'phaseEvent',
				completedScenes: 7,
				currentScene: '8',
				upcomingScenePlot: '## Standalone Events\n- Event: Ambush',
				currentActPhase: 'rising-action',
			});
			expect(phaseEventTail).toContain(writerProvidedUpcomingScenePlotPhaseEvent(getLocalizedActPhase('rising-action')));
			expect(phaseEventTail).toContain(writerProvidedScenes(7));
			expect(phaseEventTail).toContain(writerSkipPreviousSceneRead(7));
			expect(phaseEventTail).not.toContain(writerOpeningSceneNote());
		});
	});

	it('preserves {{previousScene}} substitution and collapses CRLF blank lines in custom prompts', async () => {
		const ctx = makeCtx({ locale: 'en', plotMode: 'guidance', completedScenes: 4, currentScene: '5' });
		ctx.prompts.guidanceWriterExtractionPrompt =
			'Continue from Scene {{previousScene}}.\r\n\r\n{{openingSceneNote}}\r\n\r\n{{scenePriorities}}\r\n\r\nWrite Scene {{currentScene}}.';
		let tail = '';
		executeStreamingPhaseMock.mockImplementation(async (params, state) => {
			tail = params.messages[params.messages.length - 1].content;
			return {
				state: { ...state } as PipelineState,
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});
		const trackPhase: TrackPhase = (_phaseName, result) => result.state;
		await runWriterPhase(ctx, {}, trackPhase);

		expect(tail).toContain('Continue from Scene 4.');
		expect(tail).toContain('Write Scene 5.');
		expect(tail).not.toMatch(/{{\w+}}/);
		expect(tail).not.toMatch(/(?:\r?\n){3,}/);
	});

	it.each(LOCALES)('%s: continuing scene without an Upcoming Scene Plot keeps scene context only', async (locale) => {
		await withLocale(locale, async () => {
			const scenesBullet = writerProvidedScenes(7);
			const skipCaveat = writerSkipPreviousSceneRead(7);
			const openingNote = writerOpeningSceneNote();
			const plotBullet = locale === 'en' ? '- `# Upcoming Scene Plot`' : '- `# 下一場景劇情`';
			for (const plotMode of ['guidance', 'phaseEvent'] as const) {
				const tail = await renderTail({
					locale,
					plotMode,
					completedScenes: 7,
					currentScene: '8',
					upcomingScenePlot: undefined,
					currentActPhase: plotMode === 'phaseEvent' ? 'rising-action' : null,
				});
				expect(tail, plotMode).toContain(scenesBullet);
				expect(tail, plotMode).toContain(skipCaveat);
				expect(tail, plotMode).not.toContain(openingNote);
				expect(tail, plotMode).not.toContain(plotBullet);
				expect(tail, plotMode).not.toMatch(/{{\w+}}/);
				expect(tail, plotMode).not.toMatch(/^[ \t]+$/m);
				expect(tail, plotMode).not.toMatch(/\n{3,}/);
			}
		});
	});
});
