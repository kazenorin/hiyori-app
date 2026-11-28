import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockStreamWithRetry, mockBuildTools, mockWarn } = vi.hoisted(() => ({
	mockStreamWithRetry: vi.fn<(systemPrompt: string, messages: unknown[], options: unknown) => Promise<unknown>>(async () => ({})),
	mockBuildTools: vi.fn<(ctx: unknown) => Record<string, unknown>>(() => ({ 'introduce-character': {} })),
	mockWarn: vi.fn(async () => {}),
}));

vi.mock('#lib/ai/chat-stream.ts', () => ({ streamWithRetry: mockStreamWithRetry }));
vi.mock('#lib/ai/tools/introduce-character.ts', () => ({ buildIntroduceCharacterTools: mockBuildTools }));
vi.mock('#lib/db/stories.ts', () => ({
	getStory: vi.fn(async () => ({ id: 'story-1', name: 'Test Story', locale: 'en', createdAt: 0, updatedAt: 0 })),
}));
vi.mock('#lib/db/acts.ts', () => ({
	getAct: vi.fn(async () => ({
		id: 'act-1',
		storyId: 'story-1',
		name: 'Act 1',
		actNumber: 1,
		continuesFromActLineId: null,
		createdAt: 0,
		updatedAt: 0,
	})),
}));
vi.mock('#lib/fs/prompts.ts', () => ({
	seedProfilesFromCardsPromptLoader: { loadByStory: vi.fn(async () => 'SYSTEM PROMPT') },
}));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getMinorTaskAgentProviderConfig: vi.fn(() => ({ model: 'test-model' })),
	getMainProviderConfig: vi.fn(() => ({ model: 'test-model' })),
}));
vi.mock('#lib/definitions/feature-prompts.ts', () => ({
	importWorldSeedingProfile: (name: string) => `seeding ${name}`,
	importWorldSeedingProfileFailed: (name: string) => `failed ${name}`,
	importWorldSeedingProfilesSkipped: () => 'skipped character profiles',
}));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { warn: mockWarn, info: vi.fn(async () => {}), error: vi.fn(async () => {}) },
}));

import { seedCharacterProfiles } from '#lib/features/import-world/profile-seeder.ts';
import { getStory } from '#lib/db/stories.ts';
import { getAct } from '#lib/db/acts.ts';
import { getMinorTaskAgentProviderConfig, getMainProviderConfig } from '#lib/stores/settings.svelte.ts';

const actLine = { id: 'line-1', actId: 'act-1', name: 'Main Line', isMainLine: true, createdAt: 0, plotMode: 'guidance' as const };

function makeParams(overrides = {}) {
	return {
		storyId: 'story-1',
		storyName: 'Test Story',
		actLine,
		actNumber: 1,
		currentScene: 3,
		characterCards: [
			{ name: 'Elena', content: '# Elena' },
			{ name: 'Voss', content: '# Voss' },
		],
		retryConfig: { retryCount: 1, backoffIntervalSeconds: 1 },
		onProgress: vi.fn(),
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mockStreamWithRetry.mockImplementation(async () => ({}) as never);
});

describe('seedCharacterProfiles', () => {
	// One call per card: the tool itself dedups and inserts, so the seeder must not
	// batch cards into a single call or the model may register only the first.
	it('makes one tool-driven call per card', async () => {
		await seedCharacterProfiles(makeParams());
		expect(mockStreamWithRetry).toHaveBeenCalledTimes(2);
		expect(mockStreamWithRetry.mock.calls[0][1]).toEqual([{ role: 'user', content: '## Elena\n\n# Elena' }]);
		expect(mockStreamWithRetry.mock.calls[1][1]).toEqual([{ role: 'user', content: '## Voss\n\n# Voss' }]);
	});

	it('passes the introduce-character toolset and allows tool-only output', async () => {
		await seedCharacterProfiles(makeParams());
		const options = mockStreamWithRetry.mock.calls[0][2] as Record<string, unknown>;
		expect(options.tools).toEqual({ 'introduce-character': {} });
		expect(options.allowEmptyText).toBe(true);
	});

	// Profiles are keyed by scene; the seeded row must sit at the last imported scene
	// so getProfilesAtScene and the summarizer's SP logic find it.
	it('builds the tool context at the final imported scene', async () => {
		await seedCharacterProfiles(makeParams());
		const ctx = mockBuildTools.mock.calls[0][0] as { actLine: { id: string; currentScene: number } };
		expect(ctx.actLine.id).toBe('line-1');
		expect(ctx.actLine.currentScene).toBe(3);
	});

	// The story is already committed at this point; a failed enrichment must not
	// fail the import, and must not stop the remaining cards.
	it('warns and continues when one card fails', async () => {
		mockStreamWithRetry.mockImplementationOnce(async () => {
			throw new Error('provider down');
		});
		const params = makeParams();
		await seedCharacterProfiles(params);
		expect(mockStreamWithRetry).toHaveBeenCalledTimes(2);
		expect(mockWarn).toHaveBeenCalled();
		expect(params.onProgress).toHaveBeenCalledWith('failed Elena');
	});

	it('does nothing when there are no cards', async () => {
		const params = makeParams({ characterCards: [] });
		await seedCharacterProfiles(params);
		expect(mockStreamWithRetry).not.toHaveBeenCalled();
		expect(params.onProgress).not.toHaveBeenCalled();
	});

	it('reports skipped profiles when no provider is configured', async () => {
		vi.mocked(getMinorTaskAgentProviderConfig).mockReturnValueOnce(undefined);
		vi.mocked(getMainProviderConfig).mockReturnValueOnce(undefined);
		const params = makeParams();

		await seedCharacterProfiles(params);

		expect(params.onProgress).toHaveBeenCalledExactlyOnceWith('skipped character profiles');
		expect(mockStreamWithRetry).not.toHaveBeenCalled();
		expect(mockWarn).toHaveBeenCalledExactlyOnceWith('import-world', 'No provider configured; skipping character profile seeding');
	});

	it.each([
		{
			missing: 'story',
			fail: () => vi.mocked(getStory).mockResolvedValueOnce(null),
		},
		{
			missing: 'act',
			fail: () => vi.mocked(getAct).mockResolvedValueOnce(null),
		},
	])('reports skipped profiles when the $missing is missing', async ({ fail }) => {
		fail();
		const params = makeParams();

		await seedCharacterProfiles(params);

		expect(params.onProgress).toHaveBeenCalledExactlyOnceWith('skipped character profiles');
		expect(mockStreamWithRetry).not.toHaveBeenCalled();
	});
});
