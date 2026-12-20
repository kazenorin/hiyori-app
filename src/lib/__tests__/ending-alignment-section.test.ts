import { beforeAll, describe, expect, it } from 'vitest';
import {
	ALIGNMENT_TIERS,
	type AlignmentTier,
} from '#lib/ai/ending-alignment-scoring.ts';
import { ACT_PHASE_ORDER, ENDING_TYPES, type ActPhase, type EndingType } from '#lib/ai/narrative-types.ts';
import {
	formatEndingAlignmentSection,
	getEndingAlignmentDescription,
	resolveAlignmentStage,
	type AlignmentNarrativeStage,
} from '#lib/definitions/ending-alignment-section.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PHASES: readonly (ActPhase | null)[] = [null, ...ACT_PHASE_ORDER];
const ALIGNED_TIERS: readonly AlignmentTier[] = ['weakly-aligned', 'aligned', 'strongly-aligned', 'locked'];

const EXPECTED_STAGE: Record<ActPhase | 'null', AlignmentNarrativeStage> = {
	introduction: 'early',
	'rising-action': 'early',
	climax: 'climax',
	'falling-action': 'fallingAction',
	resolution: 'resolution',
	null: 'early',
};

const WRITER_AUTHORITY_SNIPPET: Record<Locale, string> = {
	en: 'the Writer still holds final authority',
	'zh-Hant-HK': '仍保有最終裁量權',
};

const ZH_ENDING_LABELS: Record<EndingType, string> = {
	good: '好結局',
	bad: '壞結局',
	bittersweet: '苦樂參半結局',
	alternative: '另類結局',
};

function countOccurrences(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

for (const locale of LOCALES) {
	describe(`ending alignment section (${locale})`, () => {
		beforeAll(async () => {
			await loadLocaleStrings(locale);
		});

		it('formats a null result as an empty string', () => {
			for (const phase of PHASES) {
				expect(formatEndingAlignmentSection(null, phase)).toBe('');
			}
		});

		it('maps every act phase to its narrative stage', () => {
			for (const phase of PHASES) {
				expect(resolveAlignmentStage(phase)).toBe(EXPECTED_STAGE[phase === null ? 'null' : phase]);
			}
			expect(resolveAlignmentStage('introduction')).toBe('early');
			expect(resolveAlignmentStage('rising-action')).toBe('early');
			expect(resolveAlignmentStage(null)).toBe('early');
			expect(new Set(PHASES.map((phase) => resolveAlignmentStage(phase))).size).toBe(4);
		});

		it('renders every phase, tier, and ending combination cleanly', () => {
			for (const phase of PHASES) {
				for (const tier of ALIGNMENT_TIERS) {
					for (const ending of ENDING_TYPES) {
						const result = { winner: ending, tier };
						const description = getEndingAlignmentDescription(result, phase);
						const output = formatEndingAlignmentSection(result, phase);

						expect(description.length).toBeGreaterThan(0);
						expect(description).not.toMatch(/\{\{[^}]*\}\}/);
						expect(description).not.toMatch(/\b(?:null|undefined)\b/i);
						expect(description).not.toMatch(/\d/);

						expect(output).toContain(`### ${ls('pipeline.endingAlignment.heading')}`);
						expect(output).toContain(ls('pipeline.endingAlignment.framing'));
						expect(output).toContain(description);
						expect(output).not.toMatch(/\{\{[^}]*\}\}/);
						expect(output).not.toMatch(/\b(?:null|undefined)\b/i);
						expect(output).not.toMatch(/\d/);

						const trajectory =
							tier === 'not-aligned'
								? ls('pipeline.endingAlignment.tiers.notAligned')
								: ls('pipeline.endingAlignment.labels.trajectoryAligned', {
										tier: ls(`pipeline.endingAlignment.tiers.${tier.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}`),
										ending: ls(`common.descriptions.endings.${ending}`),
									});
						expect(output).toContain(ls('pipeline.endingAlignment.labels.trajectory', { trajectory }));

						const phasePrefix = ls('pipeline.endingAlignment.labels.currentPhase').split('{{phase}}')[0];
						if (phase === null) {
							expect(output).not.toContain(phasePrefix);
						} else {
							expect(output).toContain(
								ls('pipeline.endingAlignment.labels.currentPhase', {
									phase: getLocalizedActPhase(phase),
								})
							);
						}
					}
				}
			}
		});

		it('treats a missing winner or not-aligned tier as unaligned for both trajectory and description', () => {
			const cases: Array<{ winner: EndingType | null; tier: AlignmentTier }> = [
				{ winner: null, tier: 'not-aligned' },
				{ winner: null, tier: 'aligned' },
				{ winner: 'good', tier: 'not-aligned' },
			];
			for (const result of cases) {
				const description = getEndingAlignmentDescription(result, 'resolution');
				expect(description).toBe(ls('pipeline.endingAlignment.descriptions.resolution.notAligned'));
				const output = formatEndingAlignmentSection(result, 'resolution');
				expect(output).toContain(
					ls('pipeline.endingAlignment.labels.trajectory', {
						trajectory: ls('pipeline.endingAlignment.tiers.notAligned'),
					})
				);
				expect(output).not.toMatch(/\b(?:null|undefined)\b/i);
			}
		});

		it('includes the exact end-act enum value for every aligned tier at resolution', () => {
			for (const tier of ALIGNED_TIERS) {
				for (const ending of ENDING_TYPES) {
					const result = { winner: ending, tier };
					const description = getEndingAlignmentDescription(result, 'resolution');
					const output = formatEndingAlignmentSection(result, 'resolution');
					const enumToken = `\`${ending}\``;

					expect(description, `${tier}/${ending}`).toContain(enumToken);
					expect(output, `${tier}/${ending}`).toContain(enumToken);
					expect(output).toContain(ls(`common.descriptions.endings.${ending}`));
				}
			}
		});

		it('preserves Writer authority wording in the locked resolution description', () => {
			for (const ending of ENDING_TYPES) {
				const description = getEndingAlignmentDescription({ winner: ending, tier: 'locked' }, 'resolution');
				expect(description, ending).toContain(WRITER_AUTHORITY_SNIPPET[locale]);
				const output = formatEndingAlignmentSection({ winner: ending, tier: 'locked' }, 'resolution');
				expect(output, ending).toContain(WRITER_AUTHORITY_SNIPPET[locale]);
			}
		});

		it('renders localized ending labels without duplicated 結局 in zh-Hant-HK', () => {
			if (locale === 'zh-Hant-HK') {
				for (const ending of ENDING_TYPES) {
					expect(ls(`common.descriptions.endings.${ending}`)).toBe(ZH_ENDING_LABELS[ending]);
					for (const tier of ALIGNED_TIERS) {
						for (const phase of PHASES) {
							const output = formatEndingAlignmentSection({ winner: ending, tier }, phase);
							expect(output, `${tier}/${ending}/${phase ?? 'null'}`).toContain(ZH_ENDING_LABELS[ending]);
							expect(countOccurrences(output, '結局結局'), `${tier}/${ending}/${phase ?? 'null'}`).toBe(0);
						}
					}
				}
			} else {
				const expectedLabels: Record<EndingType, string> = {
					good: 'Good',
					bad: 'Bad',
					bittersweet: 'Bittersweet',
					alternative: 'Alternative',
				};
				for (const ending of ENDING_TYPES) {
					expect(ls(`common.descriptions.endings.${ending}`)).toBe(expectedLabels[ending]);
				}
			}
		});
	});
}
