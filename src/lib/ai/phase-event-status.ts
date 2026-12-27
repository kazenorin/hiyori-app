import { normalizePhaseEventTitle, reconcilePhaseEventStates, type PhaseEventEntry } from './phase-event-parser';
import type { ActPhase, EndingType } from './narrative-types';
export { getUnmatchedResolvedPhaseEventStates, reconcilePhaseEventStates } from './phase-event-parser';

export const PHASE_EVENT_STATUSES = ['untriggered', 'active', 'resolved'] as const;
export type PhaseEventStatus = (typeof PHASE_EVENT_STATUSES)[number];

export const PHASE_EVENT_ALIGNMENT_MIN_POINTS = 1;
export const PHASE_EVENT_ALIGNMENT_MAX_POINTS = 5;

export interface PhaseEventAlignmentAssignment {
	alignment: EndingType;
	points: number;
}

export type PhaseEventTransitionKind = 'activating' | 'resolving';

export function getPhaseEventTransitionKind(toStatus: PhaseEventStatus): PhaseEventTransitionKind | null {
	if (toStatus === 'active') return 'activating';
	if (toStatus === 'resolved') return 'resolving';
	return null;
}

/** Persisted or in-run status transition recorded for a single Phase Event. */
export interface PhaseEventTransition {
	title: string;
	normalizedTitle: string;
	fromStatus: PhaseEventStatus;
	toStatus: PhaseEventStatus;
	sceneNumber: number;
	actPhase?: ActPhase;
	endingAlignment?: PhaseEventAlignmentAssignment;
}

/** Resolved status of a tracked Phase Event within the current act phase. */
export interface ResolvedPhaseEventState {
	title: string;
	normalizedTitle: string;
	status: Exclude<PhaseEventStatus, 'untriggered'>;
	activatedScene?: number;
	resolvedScene?: number;
	updatedScene: number;
}

export type PhaseEventTransitionValidation =
	| { ok: true }
	| { ok: false; reason: 'status-mismatch'; actual: PhaseEventStatus; provided: PhaseEventStatus }
	| { ok: false; reason: 'same-status'; status: PhaseEventStatus }
	| { ok: false; reason: 'already-resolved' }
	| { ok: false; reason: 'invalid-transition'; actual: PhaseEventStatus; target: PhaseEventStatus; allowed: readonly PhaseEventStatus[] };

const ALLOWED_TRANSITIONS: Record<PhaseEventStatus, readonly PhaseEventStatus[]> = {
	untriggered: ['active', 'resolved'],
	active: ['resolved'],
	resolved: [],
};

/**
 * Reduce chronological phase-event transitions (since the last act-phase transition) into each
 * event's latest active/resolved state. Rewinding or deleting later turns simply omits those rows
 * and restores the earlier state cleanly.
 */
export function reducePhaseEventTransitions(transitions: readonly PhaseEventTransition[]): ResolvedPhaseEventState[] {
	const states = new Map<string, ResolvedPhaseEventState>();
	for (const transition of transitions) {
		const key = transition.normalizedTitle || normalizePhaseEventTitle(transition.title, '');
		if (!key) continue;
		if (transition.toStatus === 'untriggered') {
			states.delete(key);
			continue;
		}
		const prev = states.get(key);
		const next: ResolvedPhaseEventState = {
			title: transition.title,
			normalizedTitle: key,
			status: transition.toStatus,
			activatedScene: transition.toStatus === 'active' ? (prev?.activatedScene ?? transition.sceneNumber) : prev?.activatedScene,
			resolvedScene: transition.toStatus === 'resolved' ? transition.sceneNumber : undefined,
			updatedScene: transition.sceneNumber,
		};
		states.set(key, next);
	}
	return [...states.values()];
}

export function validatePhaseEventTransition(
	actualStatus: PhaseEventStatus,
	fromStatus: PhaseEventStatus,
	toStatus: PhaseEventStatus
): PhaseEventTransitionValidation {
	if (actualStatus !== fromStatus) {
		return { ok: false, reason: 'status-mismatch', actual: actualStatus, provided: fromStatus };
	}
	if (fromStatus === toStatus) {
		return { ok: false, reason: 'same-status', status: actualStatus };
	}
	const allowed = ALLOWED_TRANSITIONS[actualStatus];
	if (actualStatus === 'resolved') {
		return { ok: false, reason: 'already-resolved' };
	}
	if (!allowed.includes(toStatus)) {
		return { ok: false, reason: 'invalid-transition', actual: actualStatus, target: toStatus, allowed };
	}
	return { ok: true };
}

/** Run-scoped tracker collecting validated status transitions during the Writer phase. */
export interface PhaseEventRunTracker {
	readonly initialStates: ReadonlyMap<string, ResolvedPhaseEventState>;
	reconcile(events: readonly PhaseEventEntry[]): void;
	getTransitions(): PhaseEventTransition[];
	resetTurn(): void;
	getCurrentStatus(normalizedTitle: string): PhaseEventStatus;
	recordTransition(transition: PhaseEventTransition): void;
}

export function createPhaseEventRunTracker(
	initialStates: ReadonlyMap<string, ResolvedPhaseEventState> | readonly ResolvedPhaseEventState[] = []
): PhaseEventRunTracker {
	const initialMap = new Map<string, ResolvedPhaseEventState>();
	if ('get' in initialStates) {
		for (const [key, value] of initialStates) initialMap.set(key, value);
	} else {
		for (const state of initialStates) initialMap.set(state.normalizedTitle, state);
	}

	let turnTransitions: PhaseEventTransition[] = [];
	const liveStatuses = new Map<string, PhaseEventStatus>();

	const resetLiveStatuses = () => {
		liveStatuses.clear();
		for (const [key, state] of initialMap) {
			liveStatuses.set(key, state.status);
		}
	};
	resetLiveStatuses();

	return {
		initialStates: initialMap,
		reconcile: (events: readonly PhaseEventEntry[]) => {
			const reconciled = reconcilePhaseEventStates(events, [...initialMap.values()]);
			initialMap.clear();
			for (const [key, state] of reconciled) initialMap.set(key, state);
			turnTransitions = [];
			resetLiveStatuses();
		},
		getTransitions: () => [...turnTransitions],
		resetTurn: () => {
			turnTransitions = [];
			resetLiveStatuses();
		},
		getCurrentStatus: (normalizedTitle: string) => liveStatuses.get(normalizedTitle) ?? 'untriggered',
		recordTransition: (transition: PhaseEventTransition) => {
			turnTransitions.push(transition);
			liveStatuses.set(transition.normalizedTitle, transition.toStatus);
		},
	};
}
