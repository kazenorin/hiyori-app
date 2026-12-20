import {
	ENDING_TYPES,
	isValidEndingType,
	type ActPhase,
	type EndingType,
} from '#lib/ai/narrative-types.ts';
import {
	PHASE_EVENT_ALIGNMENT_MAX_POINTS,
	type PhaseEventTransitionKind,
} from '#lib/ai/phase-event-status.ts';

export const MAX_ALIGNMENT_POINTS = PHASE_EVENT_ALIGNMENT_MAX_POINTS;

export const TRANSITION_WEIGHTS: Readonly<Record<PhaseEventTransitionKind, number>> = {
	activating: 0.2,
	resolving: 1.0,
};

export const ACT_PHASE_WEIGHTS: Readonly<Record<ActPhase, number>> = {
	introduction: 0.35,
	'rising-action': 1.0,
	climax: 1.6,
	'falling-action': 1.0,
	resolution: 0.15,
};

export const GOOD_BAD_DISCOUNT_FACTOR = 0.75;
export const BITTERSWEET_SYNERGY_FACTOR = 1.25;
export const ALTERNATIVE_MULTIPLIER = 1.15;
export const MIN_EFFECTIVE_SCORE = 0.45;
export const LOCK_EFFECTIVE_SCORE = 4.95;
export const TIE_EPSILON = 1e-12;

export const ALIGNMENT_TIERS = ['not-aligned', 'weakly-aligned', 'aligned', 'strongly-aligned', 'locked'] as const;
export type AlignmentTier = (typeof ALIGNMENT_TIERS)[number];

export const ALIGNMENT_TIER_THRESHOLDS = {
	weaklyAligned: 0.02,
	aligned: 0.30,
	stronglyAligned: 0.60,
	locked: 0.85,
} as const;

/** Structurally compatible with `PhaseEventAlignmentPointEntry` from `#lib/db/phase-event-statuses.ts`. */
export interface EndingAlignmentEntry {
	alignment: EndingType;
	points: number;
	actPhase: ActPhase | null;
	transitionKind: PhaseEventTransitionKind;
}

export interface EndingAlignmentScoringConfig {
	maxPoints: number;
	transitionWeights: Readonly<Record<PhaseEventTransitionKind, number>>;
	actPhaseWeights: Readonly<Record<ActPhase, number>>;
	goodBadDiscountFactor: number;
	bittersweetSynergyFactor: number;
	alternativeMultiplier: number;
	minEffectiveScore: number;
	lockEffectiveScore: number;
}

export interface EndingAlignmentResult {
	winner: EndingType | null;
	tier: AlignmentTier;
	normalizedScore: number;
	absoluteStrength: number;
	dominance: number;
	rawScores: Record<EndingType, number>;
	effectiveScores: Record<EndingType, number>;
}

const DEFAULT_CONFIG: EndingAlignmentScoringConfig = {
	maxPoints: MAX_ALIGNMENT_POINTS,
	transitionWeights: TRANSITION_WEIGHTS,
	actPhaseWeights: ACT_PHASE_WEIGHTS,
	goodBadDiscountFactor: GOOD_BAD_DISCOUNT_FACTOR,
	bittersweetSynergyFactor: BITTERSWEET_SYNERGY_FACTOR,
	alternativeMultiplier: ALTERNATIVE_MULTIPLIER,
	minEffectiveScore: MIN_EFFECTIVE_SCORE,
	lockEffectiveScore: LOCK_EFFECTIVE_SCORE,
};

function resolveConfig(config: Partial<EndingAlignmentScoringConfig> | undefined): EndingAlignmentScoringConfig {
	if (!config) return DEFAULT_CONFIG;
	return {
		maxPoints: config.maxPoints ?? DEFAULT_CONFIG.maxPoints,
		transitionWeights: config.transitionWeights ?? DEFAULT_CONFIG.transitionWeights,
		actPhaseWeights: config.actPhaseWeights ?? DEFAULT_CONFIG.actPhaseWeights,
		goodBadDiscountFactor: config.goodBadDiscountFactor ?? DEFAULT_CONFIG.goodBadDiscountFactor,
		bittersweetSynergyFactor: config.bittersweetSynergyFactor ?? DEFAULT_CONFIG.bittersweetSynergyFactor,
		alternativeMultiplier: config.alternativeMultiplier ?? DEFAULT_CONFIG.alternativeMultiplier,
		minEffectiveScore: config.minEffectiveScore ?? DEFAULT_CONFIG.minEffectiveScore,
		lockEffectiveScore: config.lockEffectiveScore ?? DEFAULT_CONFIG.lockEffectiveScore,
	};
}

