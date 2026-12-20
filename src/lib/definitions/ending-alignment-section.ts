import { ls } from '#lib/localization/index.ts';
import type { ActPhase } from '#lib/ai/narrative-types.ts';
import type { AlignmentTier, EndingAlignmentResult } from '#lib/ai/ending-alignment-scoring.ts';
import { getLocalizedActPhase } from './pipeline-prompts.ts';

export type AlignmentNarrativeStage = 'early' | 'climax' | 'fallingAction' | 'resolution';

const TIER_KEYS: Record<AlignmentTier, string> = {
	'not-aligned': 'notAligned',
	'weakly-aligned': 'weaklyAligned',
	aligned: 'aligned',
	'strongly-aligned': 'stronglyAligned',
	locked: 'locked',
};

export function resolveAlignmentStage(phase: ActPhase | null): AlignmentNarrativeStage {
	if (phase === 'climax') return 'climax';
	if (phase === 'falling-action') return 'fallingAction';
	if (phase === 'resolution') return 'resolution';
	return 'early';
}

export function getEndingAlignmentDescription(
	result: Pick<EndingAlignmentResult, 'winner' | 'tier'>,
	currentPhase: ActPhase | null
): string {
	const stage = resolveAlignmentStage(currentPhase);
	if (result.tier === 'not-aligned' || result.winner === null) {
		return ls(`pipeline.endingAlignment.descriptions.${stage}.notAligned`);
	}
	const ending = ls(`common.descriptions.endings.${result.winner}`);
	return ls(`pipeline.endingAlignment.descriptions.${stage}.${TIER_KEYS[result.tier]}`, {
		ending,
		endingType: result.winner,
	});
}

/**
 * Render the shared ending-alignment facts and conditional guidance shown to the Writer, Game
 * Master, and Plot Planner. Returns '' when no alignment result exists.
 */
export function formatEndingAlignmentSection(
	result: Pick<EndingAlignmentResult, 'winner' | 'tier'> | null,
	currentPhase: ActPhase | null
): string {
	if (!result) return '';

	const isUnaligned = result.tier === 'not-aligned' || result.winner === null;
	const trajectory = isUnaligned
		? ls('pipeline.endingAlignment.tiers.notAligned')
		: ls('pipeline.endingAlignment.labels.trajectoryAligned', {
				tier: ls(`pipeline.endingAlignment.tiers.${TIER_KEYS[result.tier]}`),
				ending: ls(`common.descriptions.endings.${result.winner}`),
			});

	const bullets = [`- ${ls('pipeline.endingAlignment.labels.trajectory', { trajectory })}`];
	if (currentPhase !== null) {
		bullets.push(`- ${ls('pipeline.endingAlignment.labels.currentPhase', { phase: getLocalizedActPhase(currentPhase) })}`);
	}

	const lines = [
		`### ${ls('pipeline.endingAlignment.heading')}`,
		'',
		ls('pipeline.endingAlignment.framing'),
		'',
		...bullets,
		'',
		getEndingAlignmentDescription(result, currentPhase).trim(),
	];

	return lines.join('\n');
}
