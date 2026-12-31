import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';
import * as dbStoryFolders from '#lib/db/story-folders.ts';
import { getBundledContent } from '#lib/fs/config-manifest.ts';
import '#lib/fs/prompts.ts';
import {
	readDirectoryNodes,
	classifyManagedConfig,
	getFolderType,
	copyStoryOverrideToConfig,
	copyStoryOverrideToStory,
	isCriticalSystemFile,
	CRITICAL_SYSTEM_FILENAMES,
	restoreConfigDefault,
	renameFile,
	deriveRenamedPath,
	saveFileContent,
	getConfigManifestHash,
	isConfigContentUserModified,
} from '#lib/fs/file-tree.ts';

describe('readDirectoryNodes — managedConfig classification', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	describe('getFolderType', () => {
		it('returns config for the config directory itself', () => {
			expect(getFolderType('config')).toBe('config');
		});

		it('returns config for files inside config', () => {
			expect(getFolderType('config/en/prompts/test.md')).toBe('config');
		});

		it('returns default for unrelated paths', () => {
			expect(getFolderType('my-story')).toBe('default');
			expect(getFolderType('random/file.md')).toBe('default');
		});
	});

	describe('classifyManagedConfig', () => {
		it('returns null for unsupported file extensions', () => {
			expect(classifyManagedConfig('config/test.json', 'config')).toBeNull();
			expect(classifyManagedConfig('config/test.txt', 'config')).toBeNull();
		});

		it('classifies known config .yaml files as managed', () => {
			// locale-strings.yaml exists in the bundled manifest
			const result = classifyManagedConfig('config/en/locale-strings.yaml', 'config');
			expect(result).toBe('managed');
		});

		it('returns null when folderType is undefined', () => {
			// This was the bug: folderType was always undefined for files
			expect(classifyManagedConfig('config/en/prompt-templates/act/act-card-template.md', undefined)).toBeNull();
		});

		it('classifies known config .md files as managed', () => {
			// This path exists in the bundled manifest
			const result = classifyManagedConfig('config/en/prompt-templates/act/act-card-template.md', 'config');
			expect(result).toBe('managed');
		});

		it('classifies story files with manifest match as story-override', () => {
			const result = classifyManagedConfig('my-story/en/prompt-templates/act/act-card-template.md', 'story');
			expect(result).toBe('story-override');
		});
	});

	describe('readDirectoryNodes', () => {
		it('sets managedConfig on config .md files when manifest has an entry', async () => {
			vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue([]);

			await fs.writeTextFile('config/en/prompt-templates/act/act-card-template.md', 'test');
			await fs.writeTextFile('config/other.txt', 'text');

			const nodes = await readDirectoryNodes('');
			const configDir = nodes.find((n) => n.name === 'config');
			expect(configDir).toBeDefined();
			expect(configDir!.isDirectory).toBe(true);
			expect(configDir!.folderType).toBe('config');
			expect(configDir!.managedConfig).toBeUndefined();

			const children = await readDirectoryNodes('config');
			const enDir = children.find((n) => n.name === 'en');
			expect(enDir?.folderType).toBe('config');

			const _promptChildren = await readDirectoryNodes('config/en');
			const _templateChildren = await readDirectoryNodes('config/en/prompt-templates');
			const actChildren = await readDirectoryNodes('config/en/prompt-templates/act');
			const mdFile = actChildren.find((n) => n.name === 'act-card-template.md');
			expect(mdFile).toBeDefined();
			expect(mdFile!.isDirectory).toBe(false);
			expect(mdFile!.managedConfig).toBe('managed');

			const txtFile = children.find((n) => n.name === 'other.txt');
			expect(txtFile!.managedConfig).toBeUndefined();
		});

		it('sets managedConfig on story .md files matching manifest entries', async () => {
			vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);

			await fs.writeTextFile('my-story/en/prompt-templates/act/act-card-template.md', 'override');

			const nodes = await readDirectoryNodes('');
			const storyDir = nodes.find((n) => n.name === 'my-story');
			expect(storyDir!.folderType).toBe('story');

			const actChildren = await readDirectoryNodes('my-story/en/prompt-templates/act');
			const mdFile = actChildren.find((n) => n.name === 'act-card-template.md');
			expect(mdFile).toBeDefined();
			expect(mdFile!.managedConfig).toBe('story-override');
		});

		it('sets folderType on file nodes matching parent directory', async () => {
			vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue([]);

			await fs.writeTextFile('config/test.md', 'test');

			const nodes = await readDirectoryNodes('config');
			const file = nodes.find((n) => n.name === 'test.md');
			expect(file!.isDirectory).toBe(false);
			expect(file!.folderType).toBe('config');
			expect(file!.managedConfig).toBeUndefined();
		});
	});
});

