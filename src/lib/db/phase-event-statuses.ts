import type { Database } from './types';
import { getDatabase } from './database';
import type { AssistantContext } from '#lib/ai/pipeline/types.ts';
import { normalizePhaseEventTitle } from '#lib/ai/phase-event-parser.ts';
import type { PhaseEventStatus, PhaseEventTransition } from '#lib/ai/phase-event-status.ts';

export interface PhaseEventStatusRecord {
	id: string;
	actLineId: string;
	messageId: string;
	messageSequence: number;
	eventTitle: string;
	fromStatus: PhaseEventStatus;
	toStatus: PhaseEventStatus;
	sceneNumber: number;
	createdAt: number;
}

interface PhaseEventStatusRow {
	id: string;
	act_line_id: string;
	message_id: string;
	message_sequence: number;
	event_title: string;
	from_status: string;
	to_status: string;
	scene_number: number;
	created_at: number;
}

const STATUS_COLUMNS = 'id, act_line_id, message_id, message_sequence, event_title, from_status, to_status, scene_number, created_at';

function rowToPhaseEventStatus(row: PhaseEventStatusRow): PhaseEventStatusRecord {
	return {
		id: row.id,
		actLineId: row.act_line_id,
		messageId: row.message_id,
		messageSequence: row.message_sequence,
		eventTitle: row.event_title,
		fromStatus: row.from_status as PhaseEventStatus,
		toStatus: row.to_status as PhaseEventStatus,
		sceneNumber: row.scene_number,
		createdAt: row.created_at,
	};
}

async function insertPhaseEventStatusRecords(db: Database, rows: PhaseEventStatusRecord[]): Promise<void> {
	if (rows.length === 0) return;
	const placeholders = rows
		.map(
			(_, i) =>
				`($${i * 9 + 1}, $${i * 9 + 2}, $${i * 9 + 3}, $${i * 9 + 4}, $${i * 9 + 5}, $${i * 9 + 6}, $${i * 9 + 7}, $${i * 9 + 8}, $${i * 9 + 9})`
		)
		.join(', ');
	const params = rows.flatMap((row) => [
		row.id,
		row.actLineId,
		row.messageId,
		row.messageSequence,
		row.eventTitle,
		row.fromStatus,
		row.toStatus,
		row.sceneNumber,
		row.createdAt,
	]);
	await db.execute(`INSERT INTO phase_event_statuses (${STATUS_COLUMNS}) VALUES ${placeholders}`, params);
}

export async function recordPhaseEventStatuses(
	actLineId: string,
	assistant: AssistantContext,
	transitions: readonly PhaseEventTransition[]
): Promise<void> {
	if (transitions.length === 0) return;
	const db = getDatabase();
	const now = Date.now();
	const rows: PhaseEventStatusRecord[] = transitions.map((transition, i) => ({
		id: crypto.randomUUID(),
		actLineId,
		messageId: assistant.messageId,
		messageSequence: assistant.messageSequence,
		eventTitle: transition.title,
		fromStatus: transition.fromStatus,
		toStatus: transition.toStatus,
		sceneNumber: transition.sceneNumber,
		createdAt: now + i,
	}));
	await insertPhaseEventStatusRecords(db, rows);
}

export async function hasPhaseEventStatusesForMessage(actLineId: string, messageId: string): Promise<boolean> {
	const db = getDatabase();
	const rows = await db.select<{ cnt: number }[]>(
		'SELECT COUNT(*) as cnt FROM phase_event_statuses WHERE act_line_id = $1 AND message_id = $2',
		[actLineId, messageId]
	);
	return rows.length > 0 && rows[0].cnt > 0;
}

export async function deletePhaseEventStatusesForMessage(actLineId: string, messageId: string): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM phase_event_statuses WHERE act_line_id = $1 AND message_id = $2', [actLineId, messageId]);
}

export async function deletePhaseEventStatusesFromSequence(actLineId: string, minSequence: number): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM phase_event_statuses WHERE act_line_id = $1 AND message_sequence >= $2', [actLineId, minSequence]);
}

export async function deletePhaseEventStatusesForActLine(actLineId: string): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM phase_event_statuses WHERE act_line_id = $1', [actLineId]);
}

export async function clonePhaseEventStatuses(
	fromLineId: string,
	toLineId: string,
	upToSequence: number,
	remappedMessageIds?: ReadonlyMap<string, string>
): Promise<void> {
	const db = getDatabase();
	const rows = await db.select<PhaseEventStatusRow[]>(
		`SELECT ${STATUS_COLUMNS} FROM phase_event_statuses WHERE act_line_id = $1 AND message_sequence <= $2`,
		[fromLineId, upToSequence]
	);
	if (rows.length === 0) return;
	await insertPhaseEventStatusRecords(
		db,
		rows.map((row) => {
			const status = rowToPhaseEventStatus(row);
			return {
				...status,
				id: crypto.randomUUID(),
				actLineId: toLineId,
				messageId: remappedMessageIds?.get(status.messageId) ?? status.messageId,
			};
		})
	);
}

/**
 * Load chronological Phase Event status transitions within the current act phase.
 * Scopes by `(act_line_id, message_sequence)` after the latest `act-phase-transition` in
 * `act_line_events` so transitions align cleanly across forks, rewinds, and resumes.
 *
 * - `beforeSequence`: pre-turn state for a live/resumed turn at `assistantSequence` (excludes both
 *   transitions and phase advances at `>= beforeSequence`).
 * - `upToSequence`: state as of a completed message at `upToSequence` (includes transitions at
 *   `<= upToSequence` while scoping to the phase active during that scene, i.e. phase transitions
 *   strictly before `upToSequence`).
 * - `phaseBoundaryAtOrBefore` (with optional `upToSequence`): scopes to the phase active at
 *   `<= phaseBoundaryAtOrBefore` (so a same-turn phase advance starts the new phase with no
 *   statuses); omit `upToSequence` only when no later phase transition exists after that boundary.
 * - Neither: latest state for the next turn at the tip of the act line.
 */
