import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';

const { mockGenerateText, mockGetMainProviderConfig, mockIsReviewerEnabled, mockCreateModel, mockPremisesMessages, mockLoaders } =
	vi.hoisted(() => {
		const makeLoader = () => ({ loadByStory: vi.fn(), loadDefault: vi.fn() });
		return {
			mockGenerateText: vi.fn(),
			mockGetMainProviderConfig: vi.fn(),
			mockIsReviewerEnabled: vi.fn(),
			mockCreateModel: vi.fn(),
			mockPremisesMessages: vi.fn(),
			mockLoaders: {
				guidanceTemplate: makeLoader(),
				phaseEventTemplate: makeLoader(),
				guidanceGeneration: makeLoader(),
				phaseEventGeneration: makeLoader(),
				guidanceReviewer: makeLoader(),
				phaseEventReviewer: makeLoader(),
				system: makeLoader(),
				generalInstructions: makeLoader(),
				editor: makeLoader(),
				interviewSummary: makeLoader(),
			},
		};
	});

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));
vi.mock('ai', () => ({ generateText: mockGenerateText, isStepCount: vi.fn(() => undefined) }));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getMainProviderConfig: mockGetMainProviderConfig,
	isReviewerEnabled: mockIsReviewerEnabled,
	settings: { characterProfileImportanceThreshold: 3, characterProfileMaxIncluded: 5 },
}));
vi.mock('#lib/ai/provider/provider.ts', () => ({ createModel: mockCreateModel }));
vi.mock('#lib/fs/prompts.ts', () => ({
	actPlotEditorPromptLoader: mockLoaders.editor,
	guidanceActPlotGenerationPromptLoader: mockLoaders.guidanceGeneration,
	phaseEventActPlotGenerationPromptLoader: mockLoaders.phaseEventGeneration,
	guidanceActPlotReviewerPromptLoader: mockLoaders.guidanceReviewer,
	phaseEventActPlotReviewerPromptLoader: mockLoaders.phaseEventReviewer,
	actPlotSystemPromptLoader: mockLoaders.system,
	generalInstructionsLoader: mockLoaders.generalInstructions,
	guidanceActPlotTemplateLoader: mockLoaders.guidanceTemplate,
	phaseEventActPlotTemplateLoader: mockLoaders.phaseEventTemplate,
	interviewSummaryPromptLoader: mockLoaders.interviewSummary,
}));
vi.mock('#lib/db/act-lines.ts', () => ({
	getActLine: vi.fn(async () => null),
	getLastSceneNumber: vi.fn(async () => 1),
	getLatestActSummary: vi.fn(async () => null),
	getLatestTurnOfEvents: vi.fn(async () => null),
	getPremisesMessages: mockPremisesMessages,
}));
vi.mock('#lib/db/acts.ts', () => ({ getAct: vi.fn(async () => null), traceActLineChain: vi.fn(async () => []) }));
vi.mock('#lib/db/stories.ts', () => ({ getStory: vi.fn(async () => null) }));
vi.mock('#lib/features/act-card-generator/index.ts', () => ({
	checkActCardExists: vi.fn(async () => false),
	ensureActCard: vi.fn(async () => ({ content: '' })),
}));
vi.mock('#lib/fs/story-folders.ts', () => ({ resolveStoryFolder: vi.fn(async () => '/story') }));
vi.mock('#lib/features/character-card-generator/index.ts', () => ({
	ensureCharacterCard: vi.fn(async () => ({ content: '' })),
	loadLatestCharacterCardsForActLine: vi.fn(async () => []),
	toCharacterSummary: vi.fn((p) => p),
}));
vi.mock('#lib/db/character-profiles.ts', () => ({ getLatestProfilesByActLine: vi.fn(async () => []) }));
vi.mock('#lib/ai/act-plot/tools.ts', () => ({
	buildActPlotTools: vi.fn(() => undefined),
	filterActPlotToolsForPhase: vi.fn(() => undefined),
}));

