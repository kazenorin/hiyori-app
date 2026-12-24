import { beforeAll, describe, expect, it } from 'vitest';
import { ALIGNMENT_TIERS, type AlignmentTier } from '#lib/ai/ending-alignment-scoring.ts';
import { ACT_PHASE_ORDER, ENDING_TYPES, type ActPhase, type EndingType } from '#lib/ai/narrative-types.ts';
import {
	formatEndingAlignmentSection,
	getEndingAlignmentDescription,
	resolveAlignmentStage,
	type AlignmentNarrativeStage,
	type EndingAlignmentRole,
} from '#lib/definitions/ending-alignment-section.ts';
import { actPlotHeader, lsWithHeaderPlaceholders } from '#lib/definitions/common-headers.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PHASES: readonly (ActPhase | null)[] = [null, ...ACT_PHASE_ORDER];
const ALIGNED_TIERS: readonly AlignmentTier[] = ['weakly-aligned', 'aligned', 'strongly-aligned', 'locked'];
const ROLES: readonly EndingAlignmentRole[] = ['writer', 'gameMaster', 'plotPlanner'];
const SCOPED_ROLES: readonly EndingAlignmentRole[] = ['gameMaster', 'plotPlanner'];
const FORBIDDEN_SCOPED_SNIPPETS = ['end-act', 'endingType', 'Write the aftermath'] as const;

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
				for (const role of ROLES) {
					expect(formatEndingAlignmentSection(null, phase, role)).toBe('');
				}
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
				for (const role of ROLES) {
					for (const tier of ALIGNMENT_TIERS) {
						for (const ending of ENDING_TYPES) {
							const result = { winner: ending, tier };
							const description = getEndingAlignmentDescription(result, phase, role);
							const output = formatEndingAlignmentSection(result, phase, role);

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
			}
		});

		it('defaults to the writer role when role is omitted', () => {
			for (const phase of PHASES) {
				for (const tier of ALIGNMENT_TIERS) {
					for (const ending of ENDING_TYPES) {
						const result = { winner: ending, tier };
						expect(getEndingAlignmentDescription(result, phase)).toBe(getEndingAlignmentDescription(result, phase, 'writer'));
						expect(formatEndingAlignmentSection(result, phase)).toBe(formatEndingAlignmentSection(result, phase, 'writer'));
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
			const expectedKey: Record<EndingAlignmentRole, string> = {
				writer: 'pipeline.endingAlignment.descriptions.resolution.notAligned',
				gameMaster: 'pipeline.endingAlignment.descriptions.roles.gameMaster.resolution.notAligned',
				plotPlanner: 'pipeline.endingAlignment.descriptions.roles.plotPlanner.resolution.notAligned',
			};
			for (const result of cases) {
				for (const role of ROLES) {
					const description = getEndingAlignmentDescription(result, 'resolution', role);
					expect(description, role).toBe(lsWithHeaderPlaceholders(expectedKey[role]));
					const output = formatEndingAlignmentSection(result, 'resolution', role);
					expect(output, role).toContain(
						ls('pipeline.endingAlignment.labels.trajectory', {
							trajectory: ls('pipeline.endingAlignment.tiers.notAligned'),
						})
					);
					expect(output, role).not.toMatch(/\b(?:null|undefined)\b/i);
				}
			}
		});

		it('includes the exact end-act enum value for every aligned tier at resolution', () => {
			for (const role of [undefined, 'writer'] as const) {
				for (const tier of ALIGNED_TIERS) {
					for (const ending of ENDING_TYPES) {
						const result = { winner: ending, tier };
						const description = getEndingAlignmentDescription(result, 'resolution', role);
						const output = formatEndingAlignmentSection(result, 'resolution', role);
						const enumToken = `\`${ending}\``;

						expect(description, `${role}/${tier}/${ending}`).toContain(enumToken);
						expect(output, `${role}/${tier}/${ending}`).toContain(enumToken);
						expect(output).toContain(ls(`common.descriptions.endings.${ending}`));
					}
				}
			}
		});

		it('preserves Writer authority wording in the locked resolution description', () => {
			for (const ending of ENDING_TYPES) {
				const description = getEndingAlignmentDescription({ winner: ending, tier: 'locked' }, 'resolution');
				expect(description, ending).toContain(WRITER_AUTHORITY_SNIPPET[locale]);
				expect(getEndingAlignmentDescription({ winner: ending, tier: 'locked' }, 'resolution', 'writer'), ending).toContain(
					WRITER_AUTHORITY_SNIPPET[locale]
				);
				const output = formatEndingAlignmentSection({ winner: ending, tier: 'locked' }, 'resolution');
				expect(output, ending).toContain(WRITER_AUTHORITY_SNIPPET[locale]);
				for (const role of SCOPED_ROLES) {
					const scopedDescription = getEndingAlignmentDescription({ winner: ending, tier: 'locked' }, 'resolution', role);
					expect(scopedDescription, `${role}/${ending}`).not.toContain(WRITER_AUTHORITY_SNIPPET[locale]);
				}
			}
		});

		it('keeps gameMaster and plotPlanner free of end-act tokens and Writer prose instructions in every phase and tier', () => {
			for (const role of SCOPED_ROLES) {
				for (const phase of PHASES) {
					for (const tier of ALIGNMENT_TIERS) {
						for (const ending of ENDING_TYPES) {
							const result = { winner: ending, tier };
							const description = getEndingAlignmentDescription(result, phase, role);
							const output = formatEndingAlignmentSection(result, phase, role);
							const label = `${role}/${phase ?? 'null'}/${tier}/${ending}`;

							for (const snippet of FORBIDDEN_SCOPED_SNIPPETS) {
								expect(description, label).not.toContain(snippet);
								expect(output, label).not.toContain(snippet);
							}
							expect(description, label).not.toMatch(/\{\{[^}]*\}\}/);
							expect(output, label).not.toMatch(/\{\{[^}]*\}\}/);
						}
					}
				}
			}
		});

		it('uses distinct role-scoped resolution guidance for gameMaster and plotPlanner', () => {
			for (const role of SCOPED_ROLES) {
				for (const tier of ALIGNED_TIERS) {
					for (const ending of ENDING_TYPES) {
						const result = { winner: ending, tier };
						const description = getEndingAlignmentDescription(result, 'resolution', role);
						const writerDescription = getEndingAlignmentDescription(result, 'resolution', 'writer');
						expect(description, `${role}/${tier}/${ending}`).toContain(ls(`common.descriptions.endings.${ending}`));
						expect(description, `${role}/${tier}/${ending}`).not.toBe(writerDescription);
						expect(description, `${role}/${tier}/${ending}`).toContain('**');
					}
				}
				expect(getEndingAlignmentDescription({ winner: null, tier: 'not-aligned' }, 'resolution', role)).toBe(
					lsWithHeaderPlaceholders(`pipeline.endingAlignment.descriptions.roles.${role}.resolution.notAligned`)
				);
			}
		});

		it('appends plotPlanner ending-focus guidance at fallingAction and keeps shared locked wording role-neutral', () => {
			const roleNote = lsWithHeaderPlaceholders('pipeline.endingAlignment.descriptions.roles.plotPlanner.fallingAction');
			expect(roleNote).toContain(actPlotHeader());
			expect(roleNote).not.toMatch(/\{\{[^}]*\}\}/);

			for (const tier of ALIGNMENT_TIERS) {
				for (const ending of ENDING_TYPES) {
					const result = { winner: ending, tier };
					const plannerDescription = getEndingAlignmentDescription(result, 'falling-action', 'plotPlanner');
					expect(plannerDescription, `${tier}/${ending}`).toContain(roleNote);
					expect(plannerDescription, `${tier}/${ending}`).not.toMatch(/\{\{[^}]*\}\}/);
					expect(getEndingAlignmentDescription(result, 'falling-action', 'writer'), `${tier}/${ending}`).not.toContain(roleNote);
					expect(getEndingAlignmentDescription(result, 'falling-action', 'gameMaster'), `${tier}/${ending}`).not.toContain(roleNote);
				}
			}

			const lockedFallout = getEndingAlignmentDescription({ winner: 'good', tier: 'locked' }, 'falling-action', 'writer');
			expect(lockedFallout).not.toContain('Write the aftermath');
			if (locale === 'zh-Hant-HK') {
				expect(lockedFallout).not.toContain('透過收束段落深化');
				expect(lockedFallout).toContain('請在收束階段深化');
			} else {
				expect(lockedFallout).toContain('Let the aftermath');
			}
		});

		it('renders localized ending labels without duplicated 結局 in zh-Hant-HK', () => {
			if (locale === 'zh-Hant-HK') {
				for (const ending of ENDING_TYPES) {
					expect(ls(`common.descriptions.endings.${ending}`)).toBe(ZH_ENDING_LABELS[ending]);
					for (const role of ROLES) {
						for (const tier of ALIGNED_TIERS) {
							for (const phase of PHASES) {
								const output = formatEndingAlignmentSection({ winner: ending, tier }, phase, role);
								const label = `${role}/${tier}/${ending}/${phase ?? 'null'}`;
								expect(output, label).toContain(ZH_ENDING_LABELS[ending]);
								expect(countOccurrences(output, '結局結局'), label).toBe(0);
							}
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
					for (const role of ROLES) {
						for (const tier of ALIGNED_TIERS) {
							for (const phase of PHASES) {
								const output = formatEndingAlignmentSection({ winner: ending, tier }, phase, role);
								expect(output, `${role}/${tier}/${ending}/${phase ?? 'null'}`).toContain(expectedLabels[ending]);
							}
						}
					}
				}
			}
		});
	});
}
