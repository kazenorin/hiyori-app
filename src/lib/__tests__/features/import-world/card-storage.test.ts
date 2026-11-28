import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFs } = vi.hoisted(() => ({
	mockFs: {
		writeTextFileEnsuringDir: vi.fn(async () => {}),
		readDir: vi.fn(async () => []),
		exists: vi.fn(async () => false),
	},
}));

vi.mock('#lib/fs/file-system.ts', () => ({ fs: mockFs }));

import { resolveImportCharactersDir, saveCharacterCards } from '#lib/features/import-world/card-storage.ts';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('resolveImportCharactersDir', () => {
	// Readers walk the lineage upward, so act 1's main line is the only placement
	// visible from every later act. The story root is read by nothing.
	it('targets act 1 main line, not the story root', async () => {
		const dir = await resolveImportCharactersDir('My-Story', { actNumber: 1, actLineId: 'line-abcdef12' });
		expect(dir).toBe('My-Story/act-1/main-line/characters');
	});

	it('falls back to the story root when the import created no acts', async () => {
		const dir = await resolveImportCharactersDir('My-Story', null);
		expect(dir).toBe('My-Story/characters');
	});
});

describe('saveCharacterCards', () => {
	it('writes kebab-case card files into the supplied directory', async () => {
		await saveCharacterCards('My-Story/act-1/main-line/characters', [{ name: 'Elena Cross', content: '# Elena' }], () => {});
		expect(mockFs.writeTextFileEnsuringDir).toHaveBeenCalledWith('My-Story/act-1/main-line/characters/elena-cross.md', '# Elena');
	});

	it('disambiguates colliding names instead of overwriting', async () => {
		await saveCharacterCards(
			'dir',
			[
				{ name: 'Elena', content: 'first' },
				{ name: 'Elena', content: 'second' },
			],
			() => {}
		);
		expect(mockFs.writeTextFileEnsuringDir).toHaveBeenNthCalledWith(1, 'dir/elena.md', 'first');
		expect(mockFs.writeTextFileEnsuringDir).toHaveBeenNthCalledWith(2, 'dir/elena-1.md', 'second');
	});

	it('writes nothing when there are no cards', async () => {
		await saveCharacterCards('dir', [], () => {});
		expect(mockFs.writeTextFileEnsuringDir).not.toHaveBeenCalled();
	});
});