import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import {
	acceptAsIsLabel,
	actPlotTailoredExperience,
	recommendationLabel,
	totalViolationsLabel,
} from '#lib/definitions/pipeline-prompts.ts';
import { summaryHeader } from '#lib/definitions/common-headers.ts';
import {
	resolveActPlotReviewerPromptPlaceholders,
	resolveActPlotTemplatePlaceholders,
	generateActPlot,
	type ActPlotPhase,
} from '#lib/ai/act-plot/act-plot-generator.ts';
import { reviewerAcceptsAsIs } from '#lib/ai/reviewer-output-parser.ts';
import { loadManifest } from '#lib/fs/config-manifest.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';

const REVIEWER_PROMPT_PLACEHOLDERS = '{{summary}} {{totalViolations}} {{recommendation}} {{acceptAsIs}}';

const ACT_PROMPT_MARKERS = {
	guidanceTemplate: 'GUIDANCE_TEMPLATE {{phaseBudgetsHeader}}',
	phaseEventTemplate: 'PHASE_EVENT_TEMPLATE {{phaseBudgetsHeader}}',
	guidanceGeneration: 'GUIDANCE_GEN_PROMPT act={{actNumber}}',
	phaseEventGeneration: 'PHASE_EVENT_GEN_PROMPT act={{actNumber}}',
	guidanceReviewer: `GUIDANCE_REVIEWER_PROMPT ${REVIEWER_PROMPT_PLACEHOLDERS}`,
	phaseEventReviewer: `PHASE_EVENT_REVIEWER_PROMPT ${REVIEWER_PROMPT_PLACEHOLDERS}`,
	system: 'SYSTEM general={{generalInstructions}} tailored={{tailoredExperience}}',
	generalInstructions: 'GENERAL_INSTRUCTIONS',
	editor: 'EDITOR_PROMPT',
	interviewSummary: 'INTERVIEW_SUMMARY_PROMPT',
};

const NON_ACCEPTING_REVIEW = `# Review Output

## Violations

- Rule 1 Violation: Missing section
  - Offending text: none
  - Suggested fix: add the missing section

## Summary

- Total violations: 1
- Severity: medium
- Recommendation: minor edits needed`;

interface GenerateTextCall {
	instructions?: string;
	messages: { role: string; content: unknown }[];
}

function callText(call: GenerateTextCall): string {
	return call.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
}

function expectResolvedReviewerPrompt(call: GenerateTextCall): void {
	const text = callText(call);
	expect(text).not.toMatch(/\{\{[^}]+\}\}/);
	expect(text).toContain(summaryHeader());
	expect(text).toContain(totalViolationsLabel());
	expect(text).toContain(recommendationLabel());
	expect(text).toContain(acceptAsIsLabel());
}

function makeActLine(plotMode: PlotMode) {
	return {
		id: 'line-1',
		actId: 'act-1',
		name: 'Main Line',
		isMainLine: true,
		createdAt: 0,
		plotMode,
		currentActPhase: null,
		actPhaseBoundaries: [],
		lastPlotGeneration: null,
		actNumber: 1,
		phasePacing: null,
		currentScene: null,
	} as never;
}

function setupLoaders() {
	const fixtures: [typeof mockLoaders.guidanceTemplate, string][] = [
		[mockLoaders.guidanceTemplate, ACT_PROMPT_MARKERS.guidanceTemplate],
		[mockLoaders.phaseEventTemplate, ACT_PROMPT_MARKERS.phaseEventTemplate],
		[mockLoaders.guidanceGeneration, ACT_PROMPT_MARKERS.guidanceGeneration],
		[mockLoaders.phaseEventGeneration, ACT_PROMPT_MARKERS.phaseEventGeneration],
		[mockLoaders.guidanceReviewer, ACT_PROMPT_MARKERS.guidanceReviewer],
		[mockLoaders.phaseEventReviewer, ACT_PROMPT_MARKERS.phaseEventReviewer],
		[mockLoaders.system, ACT_PROMPT_MARKERS.system],
		[mockLoaders.generalInstructions, ACT_PROMPT_MARKERS.generalInstructions],
		[mockLoaders.editor, ACT_PROMPT_MARKERS.editor],
		[mockLoaders.interviewSummary, ACT_PROMPT_MARKERS.interviewSummary],
	];
	for (const [loader, value] of fixtures) {
		loader.loadByStory.mockReset();
		loader.loadDefault.mockReset();
		loader.loadByStory.mockResolvedValue(value);
		loader.loadDefault.mockResolvedValue(value);
	}
}

