import { ls } from '#lib/localization/index.ts';
import type { PhasePacing, PhasePacingStatus } from '#lib/ai/act-phase-pacing.ts';
import { getLocalizedActPhase, sceneCountLabel } from './pipeline-prompts.ts';

const STATUS_KEYS: Record<PhasePacingStatus, string> = {
	unavailable: 'pipeline.phasePacing.statuses.unavailable',
	within: 'pipeline.phasePacing.statuses.within',
	over: 'pipeline.phasePacing.statuses.over',
	review: 'pipeline.phasePacing.statuses.review',
};

const GUIDANCE_KEYS: Record<PhasePacingStatus, string> = {
	unavailable: 'pipeline.phasePacing.guidance.unavailable',
	within: 'pipeline.phasePacing.guidance.within',
	over: 'pipeline.phasePacing.guidance.over',
	review: 'pipeline.phasePacing.guidance.review',
};

/** Localized count, or the localized "unavailable" value when the signal has no number. */
function pacingCount(value: number | null): string {
	return value === null ? ls('pipeline.phasePacing.labels.unavailable') : sceneCountLabel(value);
}

/**
 * Render the shared phase-pacing facts and conditional policy shown to the phase-event Writer,
 * Game Master, and Plot Planner. Returns '' when no pacing object exists.
 */
export function formatPhasePacingSection(pacing: PhasePacing | null): string {
	if (!pacing) return '';

	const unavailable = ls('pipeline.phasePacing.labels.unavailable');
	const facts = {
		phase: pacing.phase ? getLocalizedActPhase(pacing.phase) : unavailable,
		reference: pacingCount(pacing.referenceScenes),
		scenes: pacingCount(pacing.scenesInPhase),
		overBy: pacingCount(pacing.overBy),
		grace: pacingCount(pacing.graceScenes),
	};

	return [
		`### ${ls('pipeline.phasePacing.heading')}`,
		'',
		ls('pipeline.phasePacing.guidance.shared'),
		'',
		`- ${ls('pipeline.phasePacing.labels.status', { status: ls(STATUS_KEYS[pacing.status]) })}`,
		`- ${ls('pipeline.phasePacing.labels.currentPhase', { phase: facts.phase })}`,
		`- ${ls('pipeline.phasePacing.labels.referenceAllocation', { scenes: facts.reference })}`,
		`- ${ls('pipeline.phasePacing.labels.scenesInPhase', { scenes: facts.scenes })}`,
		`- ${ls('pipeline.phasePacing.labels.overBy', { scenes: facts.overBy })}`,
		`- ${ls('pipeline.phasePacing.labels.grace', { scenes: facts.grace })}`,
		'',
		ls(GUIDANCE_KEYS[pacing.status]).trim(),
	].join('\n');
}