function clamp01(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	if (value >= 1) return 1;
	return value;
}

function hasOwnKey(record: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key);
}

export function resolveAlignmentTier(normalizedScore: number): AlignmentTier {
	if (!Number.isFinite(normalizedScore) || normalizedScore < ALIGNMENT_TIER_THRESHOLDS.weaklyAligned) {
		return 'not-aligned';
	}
	if (normalizedScore < ALIGNMENT_TIER_THRESHOLDS.aligned) return 'weakly-aligned';
	if (normalizedScore < ALIGNMENT_TIER_THRESHOLDS.stronglyAligned) return 'aligned';
	if (normalizedScore < ALIGNMENT_TIER_THRESHOLDS.locked) return 'strongly-aligned';
	return 'locked';
}

export function scoreEndingAlignment(
	entries: readonly EndingAlignmentEntry[],
	config?: Partial<EndingAlignmentScoringConfig>
): EndingAlignmentResult {
	const resolved = resolveConfig(config);
	const {
		maxPoints,
		transitionWeights,
		actPhaseWeights,
		goodBadDiscountFactor,
		bittersweetSynergyFactor,
		alternativeMultiplier,
		minEffectiveScore,
		lockEffectiveScore,
	} = resolved;

	const rawScores: Record<EndingType, number> = {
		good: 0,
		bad: 0,
		bittersweet: 0,
		alternative: 0,
	};

	for (const entry of entries) {
		if (!isValidEndingType(entry.alignment)) continue;
		if (!entry.actPhase || !hasOwnKey(actPhaseWeights, entry.actPhase)) continue;
		if (!hasOwnKey(transitionWeights, entry.transitionKind)) continue;
		if (!Number.isFinite(entry.points) || entry.points <= 0) continue;
		if (!Number.isFinite(maxPoints) || maxPoints <= 0) continue;

		const clampedPoints = Math.min(entry.points, maxPoints);
		const phaseWeight = actPhaseWeights[entry.actPhase];
		const transitionWeight = transitionWeights[entry.transitionKind];
		rawScores[entry.alignment] += (clampedPoints / maxPoints) * phaseWeight * transitionWeight;
	}

	const rawGood = rawScores.good;
	const rawBad = rawScores.bad;
	const rawBittersweet = rawScores.bittersweet;
	const rawAlternative = rawScores.alternative;

	let effectiveBittersweet = rawBittersweet;
	if (rawBittersweet > 0 && rawGood > 0 && rawBad > 0) {
		const pairedVolume = Math.min(rawGood, rawBad);
		const balanceRatio = pairedVolume / Math.max(rawGood, rawBad);
		effectiveBittersweet = rawBittersweet + bittersweetSynergyFactor * balanceRatio * Math.min(rawBittersweet, pairedVolume);
	}

	const effectiveScores: Record<EndingType, number> = {
		good: Math.max(0, rawGood - goodBadDiscountFactor * rawBad) || 0,
		bad: Math.max(0, rawBad - goodBadDiscountFactor * rawGood) || 0,
		bittersweet: effectiveBittersweet || 0,
		alternative: Math.max(0, rawAlternative * alternativeMultiplier) || 0,
	};

	const ranked = ENDING_TYPES.map((ending) => ({ ending, score: effectiveScores[ending] })).sort((a, b) => b.score - a.score);
	const top = ranked[0];
	const second = ranked[1];

	const span = lockEffectiveScore - minEffectiveScore;
	const absoluteStrength = span > 0 ? clamp01((top.score - minEffectiveScore) / span) : 0;
	const dominance = top.score <= 0 || top.score - second.score <= TIE_EPSILON ? 0 : (top.score - second.score) / top.score;
	const normalizedScore = Math.min(absoluteStrength, dominance);
	const tier = resolveAlignmentTier(normalizedScore);
	const winner = tier === 'not-aligned' ? null : top.ending;

	return {
		winner,
		tier,
		normalizedScore,
		absoluteStrength,
		dominance,
		rawScores,
		effectiveScores,
	};
}