const USER_TRANSCRIPT = [
	{ role: 'user' as const, content: 'I want a mystery in a rainy city.' },
	{ role: 'assistant' as const, content: 'Let us shape the core conflict.' },
];

describe('generateActPlot mode separation (runtime wiring)', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
		vi.clearAllMocks();
		mockGenerateText.mockReset();
		mockPremisesMessages.mockReset();
		setFileSystem(new InMemoryFileSystem());
		mockGetMainProviderConfig.mockReturnValue({ model: 'test-model', callSettings: undefined });
		mockIsReviewerEnabled.mockReturnValue(true);
		mockCreateModel.mockResolvedValue({});
		mockPremisesMessages.mockResolvedValue(USER_TRANSCRIPT);
		setupLoaders();
	});

	async function runWithInterview(plotMode: PlotMode) {
		mockGenerateText
			.mockResolvedValueOnce({ text: 'PLAYER PREFERENCES DIGEST', usage: { totalTokens: 1 } })
			.mockResolvedValueOnce({ text: 'WRITER ACT PLOT', usage: { totalTokens: 1 } })
			.mockResolvedValueOnce({ text: NON_ACCEPTING_REVIEW, usage: { totalTokens: 1 } })
			.mockResolvedValueOnce({ text: 'EDITED ACT PLOT', usage: { totalTokens: 1 } });

		const phases: ActPlotPhase[] = [];
		await generateActPlot({
			storyId: 's1',
			storyName: 'Story',
			worldContent: null,
			requirements: '',
			actLine: makeActLine(plotMode),
			actNumber: 1,
			onPhaseChange: (phase) => phases.push(phase),
		});

		return {
			phases,
			calls: mockGenerateText.mock.calls.map((call) => call[0] as GenerateTextCall),
		};
	}

	it('phaseEvent uses only the phase-event loaders, tailored experience, and template for writer, reviewer, and editor', async () => {
		const { phases, calls } = await runWithInterview('phaseEvent');

		expect(phases).toEqual(['summarizing', 'writing', 'reviewing', 'editing']);
		expect(calls).toHaveLength(4);

		expect(mockLoaders.phaseEventTemplate.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.phaseEventGeneration.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.phaseEventReviewer.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.system.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.editor.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.generalInstructions.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.interviewSummary.loadByStory).toHaveBeenCalledTimes(1);

		expect(mockLoaders.guidanceTemplate.loadByStory).not.toHaveBeenCalled();
		expect(mockLoaders.guidanceGeneration.loadByStory).not.toHaveBeenCalled();
		expect(mockLoaders.guidanceReviewer.loadByStory).not.toHaveBeenCalled();

		const phaseEventTailored = actPlotTailoredExperience('phaseEvent');
		const guidanceTailored = actPlotTailoredExperience('guidance');
		expect(phaseEventTailored).not.toBe('pipeline.extraction.actPlotTailoredExperiencePhaseEvent');
		expect(guidanceTailored).not.toBe('pipeline.extraction.actPlotTailoredExperienceGuidance');
		expect(phaseEventTailored).not.toBe(guidanceTailored);

		const [, writerCall, reviewerCall, editorCall] = calls;
		const resolvedTemplate = resolveActPlotTemplatePlaceholders(ACT_PROMPT_MARKERS.phaseEventTemplate);

		for (const call of [writerCall!, reviewerCall!, editorCall!]) {
			expect(call.instructions).toContain(phaseEventTailored);
			expect(call.instructions).not.toContain(guidanceTailored);
			expect(call.instructions).toContain(ACT_PROMPT_MARKERS.generalInstructions);
			expect(callText(call)).toContain(resolvedTemplate);
		}

		expect(callText(writerCall!)).toContain('PHASE_EVENT_GEN_PROMPT act=1');
		expect(callText(writerCall!)).not.toContain(ACT_PROMPT_MARKERS.guidanceGeneration.replace('{{actNumber}}', '1'));
		expect(callText(reviewerCall!)).toContain(resolveActPlotReviewerPromptPlaceholders(ACT_PROMPT_MARKERS.phaseEventReviewer));
		expect(callText(reviewerCall!)).not.toContain('GUIDANCE_REVIEWER_PROMPT');
		expectResolvedReviewerPrompt(reviewerCall!);
		expect(callText(editorCall!)).toContain(ACT_PROMPT_MARKERS.editor);
	});

	it('guidance uses only the guidance loaders, tailored experience, and template for writer, reviewer, and editor', async () => {
		const { phases, calls } = await runWithInterview('guidance');

		expect(phases).toEqual(['summarizing', 'writing', 'reviewing', 'editing']);
		expect(calls).toHaveLength(4);

		expect(mockLoaders.guidanceTemplate.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.guidanceGeneration.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.guidanceReviewer.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.system.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.editor.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.generalInstructions.loadByStory).toHaveBeenCalledTimes(1);
		expect(mockLoaders.interviewSummary.loadByStory).toHaveBeenCalledTimes(1);

		expect(mockLoaders.phaseEventTemplate.loadByStory).not.toHaveBeenCalled();
		expect(mockLoaders.phaseEventGeneration.loadByStory).not.toHaveBeenCalled();
		expect(mockLoaders.phaseEventReviewer.loadByStory).not.toHaveBeenCalled();

		const phaseEventTailored = actPlotTailoredExperience('phaseEvent');
		const guidanceTailored = actPlotTailoredExperience('guidance');

		const [, writerCall, reviewerCall, editorCall] = calls;
		const resolvedTemplate = resolveActPlotTemplatePlaceholders(ACT_PROMPT_MARKERS.guidanceTemplate);

		for (const call of [writerCall!, reviewerCall!, editorCall!]) {
			expect(call.instructions).toContain(guidanceTailored);
			expect(call.instructions).not.toContain(phaseEventTailored);
			expect(call.instructions).toContain(ACT_PROMPT_MARKERS.generalInstructions);
			expect(callText(call)).toContain(resolvedTemplate);
		}

		expect(callText(writerCall!)).toContain('GUIDANCE_GEN_PROMPT act=1');
		expect(callText(writerCall!)).not.toContain(ACT_PROMPT_MARKERS.phaseEventGeneration.replace('{{actNumber}}', '1'));
		expect(callText(reviewerCall!)).toContain(resolveActPlotReviewerPromptPlaceholders(ACT_PROMPT_MARKERS.guidanceReviewer));
		expect(callText(reviewerCall!)).not.toContain('PHASE_EVENT_REVIEWER_PROMPT');
		expectResolvedReviewerPrompt(reviewerCall!);
		expect(callText(editorCall!)).toContain(ACT_PROMPT_MARKERS.editor);
	});

	it.each(['guidance', 'phaseEvent'] as const)(
		'injects neither tailored-experience string when the interview has no user turns (%s)',
		async (plotMode) => {
			mockPremisesMessages.mockResolvedValue([{ role: 'assistant', content: 'Only the interviewer spoke so far.' }]);
			mockGenerateText
				.mockResolvedValueOnce({ text: 'WRITER ACT PLOT', usage: { totalTokens: 1 } })
				.mockResolvedValueOnce({ text: NON_ACCEPTING_REVIEW, usage: { totalTokens: 1 } })
				.mockResolvedValueOnce({ text: 'EDITED ACT PLOT', usage: { totalTokens: 1 } });

			const phases: ActPlotPhase[] = [];
			await generateActPlot({
				storyId: 's1',
				storyName: 'Story',
				worldContent: null,
				requirements: '',
				actLine: makeActLine(plotMode),
				actNumber: 1,
				onPhaseChange: (phase) => phases.push(phase),
			});

			expect(mockGenerateText).toHaveBeenCalledTimes(3);
			expect(phases).toEqual(['writing', 'reviewing', 'editing']);
			expect(mockLoaders.interviewSummary.loadByStory).not.toHaveBeenCalled();

			const phaseEventTailored = actPlotTailoredExperience('phaseEvent');
			const guidanceTailored = actPlotTailoredExperience('guidance');
			for (const call of mockGenerateText.mock.calls.map((c) => c[0] as GenerateTextCall)) {
				expect(call.instructions).not.toContain(phaseEventTailored);
				expect(call.instructions).not.toContain(guidanceTailored);
			}
		}
	);
});

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const ACT_PROMPTS = import.meta.glob('../fs/*/prompts/act/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function actPrompt(locale: Locale, name: string): string {
	const key = `../fs/${locale}/prompts/act/${name}.md`;
	const text = ACT_PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

interface LocaleContract {
	leakPattern: RegExp;
	phaseEventSections: string[];
	optionalPhaseBudgetsPhrase: string;
	acceptMarker: string;
	guidanceMajorEvents: string;
	guidanceReviewerForbidden: string;
	phaseEventTailoredTerms: string[];
	noViolationsMarker: string;
}

const LOCALE_CONTRACTS: Record<Locale, LocaleContract> = {
	en: {
		leakPattern: /major events?|climactic events?/i,
		phaseEventSections: [
			'Story Structure',
			'Phase Budgets',
			'Act Phases',
			'Premise',
			'Possible Endings',
			'Storytelling Style',
			'Presentation Notes',
		],
		optionalPhaseBudgetsPhrase: 'do not require it when absent',
		acceptMarker: 'accept as-is',
		guidanceMajorEvents: 'Major Events',
		guidanceReviewerForbidden: 'Phase Budgets',
		phaseEventTailoredTerms: ['Act Phases', 'Premise', 'Story Structure', 'Possible Endings', 'Storytelling Style'],
		noViolationsMarker: 'If no violations are found, output:',
	},
	'zh-Hant-HK': {
		leakPattern: /主要事件|高潮事件/,
		phaseEventSections: ['故事結構', '階段預算', '章節階段', '故事前置', '可能的結局', '敘事風格', '呈現備註'],
		optionalPhaseBudgetsPhrase: '若未包含此區段',
		acceptMarker: '不需修改',
		guidanceMajorEvents: '主要事件',
		guidanceReviewerForbidden: '階段預算',
		phaseEventTailoredTerms: ['章節階段', '故事前置', '故事結構', '可能的結局', '敘事風格'],
		noViolationsMarker: '若未發現違規，輸出:',
	},
};

function noViolationsExample(promptText: string, marker: string): string {
	const at = promptText.indexOf(marker);
	if (at === -1) throw new Error(`no-violations marker not found: ${marker}`);
	const rest = promptText.slice(at);
	const block = rest.match(/```markdown\s*\n([\s\S]*?)```/);
	if (!block) throw new Error('no-violations example block not found');
	return block[1]!;
}

describe.each(LOCALES)('Act Plot prompt, locale-string, and manifest contracts (%s)', (locale) => {
	const contract = LOCALE_CONTRACTS[locale];

	beforeAll(async () => {
		await loadLocaleStrings(locale);
	});

	it('phaseEvent bundle contains no guidance-only Major Events wording', () => {
		const bundle: [string, string][] = [
			['act-plot-system-prompt', actPrompt(locale, 'act-plot-system-prompt')],
			['phase-event-act-plot-generation-prompt', actPrompt(locale, 'phase-event-act-plot-generation-prompt')],
			['phase-event-act-plot-reviewer-prompt', actPrompt(locale, 'phase-event-act-plot-reviewer-prompt')],
			['act-plot-editor-prompt', actPrompt(locale, 'act-plot-editor-prompt')],
			['actPlotTailoredExperiencePhaseEvent', ls('pipeline.extraction.actPlotTailoredExperiencePhaseEvent')],
		];
		for (const [name, text] of bundle) {
			expect(text, name).not.toMatch(contract.leakPattern);
		}
	});

	it('phase-event reviewer covers every phase-event template section and preserves accept-as-is examples', () => {
		const reviewer = resolveActPlotReviewerPromptPlaceholders(actPrompt(locale, 'phase-event-act-plot-reviewer-prompt'));
		for (const section of contract.phaseEventSections) {
			expect(reviewer, section).toContain(section);
		}
		expect(reviewer).not.toContain(contract.optionalPhaseBudgetsPhrase);
		expect(reviewer).toContain(contract.acceptMarker);

		const example = noViolationsExample(reviewer, contract.noViolationsMarker);
		expect(reviewerAcceptsAsIs(example)).toBe(true);
	});

	it('resolves both reviewer prompts and accepts their no-violations examples in every locale', () => {
		const reviewerPrompts = {
			phaseEvent: resolveActPlotReviewerPromptPlaceholders(actPrompt(locale, 'phase-event-act-plot-reviewer-prompt')),
			guidance: resolveActPlotReviewerPromptPlaceholders(actPrompt(locale, 'guidance-act-plot-reviewer-prompt')),
		};
		const label = acceptAsIsLabel();
		expect(label).toBe(contract.acceptMarker);

		for (const [name, text] of Object.entries(reviewerPrompts)) {
			expect(text, `${name}: unresolved placeholder`).not.toMatch(/\{\{[^}]+\}\}/);
			expect(text, name).toContain(label);
			if (locale === 'zh-Hant-HK') {
				expect(text, name).not.toContain('照原樣接受');
			}
			const example = noViolationsExample(text, contract.noViolationsMarker);
			expect(reviewerAcceptsAsIs(example), `${name} no-violations example`).toBe(true);
		}
	});

	it('guidance generation, reviewer, and tailored-experience strings still target Major Events', () => {
		const generation = actPrompt(locale, 'guidance-act-plot-generation-prompt');
		const reviewer = actPrompt(locale, 'guidance-act-plot-reviewer-prompt');
		const tailored = ls('pipeline.extraction.actPlotTailoredExperienceGuidance');

		expect(generation).toContain(contract.guidanceMajorEvents);
		expect(reviewer).toContain(contract.guidanceMajorEvents);
		expect(tailored).toContain(contract.guidanceMajorEvents);

		expect(reviewer).not.toContain(contract.guidanceReviewerForbidden);
		expect(resolveActPlotReviewerPromptPlaceholders(reviewer)).toContain(contract.acceptMarker);
	});

	it('phaseEvent tailored experience names the phase-event template sections and resolves per plot mode', () => {
		const phaseEventTailored = actPlotTailoredExperience('phaseEvent');
		const guidanceTailored = actPlotTailoredExperience('guidance');

		expect(phaseEventTailored).toBe(ls('pipeline.extraction.actPlotTailoredExperiencePhaseEvent'));
		expect(guidanceTailored).toBe(ls('pipeline.extraction.actPlotTailoredExperienceGuidance'));
		expect(phaseEventTailored).not.toBe(guidanceTailored);
		for (const term of contract.phaseEventTailoredTerms) {
			expect(phaseEventTailored, term).toContain(term);
		}
	});

	it('manifest tombstones the deleted reviewer prompt and hashes both new reviewer prompts', () => {
		const manifest = loadManifest();

		const deletedPath = `${locale}/prompt-templates/act/act-plot-reviewer-prompt.md`;
		const deletedEntry = manifest.get(deletedPath);
		expect(deletedEntry, deletedPath).toBeDefined();
		expect(deletedEntry?.hash).toBeNull();
		expect(deletedEntry?.oldHashes.length).toBeGreaterThan(0);

		for (const name of ['guidance-act-plot-reviewer-prompt', 'phase-event-act-plot-reviewer-prompt']) {
			const configPath = `${locale}/prompt-templates/act/${name}.md`;
			const entry = manifest.get(configPath);
			expect(entry, configPath).toBeDefined();
			expect(entry?.hash, configPath).toEqual(expect.any(String));
			expect(entry?.hash, configPath).not.toBeNull();
		}
	});
});
