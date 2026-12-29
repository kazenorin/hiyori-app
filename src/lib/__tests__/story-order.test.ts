import { describe, expect, it } from 'vitest';
import { orderStories } from '#lib/stores/stories.svelte.ts';
import type { Story } from '#lib/db/stories.ts';

function makeStory(id: string, updatedAt: number): Story {
	return { id, name: id, locale: 'en', createdAt: 0, updatedAt };
}

describe('orderStories', () => {
	// getAllStories() returns updated_at DESC; the helper receives that order.
	const loaded = [makeStory('b', 200), makeStory('a', 100), makeStory('c', 50)];

	it('keeps updated_at DESC when no manual order exists', () => {
		expect(orderStories(loaded, []).map((s) => s.id)).toEqual(['b', 'a', 'c']);
	});

	it('listed stories follow the manual order', () => {
		expect(orderStories(loaded, ['c', 'b', 'a']).map((s) => s.id)).toEqual(['c', 'b', 'a']);
	});

	it('stories absent from the order come first (new/imported on top)', () => {
		expect(orderStories(loaded, ['a']).map((s) => s.id)).toEqual(['b', 'c', 'a']);
	});

	it('ignores order entries for deleted stories', () => {
		expect(orderStories(loaded, ['gone', 'a', 'b', 'c']).map((s) => s.id)).toEqual(['a', 'b', 'c']);
	});

	it('keeps newly synced unlisted stories on top in updated_at DESC order above preserved pre-sync order', () => {
		const preSyncOrder = orderStories([makeStory('listed-b', 100), makeStory('listed-a', 200)], ['listed-a', 'listed-b']).map((s) => s.id);
		expect(preSyncOrder).toEqual(['listed-a', 'listed-b']);

		// New stories have updated_at both newer and older than pre-sync listed stories.
		const postSyncLoaded = [
			makeStory('new-newest', 300),
			makeStory('listed-a', 200),
			makeStory('listed-b', 100),
			makeStory('new-oldest', 50),
		];

		expect(orderStories(postSyncLoaded, preSyncOrder).map((s) => s.id)).toEqual(['new-newest', 'new-oldest', 'listed-a', 'listed-b']);
	});
});
