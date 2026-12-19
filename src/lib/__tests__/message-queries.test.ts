import { describe, it, expect, vi } from 'vitest';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import { emptyVariables, type GameDataFields } from '#lib/ai/narrative-types.ts';

// message-queries transitively imports db/act-lines, which calls getDatabase() at query time.
// These tests never query, but the module graph must link without a Tauri runtime.
vi.mock('#lib/db/database.ts', () => ({
	getDatabase: () => ({ select: vi.fn(async () => []), execute: vi.fn(async () => ({ rowsAffected: 0 })) }),
}));

import { findScenePlotMessage, getCurrentGameData, getScenePlotForScene, hasGameDataDecisions } from '#lib/ai/chat/message-queries.ts';

function msg(id: string, sceneNumber: number, scenePlot?: string, sequence?: number): UIMessage {
	return { id, role: 'assistant', content: '', sceneNumber, scenePlot, sequence };
}

function gameData(overrides: Partial<GameDataFields> = {}): GameDataFields {
	return { decisions: [], activePlotThreads: [], decisionContext: null, ...overrides };
}

function assistantWithGameData(id: string, data: GameDataFields | null, sceneNumber = 1): UIMessage {
	return {
		id,
		role: 'assistant',
		content: '',
		sceneNumber,
		variables: { ...emptyVariables(), gameData: data },
	};
}

function userMessage(id: string, content: string): UIMessage {
	return { id, role: 'user', content, sceneNumber: 1 };
}

describe('scene plot resolution', () => {
	// The invariant: the context manager and the pipeline must resolve the SAME message.
	// getScenePlotForScene is the pipeline's entry point; findScenePlotMessage is the manager's.
	const messages = [msg('m1', 1, 'Act one plot'), msg('m2', 2), msg('m3', 3, 'Act three plot')];

	it('guidance mode returns the latest message whose scene number matches', () => {
		expect(findScenePlotMessage(messages, 3, 'guidance')?.id).toBe('m3');
		expect(getScenePlotForScene(messages, 3, 'guidance')).toBe('Act three plot');
	});

	it('guidance mode returns nothing when the clicked scene has no plot, even if an earlier scene does', () => {
		expect(findScenePlotMessage(messages, 2, 'guidance')).toBeUndefined();
		expect(getScenePlotForScene(messages, 2, 'guidance')).toBeUndefined();
	});

	it('phaseEvent mode ignores the scene number and returns the last message carrying any plot', () => {
		expect(findScenePlotMessage(messages, 2, 'phaseEvent')?.id).toBe('m3');
		expect(getScenePlotForScene(messages, 2, 'phaseEvent')).toBe('Act three plot');
	});

	it('treats an empty-string plot as absent, because the carry-forward writes "" and the pipeline skips it', () => {
		const withEmpty = [msg('m1', 1, 'Real plot'), msg('m2', 2, '')];
		expect(findScenePlotMessage(withEmpty, 2, 'guidance')).toBeUndefined();
		expect(findScenePlotMessage(withEmpty, 9, 'phaseEvent')?.id).toBe('m1');
		expect(getScenePlotForScene(withEmpty, 9, 'phaseEvent')).toBe('Real plot');
	});

	it('prefers the later message when two share a scene number', () => {
		const dupes = [msg('m1', 1, 'Old'), msg('m2', 1, 'New')];
		expect(findScenePlotMessage(dupes, 1, 'guidance')?.id).toBe('m2');
		expect(getScenePlotForScene(dupes, 1, 'guidance')).toBe('New');
	});

	it('returns undefined / null-safe on an empty message list', () => {
		expect(findScenePlotMessage([], 1, 'guidance')).toBeUndefined();
		expect(getScenePlotForScene([], 1, 'phaseEvent')).toBeUndefined();
	});

	it('scopes phaseEvent plot lookup to minSequence so retired plans are not returned', () => {
		const withSequences = [msg('m1', 1, 'Old plan', 1), msg('m3', 2, undefined, 3), msg('m5', 3, 'New plan', 5)];

		expect(findScenePlotMessage(withSequences, 3, 'phaseEvent', { minSequence: 4 })?.id).toBe('m5');
		expect(findScenePlotMessage(withSequences, 3, 'phaseEvent', { minSequence: 5 })?.id).toBe('m5');
		expect(getScenePlotForScene(withSequences, 3, 'phaseEvent', { minSequence: 4 })).toBe('New plan');

		const onlyOlder = [msg('m1', 1, 'Old plan', 1), msg('m2', 2, undefined, 2)];
		expect(findScenePlotMessage(onlyOlder, 2, 'phaseEvent', { minSequence: 4 })).toBeUndefined();
		expect(getScenePlotForScene(onlyOlder, 2, 'phaseEvent', { minSequence: 4 })).toBeUndefined();

		// Missing sequence fails closed when minSequence > 0, but stays permitted for seeded minSequence === 0.
		const unsequenced = [msg('m1', 1, 'Legacy plan'), msg('m2', 2, undefined, 5)];
		expect(findScenePlotMessage(unsequenced, 2, 'phaseEvent', { minSequence: 4 })).toBeUndefined();
		expect(findScenePlotMessage(unsequenced, 2, 'phaseEvent', { minSequence: 0 })?.id).toBe('m1');

		// Out-of-order sequences skip older entries rather than breaking early.
		const outOfOrder = [msg('m5', 3, 'New plan', 5), msg('m1', 1, 'Old plan', 1)];
		expect(findScenePlotMessage(outOfOrder, 3, 'phaseEvent', { minSequence: 4 })?.id).toBe('m5');
	});

	it('ignores minSequence in guidance mode', () => {
		const withSequences = [msg('m1', 1, 'Scene one plan', 1), msg('m3', 2, undefined, 5)];

		expect(findScenePlotMessage(withSequences, 1, 'guidance', { minSequence: 10 })?.id).toBe('m1');
		expect(getScenePlotForScene(withSequences, 1, 'guidance', { minSequence: 10 })).toBe('Scene one plan');
	});
});

