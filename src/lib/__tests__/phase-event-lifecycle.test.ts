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
import { reducePhaseEventTransitions, type PhaseEventTransition } from '#lib/ai/phase-event-status.ts';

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
});