describe('copyStoryOverrideToConfig', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('writes the override content into the corresponding config path, overwriting prior content', async () => {
		const storyPath = 'my-story/en/prompt-templates/act/act-card-template.md';
		const configPath = 'config/en/prompt-templates/act/act-card-template.md';
		await fs.writeTextFileEnsuringDir(configPath, 'old default');
		await fs.writeTextFileEnsuringDir(storyPath, 'override content');

		await copyStoryOverrideToConfig(storyPath);

		expect(await fs.readTextFile(configPath)).toBe('override content');
		expect(await fs.readTextFile(storyPath)).toBe('override content');
	});

	it('creates the destination directory tree when missing', async () => {
		const storyPath = 'my-story/en/prompt-templates/act/act-card-template.md';
		const configPath = 'config/en/prompt-templates/act/act-card-template.md';
		await fs.writeTextFileEnsuringDir(storyPath, 'fresh override');

		expect(await fs.exists(configPath)).toBe(false);

		await copyStoryOverrideToConfig(storyPath);

		expect(await fs.exists(configPath)).toBe(true);
		expect(await fs.readTextFile(configPath)).toBe('fresh override');
	});
});

describe('copyStoryOverrideToStory', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('writes the override content into another story folder, overwriting prior content', async () => {
		const srcPath = 'story-a/en/prompt-templates/act/act-card-template.md';
		const destPath = 'story-b/en/prompt-templates/act/act-card-template.md';
		await fs.writeTextFileEnsuringDir(destPath, 'dest original');
		await fs.writeTextFileEnsuringDir(srcPath, 'shared override');

		await copyStoryOverrideToStory(srcPath, 'story-b');

		expect(await fs.readTextFile(destPath)).toBe('shared override');
		expect(await fs.readTextFile(srcPath)).toBe('shared override');
	});

	it('creates the destination directory tree when missing', async () => {
		const srcPath = 'story-a/en/prompt-templates/act/act-card-template.md';
		const destPath = 'story-b/en/prompt-templates/act/act-card-template.md';
		await fs.writeTextFileEnsuringDir(srcPath, 'new override');

		expect(await fs.exists(destPath)).toBe(false);

		await copyStoryOverrideToStory(srcPath, 'story-b');

		expect(await fs.exists(destPath)).toBe(true);
		expect(await fs.readTextFile(destPath)).toBe('new override');
	});
});

describe('CRITICAL_SYSTEM_FILENAMES', () => {
	it('lists the critical system filenames', () => {
		expect([...CRITICAL_SYSTEM_FILENAMES]).toEqual(['world.md', 'act-plot.md']);
	});
});

describe('isCriticalSystemFile', () => {
	it('returns true for world.md at story root', () => {
		expect(isCriticalSystemFile('my-story/world.md', 'story')).toBe(true);
	});

	it('returns true for act-plot.md in a canonical main-line dir', () => {
		expect(isCriticalSystemFile('my-story/act-1/main-line/act-plot.md', 'story')).toBe(true);
	});

	it('returns true for act-plot.md in a forked line dir with 8-hex id', () => {
		expect(isCriticalSystemFile('my-story/act-2/a1b2c3d4/act-plot.md', 'story')).toBe(true);
	});

	it('returns true for act-plot.md in a forked line dir with named suffix', () => {
		expect(isCriticalSystemFile('my-story/act-2/a1b2c3d4-the-fork/act-plot.md', 'story')).toBe(true);
	});

	it('returns true for act-plot.md in an import-flat layout (orphaned but still loss-of-context)', () => {
		expect(isCriticalSystemFile('my-story/act-1/act-plot.md', 'story')).toBe(true);
	});

	it('returns false for world-{timestamp}.md backups', () => {
		expect(isCriticalSystemFile('my-story/world-20260501143022.md', 'story')).toBe(false);
	});

	it('returns false for world-template-id', () => {
		expect(isCriticalSystemFile('my-story/world-template-id', 'story')).toBe(false);
	});

	it('returns false for act-card.md (regenerable, not critical)', () => {
		expect(isCriticalSystemFile('my-story/act-1/main-line/act-card.md', 'story')).toBe(false);
	});

	it('returns false for character cards', () => {
		expect(isCriticalSystemFile('my-story/act-1/main-line/characters/elena-cross.md', 'story')).toBe(false);
	});

	it('returns false for debug logs', () => {
		expect(isCriticalSystemFile('my-story/main-chat.log', 'story')).toBe(false);
	});

	it('returns false when folderType is config, even for world.md basename', () => {
		expect(isCriticalSystemFile('config/world.md', 'config')).toBe(false);
	});

	it('returns false when folderType is undefined', () => {
		expect(isCriticalSystemFile('random/world.md', undefined)).toBe(false);
	});

	it('returns false when folderType is default', () => {
		expect(isCriticalSystemFile('random/world.md', 'default')).toBe(false);
	});

	it('returns false for a similarly-named file (some-world.md)', () => {
		expect(isCriticalSystemFile('my-story/some-world.md', 'story')).toBe(false);
	});
});

