import { describe, expect, it } from 'vitest';
import {
	ACT_PHASE_WEIGHTS,
	ALIGNMENT_TIERS,
	ALIGNMENT_TIER_THRESHOLDS,
	ALTERNATIVE_MULTIPLIER,
	BITTERSWEET_SYNERGY_FACTOR,
	GOOD_BAD_DISCOUNT_FACTOR,
	LOCK_EFFECTIVE_SCORE,
	MAX_ALIGNMENT_POINTS,
	MIN_EFFECTIVE_SCORE,
	TIE_EPSILON,
	TRANSITION_WEIGHTS,
	resolveAlignmentTier,
	scoreEndingAlignment,
	type EndingAlignmentEntry,
} from '#lib/ai/ending-alignment-scoring.ts';
import type { EndingType } from '#lib/ai/narrative-types.ts';
import type { PhaseEventAlignmentPointEntry } from '#lib/db/phase-event-statuses.ts';

function entry(
	alignment: EndingType,
	points: number,
	actPhase: EndingAlignmentEntry['actPhase'] = 'rising-action',
	transitionKind: EndingAlignmentEntry['transitionKind'] = 'resolving'
): EndingAlignmentEntry {
	return { alignment, points, actPhase, transitionKind };
}

describe('ending alignment scoring', () => {
	describe('weight invariants', () => {
		it('exposes the expected scoring constants', () => {
			expect(MAX_ALIGNMENT_POINTS).toBe(5);
			expect(TRANSITION_WEIGHTS).toEqual({ activating: 0.2, resolving: 1.0 });
			expect(GOOD_BAD_DISCOUNT_FACTOR).toBe(0.75);
			expect(BITTERSWEET_SYNERGY_FACTOR).toBe(1.25);
			expect(ALTERNATIVE_MULTIPLIER).toBe(1.15);
			expect(MIN_EFFECTIVE_SCORE).toBe(0.45);
			expect(LOCK_EFFECTIVE_SCORE).toBe(4.95);
			expect(TIE_EPSILON).toBe(1e-12);
			expect(ALIGNMENT_TIERS).toEqual(['not-aligned', 'weakly-aligned', 'aligned', 'strongly-aligned', 'locked']);
			expect(ALIGNMENT_TIER_THRESHOLDS).toEqual({ weaklyAligned: 0.02, aligned: 0.3, stronglyAligned: 0.6, locked: 0.85 });
		});

		it('orders act phase weights climax > rising-action === falling-action > introduction > resolution', () => {
			expect(ACT_PHASE_WEIGHTS.climax).toBeGreaterThan(ACT_PHASE_WEIGHTS['rising-action']);
			expect(ACT_PHASE_WEIGHTS['rising-action']).toBe(ACT_PHASE_WEIGHTS['falling-action']);
			expect(ACT_PHASE_WEIGHTS['rising-action']).toBeGreaterThan(ACT_PHASE_WEIGHTS.introduction);
			expect(ACT_PHASE_WEIGHTS.introduction).toBeGreaterThan(ACT_PHASE_WEIGHTS.resolution);
		});
	});

	describe('additive weighted accumulation', () => {
		it('sums activating and resolving weights cleanly for the same alignment', () => {
			const result = scoreEndingAlignment([
				entry('good', 5, 'rising-action', 'activating'),
				entry('good', 5, 'rising-action', 'resolving'),
			]);
			expect(result.rawScores.good).toBeCloseTo(0.2 + 1.0, 12);
			expect(result.effectiveScores.good).toBeCloseTo(1.2, 12);
			expect(result.winner).toBe('good');
		});

		it('lets a resolving bad event naturally outweigh an earlier activating good event', () => {
			const result = scoreEndingAlignment([
				entry('good', 5, 'rising-action', 'activating'),
				entry('bad', 5, 'rising-action', 'resolving'),
			]);
			expect(result.rawScores.good).toBeCloseTo(0.2, 12);
			expect(result.rawScores.bad).toBeCloseTo(1.0, 12);
			expect(result.effectiveScores.good).toBe(0);
			expect(result.effectiveScores.bad).toBeCloseTo(1.0 - GOOD_BAD_DISCOUNT_FACTOR * 0.2, 12);
			expect(result.winner).toBe('bad');
		});
	});

	describe('good/bad mutual discounting', () => {
		it('discounts opposing alignments by 0.75 and clamps at zero without producing -0', () => {
			const goodHeavy = scoreEndingAlignment([entry('good', 5), entry('bad', 2)]);
			expect(goodHeavy.rawScores.good).toBeCloseTo(1, 12);
			expect(goodHeavy.rawScores.bad).toBeCloseTo(0.4, 12);
			expect(goodHeavy.effectiveScores.good).toBeCloseTo(1 - 0.75 * 0.4, 12);
			expect(goodHeavy.effectiveScores.bad).toBe(0);
			expect(Object.is(goodHeavy.effectiveScores.bad, 0)).toBe(true);

			const badHeavy = scoreEndingAlignment([
				entry('good', 1, 'rising-action', 'resolving'),
				entry('bad', 5, 'climax', 'resolving'),
			]);
			expect(badHeavy.effectiveScores.good).toBe(0);
			expect(Object.is(badHeavy.effectiveScores.good, 0)).toBe(true);
			expect(badHeavy.effectiveScores.bad).toBeCloseTo(1.6 - 0.75 * 0.2, 12);
		});

		it('treats exact effective ties as not aligned with no winner', () => {
			const result = scoreEndingAlignment([entry('good', 5), entry('bad', 5)]);
			expect(result.rawScores.good).toBeCloseTo(1, 12);
			expect(result.rawScores.bad).toBeCloseTo(1, 12);
			expect(result.effectiveScores.good).toBeCloseTo(0.25, 12);
			expect(result.effectiveScores.bad).toBeCloseTo(0.25, 12);
			expect(result.winner).toBeNull();
			expect(result.tier).toBe('not-aligned');
			expect(result.normalizedScore).toBe(0);
			expect(result.dominance).toBe(0);
		});
	});

	describe('bittersweet synergy', () => {
		it('keeps bittersweet at zero with no entries', () => {
			const result = scoreEndingAlignment([]);
			expect(result.effectiveScores.bittersweet).toBe(0);
			expect(Object.is(result.effectiveScores.bittersweet, 0)).toBe(true);
		});

		it('grants no synergy when only good or only bad is present', () => {
			for (const side of ['good', 'bad'] as const) {
				const result = scoreEndingAlignment([entry(side, 5), entry('bittersweet', 5)]);
				expect(result.rawScores.bittersweet).toBeCloseTo(1, 12);
				expect(result.effectiveScores.bittersweet).toBeCloseTo(1, 12);
			}
		});

		it('does not let tiny opposing crumbs explode synergy or hijack a tie', () => {
			const crumb = scoreEndingAlignment([
				entry('good', 1),
				entry('bittersweet', 1),
				entry('bad', 0.25, 'rising-action', 'activating'),
			]);
			expect(crumb.rawScores.bad).toBeCloseTo(0.01, 12);
			expect(crumb.rawScores.bittersweet).toBeCloseTo(0.2, 12);
			expect(crumb.effectiveScores.bittersweet).toBeCloseTo(0.2 + 1.25 * 0.05 * 0.01, 12);
			expect(crumb.effectiveScores.bittersweet - crumb.rawScores.bittersweet).toBeLessThan(0.001);
			expect(crumb.tier).toBe('not-aligned');
			expect(crumb.winner).toBeNull();

			const tie = scoreEndingAlignment([entry('good', 1), entry('bittersweet', 1)]);
			expect(tie.effectiveScores.good).toBeCloseTo(tie.effectiveScores.bittersweet, 12);
			expect(tie.winner).toBeNull();
			expect(tie.tier).toBe('not-aligned');
		});

		it('elevates bittersweet with balanced good and bad volume', () => {
			const balanced = scoreEndingAlignment([
				entry('good', 5),
				entry('bad', 5),
				entry('bittersweet', 5),
			]);
			expect(balanced.rawScores.good).toBeCloseTo(1, 12);
			expect(balanced.rawScores.bad).toBeCloseTo(1, 12);
			expect(balanced.rawScores.bittersweet).toBeCloseTo(1, 12);
			expect(balanced.effectiveScores.bittersweet).toBeCloseTo(1 + 1.25 * 1 * 1, 12);
			expect(balanced.effectiveScores.good).toBeCloseTo(0.25, 12);
			expect(balanced.effectiveScores.bad).toBeCloseTo(0.25, 12);
			expect(balanced.effectiveScores.bittersweet).toBeGreaterThan(balanced.effectiveScores.good);
			expect(balanced.winner).toBe('bittersweet');
			expect(balanced.tier).toBe('aligned');
		});

		it('reduces synergy when good and bad volume is lopsided', () => {
			const lopsided = scoreEndingAlignment([
				entry('good', 5),
				entry('bad', 5, 'rising-action', 'activating'),
				entry('bittersweet', 5),
			]);
			expect(lopsided.rawScores.good).toBeCloseTo(1, 12);
			expect(lopsided.rawScores.bad).toBeCloseTo(0.2, 12);
			expect(lopsided.rawScores.bittersweet).toBeCloseTo(1, 12);
			expect(lopsided.effectiveScores.bittersweet).toBeCloseTo(1 + 1.25 * 0.2 * 0.2, 12);
			expect(lopsided.effectiveScores.good).toBeCloseTo(0.85, 12);
			expect(lopsided.effectiveScores.bad).toBe(0);
			expect(lopsided.winner).toBe('bittersweet');
			expect(lopsided.effectiveScores.bittersweet).toBeLessThan(2.25);
		});
	});

	describe('alternative independence and multiplier', () => {
		it('applies the 1.15x multiplier independently of good/bad/bittersweet', () => {
			const alternativeOnly = scoreEndingAlignment([entry('alternative', 5)]);
			const mixed = scoreEndingAlignment([
				entry('alternative', 5),
				entry('good', 5),
				entry('bad', 5),
				entry('bittersweet', 5),
			]);

			expect(alternativeOnly.rawScores.alternative).toBeCloseTo(1, 12);
			expect(alternativeOnly.effectiveScores.alternative).toBeCloseTo(1 * ALTERNATIVE_MULTIPLIER, 12);
			expect(alternativeOnly.effectiveScores.alternative).toBeCloseTo(
				alternativeOnly.rawScores.alternative * 1.15,
				12
			);
			expect(mixed.rawScores.alternative).toBeCloseTo(alternativeOnly.rawScores.alternative, 12);
			expect(mixed.effectiveScores.alternative).toBeCloseTo(alternativeOnly.effectiveScores.alternative, 12);
		});

		it('wins when its 1.15x score beats otherwise equal competition, and honors config overrides', () => {
			const entries = [entry('good', 5), entry('alternative', 5)];

			const withMultiplier = scoreEndingAlignment(entries);
			expect(withMultiplier.effectiveScores.good).toBeCloseTo(1, 12);
			expect(withMultiplier.effectiveScores.alternative).toBeCloseTo(1.15, 12);
			expect(withMultiplier.winner).toBe('alternative');
			expect(withMultiplier.tier).toBe('weakly-aligned');

			const neutralMultiplier = scoreEndingAlignment(entries, { alternativeMultiplier: 1 });
			expect(neutralMultiplier.effectiveScores.alternative).toBeCloseTo(1, 12);
			expect(neutralMultiplier.winner).toBeNull();
			expect(neutralMultiplier.tier).toBe('not-aligned');

			const doubledMultiplier = scoreEndingAlignment(entries, { alternativeMultiplier: 2 });
			expect(doubledMultiplier.effectiveScores.alternative).toBeCloseTo(2, 12);
			expect(doubledMultiplier.winner).toBe('alternative');

			const halvedMultiplier = scoreEndingAlignment(entries, { alternativeMultiplier: 0.5 });
			expect(halvedMultiplier.effectiveScores.alternative).toBeCloseTo(0.5, 12);
			expect(halvedMultiplier.winner).toBe('good');

			const negativeMultiplier = scoreEndingAlignment(entries, { alternativeMultiplier: -1 });
			expect(negativeMultiplier.effectiveScores.alternative).toBe(0);
			expect(Object.is(negativeMultiplier.effectiveScores.alternative, 0)).toBe(true);
			expect(negativeMultiplier.winner).toBe('good');
		});
	});

	describe('normalization, dominance, and tiers', () => {
		it('resolves exact tier boundaries', () => {
			expect(resolveAlignmentTier(-1)).toBe('not-aligned');
			expect(resolveAlignmentTier(0)).toBe('not-aligned');
			expect(resolveAlignmentTier(0.019999)).toBe('not-aligned');
			expect(resolveAlignmentTier(0.02)).toBe('weakly-aligned');
			expect(resolveAlignmentTier(0.299999)).toBe('weakly-aligned');
			expect(resolveAlignmentTier(0.3)).toBe('aligned');
			expect(resolveAlignmentTier(0.599999)).toBe('aligned');
			expect(resolveAlignmentTier(0.6)).toBe('strongly-aligned');
			expect(resolveAlignmentTier(0.849999)).toBe('strongly-aligned');
			expect(resolveAlignmentTier(0.85)).toBe('locked');
			expect(resolveAlignmentTier(1)).toBe('locked');
			expect(resolveAlignmentTier(Number.NaN)).toBe('not-aligned');
		});

		it('produces a weak tier from low absolute strength even with full dominance', () => {
			const result = scoreEndingAlignment([
				entry('good', 5, 'climax', 'activating'),
				entry('good', 5, 'climax', 'activating'),
			]);
			const expectedRaw = 2 * 1.6 * 0.2;
			const expectedStrength = (expectedRaw - MIN_EFFECTIVE_SCORE) / (LOCK_EFFECTIVE_SCORE - MIN_EFFECTIVE_SCORE);
			expect(result.rawScores.good).toBeCloseTo(expectedRaw, 12);
			expect(result.absoluteStrength).toBeCloseTo(expectedStrength, 12);
			expect(result.absoluteStrength).toBeLessThan(ALIGNMENT_TIER_THRESHOLDS.aligned);
			expect(result.dominance).toBeCloseTo(1, 12);
			expect(result.normalizedScore).toBeCloseTo(expectedStrength, 12);
			expect(result.tier).toBe('weakly-aligned');
			expect(result.winner).toBe('good');
		});

		it('produces a weak tier from narrow dominance even with aligned-level absolute strength', () => {
			const result = scoreEndingAlignment([
				entry('alternative', 5),
				entry('alternative', 5),
				entry('good', 4.5),
				entry('good', 4.5),
			]);
			const expectedDominance = (2.3 - 1.8) / 2.3;
			expect(result.effectiveScores.alternative).toBeCloseTo(2.3, 12);
			expect(result.effectiveScores.good).toBeCloseTo(1.8, 12);
			expect(result.absoluteStrength).toBeGreaterThan(ALIGNMENT_TIER_THRESHOLDS.aligned);
			expect(result.dominance).toBeCloseTo(expectedDominance, 12);
			expect(result.dominance).toBeLessThan(ALIGNMENT_TIER_THRESHOLDS.aligned);
			expect(result.normalizedScore).toBeCloseTo(expectedDominance, 12);
			expect(result.tier).toBe('weakly-aligned');
			expect(result.winner).toBe('alternative');
		});

		it('treats an equal split at resolution as a tie with no winner', () => {
			const result = scoreEndingAlignment([
				entry('good', 5, 'resolution', 'resolving'),
				entry('bad', 5, 'resolution', 'resolving'),
			]);
			expect(result.rawScores.good).toBeCloseTo(0.15, 12);
			expect(result.rawScores.bad).toBeCloseTo(0.15, 12);
			expect(result.effectiveScores.good).toBeCloseTo(0.0375, 12);
			expect(result.effectiveScores.bad).toBeCloseTo(0.0375, 12);
			expect(result.winner).toBeNull();
			expect(result.tier).toBe('not-aligned');
		});

		it('lets a climax resolving event reverse an earlier good lead', () => {
			const result = scoreEndingAlignment([
				entry('good', 5, 'rising-action', 'resolving'),
				entry('bad', 5, 'climax', 'resolving'),
			]);
			expect(result.rawScores.good).toBeCloseTo(1, 12);
			expect(result.rawScores.bad).toBeCloseTo(1.6, 12);
			expect(result.effectiveScores.good).toBe(0);
			expect(result.effectiveScores.bad).toBeCloseTo(1.6 - 0.75 * 1, 12);
			expect(result.winner).toBe('bad');
			expect(result.tier).toBe('weakly-aligned');
		});

		it('reaches locked along a consistent climax path', () => {
			const one = scoreEndingAlignment([entry('good', 5, 'climax', 'resolving')]);
			const two = scoreEndingAlignment([
				entry('good', 5, 'climax', 'resolving'),
				entry('good', 5, 'climax', 'resolving'),
			]);
			const three = scoreEndingAlignment([
				entry('good', 5, 'climax', 'resolving'),
				entry('good', 5, 'climax', 'resolving'),
				entry('good', 5, 'climax', 'resolving'),
			]);

			expect(one.winner).toBe('good');
			expect(one.tier).toBe('weakly-aligned');
			expect(one.normalizedScore).toBeCloseTo((1.6 - 0.45) / 4.5, 12);

			expect(two.winner).toBe('good');
			expect(two.tier).toBe('strongly-aligned');
			expect(two.normalizedScore).toBeCloseTo((3.2 - 0.45) / 4.5, 12);

			expect(three.winner).toBe('good');
			expect(three.tier).toBe('locked');
			expect(three.normalizedScore).toBeCloseTo((4.8 - 0.45) / 4.5, 12);
			expect(three.normalizedScore).toBeGreaterThanOrEqual(ALIGNMENT_TIER_THRESHOLDS.locked);
			expect(one.normalizedScore).toBeLessThan(two.normalizedScore);
			expect(two.normalizedScore).toBeLessThan(three.normalizedScore);
		});
	});

	describe('scale invariance and defensive handling', () => {
		it('matches identically when maxPoints and points are doubled', () => {
			const base = scoreEndingAlignment([
				entry('good', 5, 'rising-action', 'resolving'),
				entry('bad', 2, 'climax', 'activating'),
				entry('bittersweet', 4, 'introduction', 'resolving'),
				entry('alternative', 3, 'falling-action', 'activating'),
			]);
			const scaled = scoreEndingAlignment(
				[
					entry('good', 10, 'rising-action', 'resolving'),
					entry('bad', 4, 'climax', 'activating'),
					entry('bittersweet', 8, 'introduction', 'resolving'),
					entry('alternative', 6, 'falling-action', 'activating'),
				],
				{ maxPoints: 10 }
			);

			for (const ending of ['good', 'bad', 'bittersweet', 'alternative'] as const) {
				expect(scaled.rawScores[ending]).toBeCloseTo(base.rawScores[ending], 12);
				expect(scaled.effectiveScores[ending]).toBeCloseTo(base.effectiveScores[ending], 12);
			}
			expect(scaled.winner).toBe(base.winner);
			expect(scaled.tier).toBe(base.tier);
			expect(scaled.normalizedScore).toBeCloseTo(base.normalizedScore, 12);
			expect(scaled.absoluteStrength).toBeCloseTo(base.absoluteStrength, 12);
			expect(scaled.dominance).toBeCloseTo(base.dominance, 12);
		});

		it('handles empty input, null act phases, non-positive/non-finite points, and clamps points above max', () => {
			const empty = scoreEndingAlignment([]);
			expect(empty.winner).toBeNull();
			expect(empty.tier).toBe('not-aligned');
			expect(empty.normalizedScore).toBe(0);
			expect(empty.absoluteStrength).toBe(0);
			expect(empty.dominance).toBe(0);
			expect(empty.rawScores).toEqual({ good: 0, bad: 0, bittersweet: 0, alternative: 0 });
			expect(empty.effectiveScores).toEqual({ good: 0, bad: 0, bittersweet: 0, alternative: 0 });

			const malformed = scoreEndingAlignment([
				{ alignment: 'good', points: 5, actPhase: null, transitionKind: 'resolving' },
				entry('bad', 0),
				entry('bad', -2),
				entry('bad', Number.NaN),
				entry('bad', Number.POSITIVE_INFINITY),
				{ alignment: 'mystery' as EndingType, points: 5, actPhase: 'climax', transitionKind: 'resolving' },
				{
					alignment: 'bittersweet',
					points: 5,
					actPhase: 'climax',
					transitionKind: 'bogus' as EndingAlignmentEntry['transitionKind'],
				},
				entry('alternative', 5, 'rising-action', 'resolving'),
			]);
			expect(malformed.rawScores.good).toBe(0);
			expect(malformed.rawScores.bad).toBe(0);
			expect(malformed.rawScores.bittersweet).toBe(0);
			expect(malformed.rawScores.alternative).toBeCloseTo(1, 12);
			expect(malformed.winner).toBe('alternative');
			expect(malformed.tier).toBe('weakly-aligned');

			const clamped = scoreEndingAlignment([entry('good', 9, 'climax', 'resolving')]);
			const atMax = scoreEndingAlignment([entry('good', 5, 'climax', 'resolving')]);
			expect(clamped.rawScores.good).toBeCloseTo(1.6, 12);
			expect(clamped).toEqual(atMax);

			const zeroMax = scoreEndingAlignment([entry('good', 5, 'climax', 'resolving')], { maxPoints: 0 });
			const negativeMax = scoreEndingAlignment([entry('good', 5, 'climax', 'resolving')], { maxPoints: -5 });
			for (const result of [zeroMax, negativeMax]) {
				expect(result.winner).toBeNull();
				expect(result.tier).toBe('not-aligned');
				expect(result.rawScores.good).toBe(0);
				expect(result.normalizedScore).toBe(0);
			}
		});
	});

	describe('database entry type compatibility', () => {
		it('accepts a PhaseEventAlignmentPointEntry directly with zero adapter', () => {
			const dbEntry: PhaseEventAlignmentPointEntry = {
				id: 'row-1',
				messageId: 'message-1',
				messageSequence: 4,
				sceneNumber: 3,
				eventTitle: 'The Vault',
				fromStatus: 'active',
				toStatus: 'resolved',
				transitionKind: 'resolving',
				actPhase: 'climax',
				alignment: 'good',
				points: 5,
				createdAt: 1700000000000,
			};
			const scoringEntry: EndingAlignmentEntry = dbEntry;

			const result = scoreEndingAlignment([dbEntry]);
			expect(result.rawScores.good).toBeCloseTo(1.6, 12);
			expect(result.effectiveScores.good).toBeCloseTo(1.6, 12);
			expect(result.winner).toBe('good');
			expect(result.tier).toBe('weakly-aligned');
			expect(scoringEntry.alignment).toBe('good');
		});
	});
});
