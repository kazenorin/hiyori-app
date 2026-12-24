import { ls } from '#lib/localization/index.ts';
import type { PhasePacing, PhasePacingStatus } from '#lib/ai/act-phase-pacing.ts';
import { getLocalizedActPhase, sceneCountLabel } from './pipeline-prompts.ts';
import { actPlotHeader } from './common-headers.ts';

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
	const isUnavailable = pacing.status === 'unavailable';
	const phase = pacing.phase ? getLocalizedActPhase(pacing.phase) : unavailable;

	const numericFields: Array<[string, number | null]> = [
		['pipeline.phasePacing.labels.referenceAllocation', pacing.referenceScenes],
		['pipeline.phasePacing.labels.scenesInPhase', pacing.scenesInPhase],
		['pipeline.phasePacing.labels.overBy', pacing.overBy],
		['pipeline.phasePacing.labels.grace', pacing.graceScenes],
	];

	const bullets = [
		`- ${ls('pipeline.phasePacing.labels.status', { status: ls(STATUS_KEYS[pacing.status]) })}`,
		`- ${ls('pipeline.phasePacing.labels.currentPhase', { phase })}`,
		...numericFields
			.filter(([, value]) => !isUnavailable || value !== null)
			.map(([key, value]) => `- ${ls(key, { scenes: pacingCount(value) })}`),
	];

	const lines = [`### ${ls('pipeline.phasePacing.heading')}`, ''];
	if (!isUnavailable) {
		lines.push(ls('pipeline.phasePacing.guidance.shared'), '');
	}
	lines.push(
		...bullets,
		'',
		`#### ${ls('pipeline.phasePacing.guidanceHeading')}`,
		'',
		ls(GUIDANCE_KEYS[pacing.status], { actPlotHeader: actPlotHeader() }).trim()
	);

	return lines.join('\n');
}
