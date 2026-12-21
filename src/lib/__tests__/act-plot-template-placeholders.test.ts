import { describe, it, expect, vi } from 'vitest';

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));
vi.mock('ai', () => ({ generateText: vi.fn(), isStepCount: vi.fn(() => undefined) }));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getMainProviderConfig: vi.fn(),
	isReviewerEnabled: vi.fn(),
	settings: { characterProfileImportanceThreshold: 3, characterProfileMaxIncluded: 5 },
}));
vi.mock('#lib/ai/provider/provider.ts', () => ({ createModel: vi.fn() }));
vi.mock('#lib/fs/prompts.ts', () => {
	const loader = { loadByStory: async () => '', loadDefault: async () => '' };
	return {
		actPlotEditorPromptLoader: loader,
		guidanceActPlotGenerationPromptLoader: loader,
		phaseEventActPlotGenerationPromptLoader: loader,
		guidanceActPlotReviewerPromptLoader: loader,
		phaseEventActPlotReviewerPromptLoader: loader,
		actPlotSystemPromptLoader: loader,
		generalInstructionsLoader: loader,
		guidanceActPlotTemplateLoader: loader,
		phaseEventActPlotTemplateLoader: loader,
		interviewSummaryPromptLoader: loader,
	};
});
vi.mock('#lib/db/act-lines.ts', () => ({
	getActLine: vi.fn(async () => null),
	getLastSceneNumber: vi.fn(async () => 1),
	getLatestActSummary: vi.fn(async () => null),
	getLatestTurnOfEvents: vi.fn(async () => null),
	getPremisesMessages: vi.fn(async () => []),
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

import { loadLocaleStrings } from '#lib/localization/index.ts';
import { getLocalizedActPhase, phaseBudgetsHeader } from '#lib/definitions/pipeline-prompts.ts';
import { targetWordCountPerSceneHeader } from '#lib/definitions/common-headers.ts';
import { resolveActPlotTemplatePlaceholders } from '#lib/ai/act-plot/act-plot-generator.ts';
import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PHASE_PLACEHOLDERS: Record<ActPhase, string> = {
	introduction: '{{introductionPhaseLabel}}',
	'rising-action': '{{risingActionPhaseLabel}}',
	climax: '{{climaxPhaseLabel}}',
	'falling-action': '{{fallingActionPhaseLabel}}',
	resolution: '{{resolutionPhaseLabel}}',
};

const ALL_PLACEHOLDERS = ['{{targetWordCountPerSceneLabel}}', '{{phaseBudgetsHeader}}', ...Object.values(PHASE_PLACEHOLDERS)];

const TEMPLATE_FILES = import.meta.glob('../fs/*/prompts/act/phase-event-act-plot-template.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function template(locale: Locale): string {
	const key = `../fs/${locale}/prompts/act/phase-event-act-plot-template.md`;
	const text = TEMPLATE_FILES[key];
	if (text === undefined) throw new Error(`bundled Act Plot template not found: ${key}`);
	return text;
}

describe.each(LOCALES)('Act Plot template placeholders (%s)', (locale) => {
	it('replaces all six phase-budget placeholders plus the target word count placeholder', async () => {
		await loadLocaleStrings(locale);
		const raw = ALL_PLACEHOLDERS.join('\n');
		const resolved = resolveActPlotTemplatePlaceholders(raw);

		expect(resolved).not.toMatch(/\{\{[^}]+\}\}/);
		expect(resolved).toContain(targetWordCountPerSceneHeader());
		expect(resolved).toContain(phaseBudgetsHeader());
		for (const phase of ACT_PHASE_ORDER) {
			expect(resolved).toContain(getLocalizedActPhase(phase));
		}
	});

	it('leaves no unresolved placeholder in the bundled phase-event template', async () => {
		await loadLocaleStrings(locale);
		const raw = template(locale);

		for (const placeholder of ALL_PLACEHOLDERS) {
			expect(raw, placeholder).toContain(placeholder);
		}

		const resolved = resolveActPlotTemplatePlaceholders(raw);
		expect(resolved).not.toMatch(/\{\{[^}]+\}\}/);
		expect(resolved).toContain(phaseBudgetsHeader());
		for (const phase of ACT_PHASE_ORDER) {
			expect(resolved).toContain(getLocalizedActPhase(phase));
		}
	});
});
