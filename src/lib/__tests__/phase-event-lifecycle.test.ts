import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from './helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

let testDb: ReturnType<typeof createTestDatabase>;

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import * as stories from '#lib/db/stories.ts';
import * as acts from '#lib/db/acts.ts';
import * as actLines from '#lib/db/act-lines.ts';
import * as messages from '#lib/db/messages.ts';
import * as phaseEventStatuses from '#lib/db/phase-event-statuses.ts';
import {
	reducePhaseEventTransitions,
	type PhaseEventAlignmentAssignment,
	type PhaseEventTransition,
} from '#lib/ai/phase-event-status.ts';
import type { ActPhase } from '#lib/ai/narrative-types.ts';

async function seedScene(actLineId: string, id: string, sequence: number, sceneNumber: number) {
	await messages.createMessage({ id, role: 'assistant', content: `Scene ${sceneNumber}`, sceneNumber });
	await actLines.addMessageToLine(actLineId, id, sequence);
}

function transition(
	title: string,
	fromStatus: PhaseEventTransition['fromStatus'],
	toStatus: PhaseEventTransition['toStatus'],
	sceneNumber: number
): PhaseEventTransition {
	return { title, normalizedTitle: title.toLowerCase(), fromStatus, toStatus, sceneNumber };
}

function alignedTransition(
	title: string,
	fromStatus: PhaseEventTransition['fromStatus'],
	toStatus: PhaseEventTransition['toStatus'],
	sceneNumber: number,
	actPhase: ActPhase,
	endingAlignment: PhaseEventAlignmentAssignment
): PhaseEventTransition {
	return { ...transition(title, fromStatus, toStatus, sceneNumber), actPhase, endingAlignment };
}

function stripTimestamps<T extends { id: string; createdAt: number }>(entries: readonly T[]) {
	return entries.map(({ id: _id, createdAt: _createdAt, ...entry }) => entry);
}