export type PhaseEventTransitionQueryOptions =
	| { beforeSequence: number; upToSequence?: never; phaseBoundaryAtOrBefore?: never }
	| { upToSequence: number; beforeSequence?: never; phaseBoundaryAtOrBefore?: never }
	| { phaseBoundaryAtOrBefore: number; upToSequence?: number; beforeSequence?: never };

export async function getPhaseEventTransitionsForCurrentPhase(
	actLineId: string,
	options?: PhaseEventTransitionQueryOptions
): Promise<PhaseEventTransition[]> {
	const db = getDatabase();
	let rows: Pick<PhaseEventStatusRow, 'event_title' | 'from_status' | 'to_status' | 'scene_number'>[];

	if (options?.phaseBoundaryAtOrBefore !== undefined) {
		const params: unknown[] = [actLineId, options.phaseBoundaryAtOrBefore];
		let upToFilter = '';
		if (options.upToSequence !== undefined) {
			params.push(options.upToSequence);
			upToFilter = ` AND pes.message_sequence <= $${params.length}`;
		}
		rows = await db.select<Pick<PhaseEventStatusRow, 'event_title' | 'from_status' | 'to_status' | 'scene_number'>[]>(
			`WITH last_phase_transition AS (
				SELECT MAX(message_sequence) AS max_seq
				FROM act_line_events
				WHERE act_line_id = $1 AND event = 'act-phase-transition' AND message_sequence <= $2
			)
			SELECT pes.event_title, pes.from_status, pes.to_status, pes.scene_number
			FROM phase_event_statuses pes
			CROSS JOIN last_phase_transition lpt
			WHERE pes.act_line_id = $1
			  AND pes.message_sequence > COALESCE(lpt.max_seq, 0)${upToFilter}
			ORDER BY pes.message_sequence ASC, pes.created_at ASC`,
			params
		);
	} else if (options?.beforeSequence !== undefined) {
		rows = await db.select<Pick<PhaseEventStatusRow, 'event_title' | 'from_status' | 'to_status' | 'scene_number'>[]>(
			`WITH last_phase_transition AS (
				SELECT MAX(message_sequence) AS max_seq
				FROM act_line_events
				WHERE act_line_id = $1 AND event = 'act-phase-transition' AND message_sequence < $2
			)
			SELECT pes.event_title, pes.from_status, pes.to_status, pes.scene_number
			FROM phase_event_statuses pes
			CROSS JOIN last_phase_transition lpt
			WHERE pes.act_line_id = $1
			  AND pes.message_sequence > COALESCE(lpt.max_seq, 0)
			  AND pes.message_sequence < $2
			ORDER BY pes.message_sequence ASC, pes.created_at ASC`,
			[actLineId, options.beforeSequence]
		);
	} else if (options?.upToSequence !== undefined) {
		rows = await db.select<Pick<PhaseEventStatusRow, 'event_title' | 'from_status' | 'to_status' | 'scene_number'>[]>(
			`WITH last_phase_transition AS (
				SELECT MAX(message_sequence) AS max_seq
				FROM act_line_events
				WHERE act_line_id = $1 AND event = 'act-phase-transition' AND message_sequence < $2
			)
			SELECT pes.event_title, pes.from_status, pes.to_status, pes.scene_number
			FROM phase_event_statuses pes
			CROSS JOIN last_phase_transition lpt
			WHERE pes.act_line_id = $1
			  AND pes.message_sequence > COALESCE(lpt.max_seq, 0)
			  AND pes.message_sequence <= $2
			ORDER BY pes.message_sequence ASC, pes.created_at ASC`,
			[actLineId, options.upToSequence]
		);
	} else {
		rows = await db.select<Pick<PhaseEventStatusRow, 'event_title' | 'from_status' | 'to_status' | 'scene_number'>[]>(
			`WITH last_phase_transition AS (
				SELECT MAX(message_sequence) AS max_seq
				FROM act_line_events
				WHERE act_line_id = $1 AND event = 'act-phase-transition'
			)
			SELECT pes.event_title, pes.from_status, pes.to_status, pes.scene_number
			FROM phase_event_statuses pes
			CROSS JOIN last_phase_transition lpt
			WHERE pes.act_line_id = $1
			  AND pes.message_sequence > COALESCE(lpt.max_seq, 0)
			ORDER BY pes.message_sequence ASC, pes.created_at ASC`,
			[actLineId]
		);
	}

	return rows.map((row) => ({
		title: row.event_title,
		normalizedTitle: normalizePhaseEventTitle(row.event_title, ''),
		fromStatus: row.from_status as PhaseEventStatus,
		toStatus: row.to_status as PhaseEventStatus,
		sceneNumber: row.scene_number,
	}));
}

export async function getPhaseEventStatusRowsForActLines(actLineIds: string[]): Promise<PhaseEventStatusRecord[]> {
	if (actLineIds.length === 0) return [];
	const db = getDatabase();
	const placeholder = actLineIds.map((_, i) => `$${i + 1}`).join(', ');
	const rows = await db.select<PhaseEventStatusRow[]>(
		`SELECT ${STATUS_COLUMNS} FROM phase_event_statuses WHERE act_line_id IN (${placeholder})`,
		actLineIds
	);
	return rows.map(rowToPhaseEventStatus);
}

export async function insertPhaseEventStatusRows(rows: PhaseEventStatusRecord[]): Promise<void> {
	await insertPhaseEventStatusRecords(getDatabase(), rows);
}
