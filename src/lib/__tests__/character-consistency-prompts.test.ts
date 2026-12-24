import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPTS = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function readPrompt(locale: Locale, category: 'reviewer' | 'plot-planner', name: string): string {
	const key = `../fs/${locale}/prompts/${category}/${name}.md`;
	const text = PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

describe('character consistency prompt contracts', () => {
	it.each(LOCALES)(
		'%s: full reviewer verifies non-inlined characters and audits character fidelity with earned-growth carve-outs',
		(locale) => {
			const reviewer = readPrompt(locale, 'reviewer', 'reviewer-prompt');
			const required =
				locale === 'en'
					? [
							'`character-details`',
							'`Other Characters`',
							'`## {{characterProfilesHeader}}`',
							'`Logline`',
							'`Traits`',
							'`Voice`',
							'`Goal`',
							'`Relationships`',
							'`State`',
							'overly compliant NPCs',
							'flattened dialogue',
							'caricature',
							'Do not flag character growth or stance shifts earned by in-scene events',
							"Director's Notes (Rule 1)",
						]
					: [
							'`character-details`',
							'`其他角色`',
							'`## {{characterProfilesHeader}}`',
							'`概述`',
							'`特質`',
							'`語氣`',
							'`目標`',
							'`關係`',
							'`狀態`',
							'過度順從 NPC',
							'扁平對話',
							'臉譜化誇張',
							'切勿標記源自場景事件、說服或利害變化的合理成長與立場轉變',
							'導演備註明確指示 (規則 1)',
						];

			for (const snippet of required) {
				expect(reviewer, snippet).toContain(snippet);
			}
		}
	);

	it.each(LOCALES)('%s: quick reviewer limits Rule 4 to glaring contradictions and stays tool-light', (locale) => {
		const quickReviewer = readPrompt(locale, 'reviewer', 'quick-reviewer-prompt');
		const required =
			locale === 'en'
				? [
						'glaring violations',
						'`## {{characterProfilesHeader}}`',
						'unmotivated personality flips',
						'plot-device NPCs',
						'excluding earned in-scene development',
						'Director’s Notes (Rule 1)',
					]
				: [
						'明顯違反世界規則',
						'`## {{characterProfilesHeader}}`',
						'缺乏鋪陳的性格突變',
						'順從劇情工具的 NPC',
						'源自場景發展的合理轉變',
						'導演備註 (規則 1)',
					];

		for (const snippet of required) {
			expect(quickReviewer, snippet).toContain(snippet);
		}

		// Quick reviewer stays rapid: no character-details lookup cue and no subjective flat-dialogue trigger.
		expect(quickReviewer).not.toContain('character-details');
		expect(quickReviewer).not.toContain(locale === 'en' ? 'flat/out-of-character dialogue' : '扁平');
	});

	it.each(LOCALES)('%s: phase-event plot planner grounds planned NPC reactions in character profiles', (locale) => {
		const planner = readPrompt(locale, 'plot-planner', 'phase-event-plot-planner-prompt');
		const required =
			locale === 'en'
				? [
						'`character-details`',
						'`Other Characters`',
						'**Character-grounded reactions:**',
						'`## {{characterProfilesHeader}}`',
						'`Traits`',
						'`Goal`',
						'`Relationships`',
						'`State`',
						'convenient compliance',
						'credible leverage or persuasion',
					]
				: [
						'`character-details`',
						'`其他角色`',
						'**立足於角色性格的反應:**',
						'`## {{characterProfilesHeader}}`',
						'`特質`',
						'`目標`',
						'`關係`',
						'`狀態`',
						'便利順從',
						'可信的籌碼或說服力',
					];

		for (const snippet of required) {
			expect(planner, snippet).toContain(snippet);
		}
	});

	it.each(LOCALES)('%s: guidance plot planner grounds Desired NPC Dynamics in character profiles', (locale) => {
		const planner = readPrompt(locale, 'plot-planner', 'guidance-plot-planner-prompt');
		const required =
			locale === 'en'
				? [
						'**Ground NPC dynamics in profiles:**',
						'`## {{characterProfilesHeader}}`',
						'`character-details`',
						'`Other Characters`',
						'develop characters organically',
						'Desired NPC Dynamics reflect',
					]
				: [
						'**將 NPC 動態立足於角色檔案:**',
						'`## {{characterProfilesHeader}}`',
						'`character-details`',
						'`其他角色`',
						'自然成長',
						'期望的 NPC 動態反映',
					];

		for (const snippet of required) {
			expect(planner, snippet).toContain(snippet);
		}
	});
});
