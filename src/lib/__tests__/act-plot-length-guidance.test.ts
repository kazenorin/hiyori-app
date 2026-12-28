import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPTS = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function readPrompt(locale: Locale, category: string, name: string): string {
	const key = `../fs/${locale}/prompts/${category}/${name}.md`;
	const text = PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

const EXPECTED = {
	en: {
		targetScenes: '[30-36 scenes recommended]',
		totalWords: '[12,000-18,000 words]',
		eventCadenceToken: '12 scenes',
		generationCadence: 'roughly one per 12 scenes',
		plannerCadence: 'approximately 12 scenes per climactic event',
		interviewExample: 'e.g., 30-36 scenes',
	},
	'zh-Hant-HK': {
		targetScenes: '[建議 30-36 個場景]',
		totalWords: '[12,000-18,000 字]',
		eventCadenceToken: '12 個場景',
		generationCadence: '大約每 12 個場景一個',
		plannerCadence: '約每 12 個場景一個高潮事件',
		interviewExample: '例如 30-36 個場景',
	},
} as const;

describe('act plot length guidance', () => {
	it.each(LOCALES)('%s: Act Plot templates recommend 30-36 scenes with matching word totals', (locale) => {
		const expected = EXPECTED[locale];
		for (const name of ['guidance-act-plot-template', 'phase-event-act-plot-template']) {
			const template = readPrompt(locale, 'act', name);
			expect(template).toContain(expected.targetScenes);
			expect(template).toContain(expected.totalWords);
		}
	});

	it.each(LOCALES)('%s: guidance mode paces climactic milestones for a 30-36 scene act', (locale) => {
		const expected = EXPECTED[locale];
		const template = readPrompt(locale, 'act', 'guidance-act-plot-template');
		expect(template.match(new RegExp(expected.eventCadenceToken, 'g'))).toHaveLength(4);
		expect(readPrompt(locale, 'act', 'guidance-act-plot-generation-prompt')).toContain(expected.generationCadence);
		expect(readPrompt(locale, 'plot-planner', 'guidance-plot-planner-prompt')).toContain(expected.plannerCadence);
	});

	it.each(LOCALES)('%s: the Act Plot interview suggests the same 30-36 scene length', (locale) => {
		expect(readPrompt(locale, 'act', 'act-plot-interview-system-prompt')).toContain(EXPECTED[locale].interviewExample);
	});
});