describe('readDirectoryNodes — empty subdirectory filtering', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('hides empty subdirectories inside story folders', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.mkdir('my-story/empty-dir');

		const nodes = await readDirectoryNodes('my-story');
		expect(nodes.find((n) => n.name === 'empty-dir')).toBeUndefined();
	});

	it('hides subdirectories that contain only empty subdirectories (transitively empty)', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.mkdir('my-story/act-1/main-line/characters');

		const nodes = await readDirectoryNodes('my-story');
		expect(nodes.find((n) => n.name === 'act-1')).toBeUndefined();
	});

	it('keeps subdirectories that contain files at any depth', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.writeTextFileEnsuringDir('my-story/act-1/main-line/act-plot.md', 'plot');

		const nodes = await readDirectoryNodes('my-story');
		expect(nodes.find((n) => n.name === 'act-1')).toBeDefined();
	});

	it('does not hide the story folder itself at root level even if empty', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.mkdir('my-story');

		const nodes = await readDirectoryNodes('');
		expect(nodes.find((n) => n.name === 'my-story')).toBeDefined();
	});

	it('does not filter empty subdirectories in config folder', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.mkdir('config/empty-subdir');

		const nodes = await readDirectoryNodes('config');
		expect(nodes.find((n) => n.name === 'empty-subdir')).toBeDefined();
	});

	it('does not filter empty subdirectories in default (non-story) folders', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue([]);
		await fs.mkdir('random-folder/empty-subdir');

		const nodes = await readDirectoryNodes('random-folder');
		expect(nodes.find((n) => n.name === 'empty-subdir')).toBeDefined();
	});

	it('keeps the deepest non-empty directory in a mixed tree', async () => {
		vi.spyOn(dbStoryFolders, 'getAllFolderNames').mockResolvedValue(['my-story']);
		await fs.mkdir('my-story/empty-branch/nested-empty');
		await fs.writeTextFileEnsuringDir('my-story/full-branch/deep/file.md', 'content');

		const nodes = await readDirectoryNodes('my-story');
		expect(nodes.find((n) => n.name === 'empty-branch')).toBeUndefined();
		expect(nodes.find((n) => n.name === 'full-branch')).toBeDefined();
	});
});

describe('deriveRenamedPath', () => {
	it('replaces the basename with the new name', () => {
		expect(deriveRenamedPath('story-a/act-1/file.md', 'renamed.md')).toBe('story-a/act-1/renamed.md');
	});

	it('handles top-level files without a directory segment', () => {
		expect(deriveRenamedPath('notes.txt', 'todo.txt')).toBe('todo.txt');
	});

	it('trims whitespace from the new name', () => {
		expect(deriveRenamedPath('a/b.md', '  c.md  ')).toBe('a/c.md');
	});

	it('throws when the new name is empty', () => {
		expect(() => deriveRenamedPath('a/b.md', '   ')).toThrow();
	});

	it('throws when the new name contains a path separator', () => {
		expect(() => deriveRenamedPath('a/b.md', 'sub/c.md')).toThrow();
	});
});

describe('saveFileContent', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('ensures parent directories when saving file content', async () => {
		const writeSpy = vi.spyOn(fs, 'writeTextFileEnsuringDir');
		const path = 'my-story/en/prompt-templates/writer/writer-role.md';

		await saveFileContent(path, 'custom role');

		expect(writeSpy).toHaveBeenCalledWith(path, 'custom role');
		expect(await fs.readTextFile(path)).toBe('custom role');
	});
});

