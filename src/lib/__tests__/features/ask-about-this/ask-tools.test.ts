import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
	story: { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 },
	act: { id: 'a1', storyId: 's1', name: 'Act', actNumber: 1, continuesFromActLineId: null, createdAt: 0, updatedAt: 0 },
	line: { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'guidance' },
};

vi.mock('#lib/db/stories.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/stories.ts')>()),
	getStory: vi.fn(async () => state.story),
}));
vi.mock('#lib/db/acts.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/acts.ts')>()),
	getAct: vi.fn(async () => state.act),
	traceActLineChain: vi.fn(async () => []),
}));
vi.mock('#lib/db/act-lines.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/act-lines.ts')>()),
	getActLine: vi.fn(async () => state.line),
}));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isMemoryAvailable: () => true,
	isInventoryAvailable: () => true,
	getEmbeddingProviderConfig: () => ({ id: 'e1', provider: 'openai', model: 'embed', baseURL: '', apiKey: 'k' }),
}));
vi.mock('#lib/features/memory/index.ts', () => ({ Memory: class {} }));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));
vi.mock('ai', async (importOriginal) => ({
	...(await importOriginal<typeof import('ai')>()),
	tool: (definition: unknown) => definition,
}));

import { buildAskTools } from '#lib/ai/tools/tools.ts';

function sortedKeys(tools: Record<string, unknown> | undefined): string[] {
	return Object.keys(tools ?? {}).sort();
}

beforeEach(() => {
	state.story = { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 };
	state.act = { id: 'a1', storyId: 's1', name: 'Act', actNumber: 1, continuesFromActLineId: null, createdAt: 0, updatedAt: 0 };
	state.line = { id: 'l1', actId: 'a1', name: 'Main', isMainLine: true, createdAt: 0, plotMode: 'guidance' };
});

describe('buildAskTools', () => {
	it('offers exactly the reviewer tools for a first act', async () => {
		const tools = await buildAskTools('s1', { id: 'l1', actId: 'a1' });
		expect(sortedKeys(tools)).toEqual(['character-details', 'query-inventory', 'query-memories', 'read-scene']);
	});

	it('adds the distant-scene reader only when the act follows an earlier one', async () => {
		state.act = { ...state.act, actNumber: 2 };
		const tools = await buildAskTools('s1', { id: 'l1', actId: 'a1' });
		expect(sortedKeys(tools)).toEqual(['character-details', 'query-inventory', 'query-memories', 'read-distant-scene', 'read-scene']);
	});

	it('returns undefined when the story or act cannot be resolved', async () => {
		state.story = null as unknown as typeof state.story;
		expect(await buildAskTools('s1', { id: 'l1', actId: 'a1' })).toBeUndefined();
		state.story = { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 };
		state.act = null as unknown as typeof state.act;
		expect(await buildAskTools('s1', { id: 'l1', actId: 'a1' })).toBeUndefined();
	});
});