describe('phase-event status SQLite lifecycle', () => {
	let storyId: string;
	let actId: string;
	let lineId: string;

	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
		const story = await stories.createStory('story-1', 'Test Story', 'en');
		storyId = story.id;
		const act = await acts.createAct('act-1', storyId, 'Act 1', 1);
		actId = act.id;
		lineId = 'line-main';
		await actLines.createActLine(lineId, actId, 'Main', true, 'phaseEvent');
	});

	afterEach(() => {
		testDb.close();
	});

	it('scopes transitions after act-phase-transition, handles same-turn advance-phase on resume and UI view, and preserves across plot refreshes', async () => {
		// seq 0 has seeded act-phase-transition = 'introduction'
		await seedScene(lineId, 'm1', 1, 1);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm1', messageSequence: 1 }, 1);

		await seedScene(lineId, 'm2', 3, 2);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm2', messageSequence: 3 }, [
			transition('The Vault', 'untriggered', 'active', 2),
		]);

		// Plot Planner refresh at Scene 3 must NOT clear active events.
		await seedScene(lineId, 'm3', 5, 3);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm3', messageSequence: 5 }, 3);

		const afterRefresh = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { beforeSequence: 7 })
		);
		expect(afterRefresh).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 2, resolvedScene: undefined, updatedScene: 2 },
		]);

		// Scene 4 (seq 7): resolves The Vault AND advances phase to rising-action on the same turn.
		await seedScene(lineId, 'm4', 7, 4);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm4', messageSequence: 7 }, [
			transition('The Vault', 'active', 'resolved', 4),
		]);
		await actLines.recordActPhaseTransition(lineId, { messageId: 'm4', messageSequence: 7 }, 'rising-action');

		// Resuming Scene 4 (beforeSequence: 7) still sees Scene 4's pre-turn state (active since Scene 2).
		const resumedPreTurn = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { beforeSequence: 7 })
		);
		expect(resumedPreTurn).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 2, resolvedScene: undefined, updatedScene: 2 },
		]);

		// UI / GM regen viewing Scene 4 (upToSequence: 7) sees The Vault resolved on Scene 4.
		const asOfScene4 = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { upToSequence: 7 })
		);
		expect(asOfScene4).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'resolved', activatedScene: 2, resolvedScene: 4, updatedScene: 4 },
		]);

		// Next turn Scene 5 (beforeSequence: 9) and tip query start a clean slate for rising-action.
		expect(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { beforeSequence: 9 })).toEqual([]);
		expect(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId)).toEqual([]);
	});

	it('preserves transitions across fork (including fork-point clone), rewind/delete, discard, and export/import round-trip', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm1', messageSequence: 1 }, [
			transition('The Vault', 'untriggered', 'active', 1),
		]);

		await seedScene(lineId, 'm2', 3, 2);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm2', messageSequence: 3 }, [
			transition('The Vault', 'active', 'resolved', 2),
		]);

		// Fork at Scene 2 (fork-point message m2 is cloned to a new id while act_line_events keeps original message_id).
		const forkId = 'line-fork';
		const { remappedMessageIds } = await actLines.branchFromLine(forkId, lineId, 3, actId, 'Fork');
		expect(remappedMessageIds.has('m2')).toBe(true);
		const forkRows = await phaseEventStatuses.getPhaseEventStatusRowsForActLines([forkId]);
		expect(forkRows).toHaveLength(2);
		expect(forkRows.find((row) => row.messageSequence === 3)?.messageId).toBe(remappedMessageIds.get('m2'));

		const forkStates = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(forkId, { upToSequence: 3 })
		);
		expect(forkStates).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'resolved', activatedScene: 1, resolvedScene: 2, updatedScene: 2 },
		]);

		// Rewind Scene 2 on main line -> restores The Vault back to active since Scene 1 without touching fork!
		await actLines.removeMessagesFromActLine(lineId, ['m2']);
		expect((await phaseEventStatuses.getPhaseEventStatusRowsForActLines([lineId])).map((r) => r.messageSequence)).toEqual([1]);
		const rewoundMain = reducePhaseEventTransitions(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId));
		expect(rewoundMain).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 1, resolvedScene: undefined, updatedScene: 1 },
		]);
		const intactFork = reducePhaseEventTransitions(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(forkId));
		expect(intactFork[0]?.status).toBe('resolved');

		// Discard cleanup via deletePhaseEventStatusesForMessage (scoped by actLineId).
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'draft-msg', messageSequence: 5 }, [
			transition('Blood Moon', 'untriggered', 'active', 3),
		]);
		await phaseEventStatuses.deletePhaseEventStatusesForMessage(lineId, 'draft-msg');
		const afterDiscard = reducePhaseEventTransitions(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId));
		expect(afterDiscard.map((s) => s.normalizedTitle)).toEqual(['the vault']);

		// Deleting statuses for a shared pre-fork message ID on one line leaves the forked line intact.
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(lineId, 'm1')).toBe(true);
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(forkId, 'm1')).toBe(true);
		await phaseEventStatuses.deletePhaseEventStatusesForMessage(lineId, 'm1');
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(lineId, 'm1')).toBe(false);
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(forkId, 'm1')).toBe(true);

		// Export / import round-trip preserves intra-turn ordering and values verbatim.
		const exportedStatuses = await phaseEventStatuses.getPhaseEventStatusRowsForActLines([forkId]);
		const importedLineId = 'line-imported';
		await actLines.createActLine(importedLineId, actId, 'Imported', false, 'phaseEvent');
		await phaseEventStatuses.insertPhaseEventStatusRows(
			exportedStatuses.map((status) => ({ ...status, id: crypto.randomUUID(), actLineId: importedLineId }))
		);
		const importedStates = reducePhaseEventTransitions(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(importedLineId));
		expect(importedStates).toEqual(intactFork);
	});

	it('deletes phase event statuses when deleting an act line and reports line-scoped message presence', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm1', messageSequence: 1 }, [
			transition('The Vault', 'untriggered', 'active', 1),
		]);
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(lineId, 'm1')).toBe(true);
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage(lineId, 'missing')).toBe(false);
		expect(await phaseEventStatuses.hasPhaseEventStatusesForMessage('other-line', 'm1')).toBe(false);

		await actLines.deleteActLine(lineId);
		expect(await phaseEventStatuses.getPhaseEventStatusRowsForActLines([lineId])).toEqual([]);
	});

	it('treats a same-turn plot generation as belonging to the advanced phase regardless of insert order', async () => {
		await seedScene(lineId, 'm5', 5, 3);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm5', messageSequence: 5 }, 3);
		await seedScene(lineId, 'm7-before', 7, 4);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm7-before', messageSequence: 7 }, 4);
		await actLines.recordActPhaseTransition(lineId, { messageId: 'm7-before', messageSequence: 7 }, 'rising-action');

		const lineAfter = 'line-plot-after';
		await actLines.createActLine(lineAfter, actId, 'Plot After', false, 'phaseEvent');
		await seedScene(lineAfter, 'm7-after', 7, 4);
		await actLines.recordActPhaseTransition(lineAfter, { messageId: 'm7-after', messageSequence: 7 }, 'rising-action');
		await actLines.recordPlotGeneration(lineAfter, { messageId: 'm7-after', messageSequence: 7 }, 4);

		for (const id of [lineId, lineAfter]) {
			expect(await actLines.getLastPlotGeneration(id)).toBe(4);
			const summary = (await actLines.batchGetActLineEventSummary([id])).get(id);
			expect(summary?.actPhase).toBe('rising-action');
			expect(summary?.lastPlotGeneration).toBe(4);
		}

		// Retired plot-generated (seq 5) must NOT survive a later act-phase-transition (seq 7) with no new plot.
		const lineRetired = 'line-retired-plot';
		await actLines.createActLine(lineRetired, actId, 'Retired Plot', false, 'phaseEvent');
		await seedScene(lineRetired, 'mr5', 5, 3);
		await actLines.recordPlotGeneration(lineRetired, { messageId: 'mr5', messageSequence: 5 }, 3);
		await seedScene(lineRetired, 'mr7', 7, 4);
		await actLines.recordActPhaseTransition(lineRetired, { messageId: 'mr7', messageSequence: 7 }, 'rising-action');
		expect(await actLines.getLastPlotGeneration(lineRetired)).toBeNull();
		const retiredSummary = (await actLines.batchGetActLineEventSummary([lineRetired])).get(lineRetired);
		expect(retiredSummary?.actPhase).toBe('rising-action');
		expect(retiredSummary?.lastPlotGeneration).toBeNull();
	});

	it('scopes hasEventForMessage by actLineId when provided', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm1', messageSequence: 1 }, 1);

		expect(await actLines.hasEventForMessage('m1', 'plot-generated')).toBe(true);
		expect(await actLines.hasEventForMessage('m1', 'plot-generated', lineId)).toBe(true);
		expect(await actLines.hasEventForMessage('m1', 'plot-generated', 'other-line')).toBe(false);
	});

	it('scopes phase and plot queries beforeSequence and resolves exact-sequence transitions', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm1', messageSequence: 1 }, 1);
		await seedScene(lineId, 'm5', 5, 3);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm5', messageSequence: 5 }, 3);
		await seedScene(lineId, 'm7', 7, 4);
		await actLines.recordActPhaseTransition(lineId, { messageId: 'm7', messageSequence: 7 }, 'rising-action');
		await actLines.recordPlotGeneration(lineId, { messageId: 'm7', messageSequence: 7 }, 4);

		expect(await actLines.getActPhase(lineId)).toBe('rising-action');
		expect(await actLines.getActPhase(lineId, { beforeSequence: 7 })).toBe('introduction');
		expect(await actLines.getActPhase(lineId, { beforeSequence: 8 })).toBe('rising-action');

		expect(await actLines.getActPhaseBoundaries(lineId, { beforeSequence: 7 })).toEqual([
			{ phase: 'introduction', sceneNumber: 1, isSeeded: true },
		]);
		expect((await actLines.getActPhaseBoundaries(lineId)).map((boundary) => boundary.phase)).toEqual(['introduction', 'rising-action']);

		expect(await actLines.getLastPlotGeneration(lineId)).toBe(4);
		expect(await actLines.getLastPlotGeneration(lineId, { beforeSequence: 7 })).toBe(3);
		expect(await actLines.getLastPlotGeneration(lineId, { beforeSequence: 5 })).toBe(1);

		expect(await actLines.getLatestPhaseTransitionSequence(lineId)).toBe(7);
		expect(await actLines.getLatestPhaseTransitionSequence(lineId, { beforeSequence: 7 })).toBe(0);
		expect(await actLines.getLatestPhaseTransitionSequence(lineId, { upToSequence: 7 })).toBe(7);
		expect(await actLines.getLatestPhaseTransitionSequence(lineId, { upToSequence: 6 })).toBe(0);

		expect(await actLines.getPhaseTransitionAtSequence(lineId, 7)).toBe('rising-action');
		expect(await actLines.getPhaseTransitionAtSequence(lineId, 0)).toBe('introduction');
		expect(await actLines.getPhaseTransitionAtSequence(lineId, 5)).toBeNull();
		expect(await actLines.getPhaseTransitionAtSequence(lineId, 99)).toBeNull();
	});

	it('scopes phase event statuses to the phase active at the displayed plan boundary', async () => {
		await seedScene(lineId, 'm2', 3, 2);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm2', messageSequence: 3 }, [
			transition('The Vault', 'untriggered', 'active', 2),
		]);

		// Mid-phase Plot Planner refresh at Scene 3 (seq 5) preserves earlier active statuses.
		await seedScene(lineId, 'm3', 5, 3);
		await actLines.recordPlotGeneration(lineId, { messageId: 'm3', messageSequence: 5 }, 3);
		const midPhase = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, {
				upToSequence: 5,
				phaseBoundaryAtOrBefore: 5,
			})
		);
		expect(midPhase).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 2, resolvedScene: undefined, updatedScene: 2 },
		]);

		// Scene 4 (seq 7) resolves The Vault and advances phase on the same turn.
		await seedScene(lineId, 'm4', 7, 4);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm4', messageSequence: 7 }, [
			transition('The Vault', 'active', 'resolved', 4),
		]);
		await actLines.recordActPhaseTransition(lineId, { messageId: 'm4', messageSequence: 7 }, 'rising-action');
		await actLines.recordPlotGeneration(lineId, { messageId: 'm4', messageSequence: 7 }, 4);

		// A same-turn new-phase plan (ownerSeq = 7) starts with zero badges.
		expect(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, {
				upToSequence: 7,
				phaseBoundaryAtOrBefore: 7,
			})
		).toEqual([]);

		// Narrative / GM regen without a boundary still sees Scene 4's resolved status.
		expect(
			reducePhaseEventTransitions(await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { upToSequence: 7 }))
		).toEqual([
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'resolved', activatedScene: 2, resolvedScene: 4, updatedScene: 4 },
		]);

		// Scene 5 (seq 9) shows its own new-phase transition when the displayed plan's boundary is seq 7.
		await seedScene(lineId, 'm5', 9, 5);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm5', messageSequence: 9 }, [
			transition('The Gate', 'untriggered', 'active', 5),
		]);
		const scene5 = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, {
				upToSequence: 9,
				phaseBoundaryAtOrBefore: 7,
			})
		);
		expect(scene5).toEqual([
			{ title: 'The Gate', normalizedTitle: 'the gate', status: 'active', activatedScene: 5, resolvedScene: undefined, updatedScene: 5 },
		]);

		// Without upToSequence, the boundary still scopes to the phase after seq 7 (including seq 9).
		const scene5Tip = reducePhaseEventTransitions(
			await phaseEventStatuses.getPhaseEventTransitionsForCurrentPhase(lineId, { phaseBoundaryAtOrBefore: 7 })
		);
		expect(scene5Tip).toEqual(scene5);
	});

	it('migrates v18 schema to v19 and preserves legacy rows with null alignment fields', async () => {
		await testDb.execute('DELETE FROM schema_version WHERE version = 19');
		await testDb.execute('ALTER TABLE phase_event_statuses DROP COLUMN alignment_points');
		await testDb.execute('ALTER TABLE phase_event_statuses DROP COLUMN ending_alignment');
		await testDb.execute('ALTER TABLE phase_event_statuses DROP COLUMN act_phase');
		await testDb.execute(
			`INSERT INTO phase_event_statuses (id, act_line_id, message_id, message_sequence, event_title, from_status, to_status, scene_number, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
			['legacy-row', lineId, 'm1', 1, 'The Vault', 'untriggered', 'active', 1, 1000]
		);

		await runMigrations();

		const versions = await testDb.select<{ version: number }[]>('SELECT version FROM schema_version ORDER BY version DESC LIMIT 1');
		expect(versions[0].version).toBe(19);
		expect(await phaseEventStatuses.getPhaseEventStatusRowsForActLines([lineId])).toEqual([
			{
				id: 'legacy-row',
				actLineId: lineId,
				messageId: 'm1',
				messageSequence: 1,
				eventTitle: 'The Vault',
				fromStatus: 'untriggered',
				toStatus: 'active',
				sceneNumber: 1,
				createdAt: 1000,
				actPhase: null,
				endingAlignment: null,
				alignmentPoints: null,
			},
		]);
	});

	it('accumulates alignment points across phases, supports sequence bounds, and filters malformed rows', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm1', messageSequence: 1 }, [
			alignedTransition('The Vault', 'untriggered', 'active', 1, 'introduction', { alignment: 'good', points: 2 }),
		]);

		await seedScene(lineId, 'm2', 3, 2);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm2', messageSequence: 3 }, [
			transition('Blood Moon', 'untriggered', 'resolved', 2),
		]);

		await seedScene(lineId, 'm3', 5, 3);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm3', messageSequence: 5 }, [
			alignedTransition('The Vault', 'active', 'resolved', 3, 'introduction', { alignment: 'bad', points: 3 }),
		]);
		await actLines.recordActPhaseTransition(lineId, { messageId: 'm3', messageSequence: 5 }, 'rising-action');

		await seedScene(lineId, 'm4', 7, 4);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm4', messageSequence: 7 }, [
			alignedTransition('Crimson Moon', 'untriggered', 'active', 4, 'rising-action', {
				alignment: 'bittersweet',
				points: 5,
			}),
			alignedTransition('The Gate', 'untriggered', 'resolved', 4, 'rising-action', {
				alignment: 'alternative',
				points: 1,
			}),
		]);

		await seedScene(lineId, 'm5', 9, 5);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm5', messageSequence: 9 }, [
			alignedTransition('Crimson Moon', 'active', 'resolved', 5, 'rising-action', {
				alignment: 'bittersweet',
				points: 4,
			}),
		]);

		const all = await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId);
		expect(stripTimestamps(all)).toEqual([
			{
				messageId: 'm1',
				messageSequence: 1,
				sceneNumber: 1,
				eventTitle: 'The Vault',
				fromStatus: 'untriggered',
				toStatus: 'active',
				transitionKind: 'activating',
				actPhase: 'introduction',
				alignment: 'good',
				points: 2,
			},
			{
				messageId: 'm3',
				messageSequence: 5,
				sceneNumber: 3,
				eventTitle: 'The Vault',
				fromStatus: 'active',
				toStatus: 'resolved',
				transitionKind: 'resolving',
				actPhase: 'introduction',
				alignment: 'bad',
				points: 3,
			},
			{
				messageId: 'm4',
				messageSequence: 7,
				sceneNumber: 4,
				eventTitle: 'Crimson Moon',
				fromStatus: 'untriggered',
				toStatus: 'active',
				transitionKind: 'activating',
				actPhase: 'rising-action',
				alignment: 'bittersweet',
				points: 5,
			},
			{
				messageId: 'm4',
				messageSequence: 7,
				sceneNumber: 4,
				eventTitle: 'The Gate',
				fromStatus: 'untriggered',
				toStatus: 'resolved',
				transitionKind: 'resolving',
				actPhase: 'rising-action',
				alignment: 'alternative',
				points: 1,
			},
			{
				messageId: 'm5',
				messageSequence: 9,
				sceneNumber: 5,
				eventTitle: 'Crimson Moon',
				fromStatus: 'active',
				toStatus: 'resolved',
				transitionKind: 'resolving',
				actPhase: 'rising-action',
				alignment: 'bittersweet',
				points: 4,
			},
		]);

		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { beforeSequence: 1 })).length).toBe(0);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { upToSequence: 1 })).map((e) => e.messageSequence)).toEqual([
			1,
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { beforeSequence: 5 })).map((e) => e.messageSequence)).toEqual([
			1,
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { upToSequence: 5 })).map((e) => e.messageSequence)).toEqual([
			1, 5,
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { beforeSequence: 7 })).map((e) => e.messageSequence)).toEqual([
			1, 5,
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { upToSequence: 7 })).map((e) => e.messageSequence)).toEqual([
			1, 5, 7, 7,
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId, { beforeSequence: 9 })).map((e) => e.messageSequence)).toEqual([
			1, 5, 7, 7,
		]);

		// Defensively filter corrupted rows and fall back to null for an invalid act phase.
		const malformedRows: Array<[string, string | null, number | null, string, string | null]> = [
			['bad-ending', 'neutral', 2, 'active', 'rising-action'],
			['zero-points', 'good', 0, 'active', 'rising-action'],
			['fractional-points', 'good', 2.5, 'active', 'rising-action'],
			['untriggered-align', 'good', 2, 'untriggered', 'rising-action'],
			['null-ending', null, 2, 'active', 'rising-action'],
			['null-points', 'good', null, 'active', 'rising-action'],
			['bad-phase', 'good', 2, 'active', 'not-a-phase'],
		];
		for (const [id, endingAlignment, alignmentPoints, toStatus, actPhase] of malformedRows) {
			await testDb.execute(
				`INSERT INTO phase_event_statuses (id, act_line_id, message_id, message_sequence, event_title, from_status, to_status, scene_number, created_at, act_phase, ending_alignment, alignment_points)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
				[id, lineId, 'm6', 11, 'Malformed', 'untriggered', toStatus, 6, 2000, actPhase, endingAlignment, alignmentPoints]
			);
		}

		const filtered = await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId);
		expect(filtered.map((e) => e.id)).not.toContain('bad-ending');
		expect(filtered.map((e) => e.id)).not.toContain('zero-points');
		expect(filtered.map((e) => e.id)).not.toContain('fractional-points');
		expect(filtered.map((e) => e.id)).not.toContain('untriggered-align');
		expect(filtered.map((e) => e.id)).not.toContain('null-ending');
		expect(filtered.map((e) => e.id)).not.toContain('null-points');
		const badPhase = filtered.find((e) => e.id === 'bad-phase');
		expect(badPhase).toBeDefined();
		expect(badPhase?.actPhase).toBeNull();
	});

	it('clones alignment rows on fork with independent divergence and cleans up on rewind, discard, and delete', async () => {
		await seedScene(lineId, 'm1', 1, 1);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm1', messageSequence: 1 }, [
			alignedTransition('The Vault', 'untriggered', 'active', 1, 'introduction', { alignment: 'good', points: 2 }),
		]);
		await seedScene(lineId, 'm2', 3, 2);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm2', messageSequence: 3 }, [
			alignedTransition('The Vault', 'active', 'resolved', 3, 'introduction', { alignment: 'bad', points: 3 }),
		]);

		const forkId = 'line-fork-align';
		const { remappedMessageIds } = await actLines.branchFromLine(forkId, lineId, 3, actId, 'Fork');
		expect(remappedMessageIds.has('m2')).toBe(true);

		const forkRows = await phaseEventStatuses.getPhaseEventStatusRowsForActLines([forkId]);
		expect(forkRows).toHaveLength(2);
		expect(forkRows.find((r) => r.messageSequence === 3)).toMatchObject({
			messageId: remappedMessageIds.get('m2'),
			actPhase: 'introduction',
			endingAlignment: 'bad',
			alignmentPoints: 3,
		});
		expect(stripTimestamps(await phaseEventStatuses.getPhaseEventAlignmentPoints(forkId))).toMatchObject([
			{ eventTitle: 'The Vault', alignment: 'good', points: 2, actPhase: 'introduction' },
			{ eventTitle: 'The Vault', alignment: 'bad', points: 3, actPhase: 'introduction' },
		]);

		// Fork and main diverge independently after the fork point.
		await seedScene(forkId, 'f-m3', 5, 3);
		await phaseEventStatuses.recordPhaseEventStatuses(forkId, { messageId: 'f-m3', messageSequence: 5 }, [
			alignedTransition('The Vault', 'active', 'resolved', 3, 'rising-action', { alignment: 'bittersweet', points: 4 }),
		]);
		await seedScene(lineId, 'm4', 7, 4);
		await phaseEventStatuses.recordPhaseEventStatuses(lineId, { messageId: 'm4', messageSequence: 7 }, [
			alignedTransition('Crimson Moon', 'untriggered', 'active', 4, 'rising-action', {
				alignment: 'alternative',
				points: 5,
			}),
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(forkId)).map((e) => e.alignment)).toEqual([
			'good',
			'bad',
			'bittersweet',
		]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId)).map((e) => e.alignment)).toEqual([
			'good',
			'bad',
			'alternative',
		]);

		// Rewind Scene 2 on the main line drops its later points without touching the fork.
		await actLines.removeMessagesFromActLine(lineId, ['m2', 'm4']);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId)).map((e) => e.points)).toEqual([2]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(forkId)).map((e) => e.points)).toEqual([2, 3, 4]);

		// Discard cleanup for a single message removes only that message's alignment rows.
		await phaseEventStatuses.deletePhaseEventStatusesForMessage(forkId, 'f-m3');
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(forkId)).map((e) => e.points)).toEqual([2, 3]);

		// Deleting the act line removes all of its alignment rows.
		await actLines.deleteActLine(forkId);
		expect(await phaseEventStatuses.getPhaseEventAlignmentPoints(forkId)).toEqual([]);
		expect((await phaseEventStatuses.getPhaseEventAlignmentPoints(lineId)).map((e) => e.points)).toEqual([2]);
	});
});