describe('restoreConfigDefault', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('writes the bundled default and ensures parent directories exist', async () => {
		const path = 'config/en/prompt-templates/world/world-builder-system-prompt.md';
		const bundled = getBundledContent('en/prompt-templates/world/world-builder-system-prompt.md');
		expect(bundled).toBeDefined();
		const writeSpy = vi.spyOn(fs, 'writeTextFileEnsuringDir');

		await restoreConfigDefault(path);

		expect(writeSpy).toHaveBeenCalledWith(path, bundled);
		expect(await fs.readTextFile(path)).toBe(bundled);
	});

	it('throws when no bundled content exists for the path', async () => {
		await expect(restoreConfigDefault('config/en/prompt-templates/missing.md')).rejects.toThrow();
	});
});

describe('config manifest hash helpers', () => {
	const managedPath = 'config/en/prompt-templates/act/act-card-template.md';
	const unmanagedPath = 'config/en/prompt-templates/not-managed.md';

	it('returns the manifest hash for managed config paths and null for unmanaged paths', () => {
		expect(getConfigManifestHash(managedPath)).not.toBeNull();
		expect(typeof getConfigManifestHash(managedPath)).toBe('string');
		expect(getConfigManifestHash(unmanagedPath)).toBeNull();
		expect(getConfigManifestHash('my-story/en/prompt-templates/act/act-card-template.md')).toBeNull();
		expect(getConfigManifestHash('folder/en/prompt-templates/act/act-card-template.md')).toBeNull();
	});

	it('treats manifest-matching content as unmodified', async () => {
		const bundled = getBundledContent('en/prompt-templates/act/act-card-template.md');
		expect(bundled).toBeDefined();

		expect(await isConfigContentUserModified(managedPath, bundled ?? '')).toBe(false);
		expect(await isConfigContentUserModified(managedPath, (bundled ?? '').replaceAll('\n', '\r\n'))).toBe(false);
	});

	it('treats content differing from the manifest hash as modified', async () => {
		expect(await isConfigContentUserModified(managedPath, 'customized content')).toBe(true);
	});

	it('treats unmanaged config paths as modified', async () => {
		expect(await isConfigContentUserModified(unmanagedPath, 'anything')).toBe(true);
	});
});

describe('renameFile', () => {
	let fs: InMemoryFileSystem;

	beforeEach(() => {
		fs = new InMemoryFileSystem();
		fs.clear();
		setFileSystem(fs);
		vi.restoreAllMocks();
	});

	it('moves the file to the new name within the same directory', async () => {
		const oldPath = 'my-story/act-1/notes.md';
		const newPath = 'my-story/act-1/renamed.md';
		await fs.writeTextFileEnsuringDir(oldPath, 'content');

		const result = await renameFile(oldPath, 'renamed.md');

		expect(result).toBe(newPath);
		expect(await fs.exists(oldPath)).toBe(false);
		expect(await fs.exists(newPath)).toBe(true);
		expect(await fs.readTextFile(newPath)).toBe('content');
	});

	it('is a no-op when the new name matches the current name', async () => {
		const path = 'top.md';
		await fs.writeTextFileEnsuringDir(path, 'content');

		const result = await renameFile(path, 'top.md');

		expect(result).toBe(path);
		expect(await fs.exists(path)).toBe(true);
	});

	it('rejects an empty new name without touching the file', async () => {
		const path = 'my-story/act-1/notes.md';
		await fs.writeTextFileEnsuringDir(path, 'content');

		await expect(renameFile(path, '   ')).rejects.toThrow();
		expect(await fs.exists(path)).toBe(true);
	});

	it('rejects a new name containing a path separator without touching the file', async () => {
		const path = 'my-story/act-1/notes.md';
		await fs.writeTextFileEnsuringDir(path, 'content');

		await expect(renameFile(path, 'sub/notes.md')).rejects.toThrow();
		expect(await fs.exists(path)).toBe(true);
	});

	it('refuses to overwrite when the destination name already exists', async () => {
		const dir = 'my-story/act-1';
		const oldPath = `${dir}/notes.md`;
		const blockerPath = `${dir}/existing.md`;
		await fs.writeTextFileEnsuringDir(oldPath, 'original');
		await fs.writeTextFileEnsuringDir(blockerPath, 'blocker');

		await expect(renameFile(oldPath, 'existing.md')).rejects.toThrow();

		// Neither file was modified
		expect(await fs.readTextFile(oldPath)).toBe('original');
		expect(await fs.readTextFile(blockerPath)).toBe('blocker');
	});

	it('allow renaming when target name is free in a different directory', async () => {
		const src = 'a/file.md';
		await fs.writeTextFileEnsuringDir(src, 'content');

		const result = await renameFile(src, 'renamed.md');

		expect(result).toBe('a/renamed.md');
		expect(await fs.exists('a/renamed.md')).toBe(true);
	});
});
