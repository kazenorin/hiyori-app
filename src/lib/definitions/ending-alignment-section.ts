import { ls } from '#lib/localization/index.ts';
import type { ActPhase } from '#lib/ai/narrative-types.ts';
import type { AlignmentTier, EndingAlignmentResult } from '#lib/ai/ending-alignment-scoring.ts';
import { lsWithHeaderPlaceholders } from './common-headers.ts';
import { getLocalizedActPhase } from './pipeline-prompts.ts';

export type AlignmentNarrativeStage = 'early' | 'climax' | 'fallingAction' | 'resolution';
export type EndingAlignmentRole = 'writer' | 'gameMaster' | 'plotPlanner';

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
	currentPhase: ActPhase | null,
	role: EndingAlignmentRole = 'writer'
): string {
	const stage = resolveAlignmentStage(currentPhase);
	const isUnaligned = result.tier === 'not-aligned' || result.winner === null;
	const tierKey = isUnaligned ? TIER_KEYS['not-aligned'] : TIER_KEYS[result.tier];
	const descriptionKey =
		stage === 'resolution' && role !== 'writer'
			? `pipeline.endingAlignment.descriptions.roles.${role}.resolution.${tierKey}`
			: `pipeline.endingAlignment.descriptions.${stage}.${tierKey}`;
	const params =
		isUnaligned || result.winner === null
			? undefined
			: {
					ending: ls(`common.descriptions.endings.${result.winner}`),
					endingType: result.winner,
				};
	const description = lsWithHeaderPlaceholders(descriptionKey, params);
	if (stage === 'fallingAction' && role === 'plotPlanner') {
		return `${description}\n\n${lsWithHeaderPlaceholders('pipeline.endingAlignment.descriptions.roles.plotPlanner.fallingAction')}`;
	}
	return description;
}

/**
 * Render the shared ending-alignment facts and conditional guidance shown to the Writer, Game
 * Master, and Plot Planner. Returns '' when no alignment result exists.
 */
export function formatEndingAlignmentSection(
	result: Pick<EndingAlignmentResult, 'winner' | 'tier'> | null,
	currentPhase: ActPhase | null,
	role: EndingAlignmentRole = 'writer'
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
		getEndingAlignmentDescription(result, currentPhase, role).trim(),
	];

	return lines.join('\n');
}
