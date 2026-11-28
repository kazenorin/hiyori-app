import { describe, it, expect } from 'vitest';
import { assignSceneNumbers } from '#lib/features/import-world/scene-numbering.ts';

// The live pipeline numbers the player message with the count of already-completed
// scenes and the assistant with completedScenes + 1. Imported lines must match, or
// getLastSceneNumber over-reports and the next generated scene skips a number.
describe('assignSceneNumbers', () => {
	it('numbers three user/assistant pairs exactly as the live pipeline does', () => {
		const messages = [
			{ role: 'user' },
			{ role: 'assistant' },
			{ role: 'user' },
			{ role: 'assistant' },
			{ role: 'user' },
			{ role: 'assistant' },
		];
		expect([...assignSceneNumbers(messages).values()]).toEqual([0, 1, 1, 2, 2, 3]);
	});

	it('gives a leading assistant scene 1 with no preceding player message', () => {
		const messages = [{ role: 'assistant' }, { role: 'user' }, { role: 'assistant' }];
		expect([...assignSceneNumbers(messages).values()]).toEqual([1, 1, 2]);
	});

	it('gives a trailing player message the completed-scene count, not a new scene', () => {
		const messages = [{ role: 'user' }, { role: 'assistant' }, { role: 'user' }];
		expect([...assignSceneNumbers(messages).values()]).toEqual([0, 1, 1]);
	});

	it('leaves an all-player transcript at scene 0 so the next assistant is scene 1', () => {
		const messages = [{ role: 'user' }, { role: 'user' }];
		expect([...assignSceneNumbers(messages).values()]).toEqual([0, 0]);
	});

	it('skips system and removed messages without consuming a scene number', () => {
		const messages = [{ role: 'system' }, { role: 'user' }, { role: 'assistant', removed: true }, { role: 'assistant' }];
		const result = assignSceneNumbers(messages);
		expect(result.has(0)).toBe(false);
		expect(result.has(2)).toBe(false);
		expect(result.get(1)).toBe(0);
		expect(result.get(3)).toBe(1);
	});

	it('returns an empty map for an empty transcript', () => {
		expect(assignSceneNumbers([]).size).toBe(0);
	});
});
