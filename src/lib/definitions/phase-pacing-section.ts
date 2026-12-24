import { ls } from '#lib/localization/index.ts';
import type { PhasePacing, PhasePacingStatus } from '#lib/ai/act-phase-pacing.ts';
import { getNextActPhase, type ActPhase } from '#lib/ai/narrative-types.ts';
import { actPlotHeader, upcomingScenePlotHeader } from './common-headers.ts';
import { getLocalizedActPhase, sceneCountLabel } from './pipeline-prompts.ts';

export type PhasePacingRole = 'writer' | 'gameMaster' | 'plotPlanner';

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

const ROLE_GUIDANCE_KEYS: Partial<Record<PhasePacingRole, Partial<Record<PhasePacingStatus, string>>>> = {
	writer: {
		review: 'pipeline.phasePacing.guidance.roles.writer.review',
	},
	gameMaster: {
		review: 'pipeline.phasePacing.guidance.roles.gameMaster.review',
	},
	plotPlanner: {
		over: 'pipeline.phasePacing.guidance.roles.plotPlanner.over',
		review: 'pipeline.phasePacing.guidance.roles.plotPlanner.review',
	},
};

const ROLE_CLIMAX_REVIEW_KEYS: Partial<Record<PhasePacingRole, string>> = {
	gameMaster: 'pipeline.phasePacing.guidance.roles.gameMaster.reviewClimax',
	plotPlanner: 'pipeline.phasePacing.guidance.roles.plotPlanner.reviewClimax',
};

/** Localized count, or the localized "unavailable" value when the signal has no number. */
function pacingCount(value: number | null): string {
	return value === null ? ls('pipeline.phasePacing.labels.unavailable') : sceneCountLabel(value);
}

function resolveNextTarget(phase: ActPhase | null): string {
	if (!phase) return ls('pipeline.phasePacing.targets.fallback');
	const nextPhase = getNextActPhase(phase);
	if (!nextPhase) return ls('pipeline.phasePacing.targets.actConclusion');
	const key = phase === 'falling-action' ? 'pipeline.phasePacing.targets.fallingActionNext' : 'pipeline.phasePacing.targets.nextPhase';
	return ls(key, { phase: getLocalizedActPhase(nextPhase) });
}

/**
 * Render the status-specific pacing guidance with phase-aware target, Climax exception,
 * and optional role-specific execution tactics.
 */
export function formatPhasePacingGuidance(pacing: PhasePacing, role?: PhasePacingRole): string {
	if (pacing.status === 'unavailable') {
		return ls(GUIDANCE_KEYS.unavailable).trim();
	}
	const params = {
		nextTarget: resolveNextTarget(pacing.phase),
		actPlotHeader: actPlotHeader(),
		upcomingScenePlotHeader: upcomingScenePlotHeader(),
	};
	const isClimax = pacing.phase === 'climax';
	const climaxException =
		isClimax && pacing.status === 'review' ? `\n\n${ls('pipeline.phasePacing.guidance.reviewClimaxException').trim()}` : '';

	const blocks = [ls(GUIDANCE_KEYS[pacing.status], { ...params, climaxException }).trim()];

	if (isClimax && pacing.status === 'over') {
		blocks.push(ls('pipeline.phasePacing.guidance.overClimaxException').trim());
	}

	if (role) {
		const roleKey = ROLE_GUIDANCE_KEYS[role]?.[pacing.status];
		if (roleKey) {
			blocks.push(ls(roleKey, params).trim());
		}
		if (isClimax && pacing.status === 'review') {
			const climaxRoleKey = ROLE_CLIMAX_REVIEW_KEYS[role];
			if (climaxRoleKey) {
				blocks.push(ls(climaxRoleKey, params).trim());
			}
		}
	}

	return blocks.join('\n\n');
}

/**
 * Render the phase-pacing facts and conditional policy shown to the phase-event Writer,
 * Game Master, and Plot Planner. Returns '' when no pacing object exists.
 */
export function formatPhasePacingSection(pacing: PhasePacing | null, role?: PhasePacingRole): string {
	if (!pacing) return '';

	const unavailable = ls('pipeline.phasePacing.labels.unavailable');
	const isUnavailable = pacing.status === 'unavailable';
	const isWithin = pacing.status === 'within';
	const phase = pacing.phase ? getLocalizedActPhase(pacing.phase) : unavailable;

	const numericFields: Array<[string, number | null]> = [
		['pipeline.phasePacing.labels.referenceAllocation', pacing.referenceScenes],
		['pipeline.phasePacing.labels.scenesInPhase', pacing.scenesInPhase],
		...(isWithin
			? []
			: ([
					['pipeline.phasePacing.labels.overBy', pacing.overBy],
					['pipeline.phasePacing.labels.grace', pacing.graceScenes],
				] as Array<[string, number | null]>)),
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
	lines.push(...bullets, '', `#### ${ls('pipeline.phasePacing.guidanceHeading')}`, '', formatPhasePacingGuidance(pacing, role));

	return lines.join('\n');
}