describe('current game data', () => {
	const scene15 = gameData({
		decisions: ['Go left', 'Go right', 'Wait', 'Ask', 'Leave'],
		activePlotThreads: ['Find the missing artifact'],
		decisionContext: 'The path splits beneath the old tree.',
	});
	const scene16 = gameData({
		decisions: ['Enter the gate', 'Call for help'],
		activePlotThreads: ['The gate is watched'],
		decisionContext: 'The gate stands open, but no one has crossed it.',
	});

	it('returns null when the newest assistant has no game data even if the previous scene has five decisions', () => {
		const messages = [assistantWithGameData('scene-15', scene15, 15), assistantWithGameData('scene-16', null, 16)];

		expect(getCurrentGameData(messages)).toBeNull();
	});

	it('returns null when the newest message is a user message even if the previous assistant has five decisions', () => {
		const messages = [assistantWithGameData('scene-15', scene15, 15), userMessage('user-1', 'Continue')];

		expect(getCurrentGameData(messages)).toBeNull();
	});

	it('does not look past a new assistant draft after a user message', () => {
		const messages = [
			assistantWithGameData('scene-15', scene15, 15),
			userMessage('user-1', 'Continue'),
			assistantWithGameData('draft', null, 16),
		];

		expect(getCurrentGameData(messages)).toBeNull();
	});

	it('uses a new assistant draft after a user message as the only current source', () => {
		const draft = gameData({ decisions: ['Only the draft decision'] });
		const messages = [
			assistantWithGameData('scene-15', scene15, 15),
			userMessage('user-1', 'Continue'),
			assistantWithGameData('draft', draft, 16),
		];

		expect(getCurrentGameData(messages)).toEqual(draft);
	});

	it('never borrows missing fields from an earlier scene', () => {
		const partial = gameData({ decisions: ['Only the new decision'] });
		const messages = [assistantWithGameData('scene-15', scene15, 15), assistantWithGameData('scene-16', partial, 16)];

		const result = getCurrentGameData(messages);

		expect(result).toEqual(partial);
		expect(result?.activePlotThreads).toEqual([]);
		expect(result?.decisionContext).toBeNull();
	});

	it('keeps context and threads from the newest scene without falling back for missing decisions', () => {
		const partial = gameData({ activePlotThreads: ['A new thread'], decisionContext: 'A new context' });
		const messages = [assistantWithGameData('scene-15', scene15, 15), assistantWithGameData('scene-16', partial, 16)];

		const result = getCurrentGameData(messages);

		expect(result).toEqual(partial);
		expect(result?.decisions).toEqual([]);
	});

	it('returns all three fields from the most recent assistant message', () => {
		const messages = [assistantWithGameData('scene-15', scene15, 15), assistantWithGameData('scene-16', scene16, 16)];

		expect(getCurrentGameData(messages)).toEqual(scene16);
	});

	it('identifies the current scene by message order rather than scene number', () => {
		const messages = [assistantWithGameData('older', scene15, 16), assistantWithGameData('newer', scene16, 15)];

		expect(getCurrentGameData(messages)).toEqual(scene16);
	});

	it('returns null when there is no assistant message', () => {
		expect(getCurrentGameData([])).toBeNull();
		expect(getCurrentGameData([{ id: 'user-1', role: 'user', content: 'Continue', sceneNumber: 1 }])).toBeNull();
	});
});

describe('hasGameDataDecisions', () => {
	it('treats threads and context without decisions as missing game data', () => {
		const partial = gameData({ activePlotThreads: ['An unresolved thread'], decisionContext: 'What comes next?' });

		expect(hasGameDataDecisions(partial)).toBe(false);
	});

	it('returns true only when at least one decision is present', () => {
		expect(hasGameDataDecisions(gameData({ decisions: ['Continue'] }))).toBe(true);
		expect(hasGameDataDecisions(gameData())).toBe(false);
		expect(hasGameDataDecisions(null)).toBe(false);
		expect(hasGameDataDecisions(undefined)).toBe(false);
	});
});
