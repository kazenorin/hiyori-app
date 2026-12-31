import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';
import * as dbStoryFolders from '#lib/db/story-folders.ts';
import * as storyFolders from '#lib/fs/story-folders.ts';
import * as fileActions from '#lib/features/file-actions.ts';
import { createFileActionState } from '#lib/features/file-actions.ts';
import '#lib/fs/prompts.ts';
import { getBundledContent, loadManifest } from '#lib/fs/config-manifest.ts';
import { getActiveLocale, setActiveLocale } from '#lib/fs/prompt-loader.ts';
import { loadLocale, t } from '#lib/i18n/index.ts';
import * as fileTree from '#lib/fs/file-tree.ts';
import { MODE_PROMPT_GROUPS, PRIMARY_PROMPTS } from '#lib/features/story-settings/story-prompt-catalog.ts';
import { buildConfigPromptPath, type StoryPromptTarget } from '#lib/features/story-settings/story-prompts.ts';
import {
	ACT_PLOT_GENERAL_PROMPTS,
	ACT_PLOT_MODE_GROUPS,
	ALL_GENERAL_CURATED_PROMPT_PATHS,
	ALL_GENERAL_MODE_GROUPS,
	WORLD_BUILDER_GENERAL_PROMPTS,
	WORLD_BUILDER_TEMPLATE_PROMPTS,
} from '#lib/features/settings/general-prompt-catalog.ts';
import {
	copyGlobalPromptFromStory,
	copyGlobalPromptToStory,
	getBundledDefaultPrompt,
	getGlobalPromptCustomizedStatuses,
	isGlobalPromptCustomized,
	listGlobalCopySourceStories,
	listGlobalCopyTargetStories,
	loadGlobalPrompt,
	restoreGlobalPromptToDefault,
	saveGlobalPrompt,
} from '#lib/features/settings/general-prompts.ts';

const EXPECTED_PRIMARY_PATHS = ['main-chat-system-prompt.md', 'general-instructions.md', 'writer/writer-role.md'];

const EXPECTED_MODE_PATHS = [
	'plot-planner/guidance-plot-planner-prompt.md',
	'plot-planner/phase-event-plot-planner-prompt.md',
	'game-master/guidance-game-master-extraction-prompt.md',
	'game-master/phase-event-game-master-extraction-prompt.md',
	'reviewer/quick-reviewer-prompt.md',
	'reviewer/reviewer-prompt.md',
];

const EXPECTED_WORLD_BUILDER_PATHS = ['world/world-builder-system-prompt.md', 'world/world-pre-template-discovery.md'];

const EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS = [
	'world/world-template-high-fantasy.md',
	'world/world-template-modern-slice-of-life.md',
	'world/world-template-sci-fi.md',
	'world/world-template-urban-fantasy.md',
];

const EXPECTED_ACT_PLOT_GENERAL_PATHS = ['act/act-plot-interview-system-prompt.md', 'act/act-plot-system-prompt.md'];

const EXPECTED_ACT_PLOT_MODE_PATHS = ['act/guidance-act-plot-generation-prompt.md', 'act/phase-event-act-plot-generation-prompt.md'];

const EXPECTED_GENERAL_CURATED_PATHS = [
	...EXPECTED_PRIMARY_PATHS,
	...EXPECTED_MODE_PATHS,
	...EXPECTED_WORLD_BUILDER_PATHS,
	...EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS,
	...EXPECTED_ACT_PLOT_GENERAL_PATHS,
	...EXPECTED_ACT_PLOT_MODE_PATHS,
];

describe('general-prompt-catalog', () => {
	it('exposes all nineteen curated prompt paths in tier order without duplicates', () => {
		expect(ALL_GENERAL_CURATED_PROMPT_PATHS).toEqual(EXPECTED_GENERAL_CURATED_PATHS);
		expect(ALL_GENERAL_CURATED_PROMPT_PATHS).toHaveLength(19);
		expect(new Set(ALL_GENERAL_CURATED_PROMPT_PATHS).size).toBe(19);
	});

	it('lists exact paths across all four tiers', () => {
		expect(PRIMARY_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_PRIMARY_PATHS);
		expect(MODE_PROMPT_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath))).toEqual(EXPECTED_MODE_PATHS);
		expect(WORLD_BUILDER_GENERAL_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_WORLD_BUILDER_PATHS);
		expect(WORLD_BUILDER_TEMPLATE_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS);
		expect(ACT_PLOT_GENERAL_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_ACT_PLOT_GENERAL_PATHS);
		expect(ACT_PLOT_MODE_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath))).toEqual(
			EXPECTED_ACT_PLOT_MODE_PATHS
		);
		expect(ACT_PLOT_MODE_GROUPS).toHaveLength(1);
		expect(ACT_PLOT_MODE_GROUPS[0].id).toBe('actPlotGeneration');
		expect(ACT_PLOT_MODE_GROUPS[0].modeKind).toBe('plot');
		expect(ALL_GENERAL_MODE_GROUPS.map((group) => group.id)).toEqual([...MODE_PROMPT_GROUPS.map((group) => group.id), 'actPlotGeneration']);
	});

	it('has manifest entries with hashes and bundled content for every curated path in both locales', () => {
		const manifest = loadManifest();
		for (const locale of ['en', 'zh-Hant-HK']) {
			for (const relativePath of ALL_GENERAL_CURATED_PROMPT_PATHS) {
				const configPath = `${locale}/prompt-templates/${relativePath}`;
				const entry = manifest.get(configPath);
				expect(entry, `manifest entry for ${configPath}`).toBeDefined();
				expect(entry?.hash, `hash for ${configPath}`).not.toBeNull();
				const bundled = getBundledContent(configPath);
				expect(typeof bundled, `bundled content type for ${configPath}`).toBe('string');
				expect(bundled?.length, `bundled content length for ${configPath}`).toBeGreaterThan(0);
			}
		}
	});
});

const WRITER_ROLE = 'writer/writer-role.md';
const SYSTEM_PROMPT = 'main-chat-system-prompt.md';

let memfs: InMemoryFileSystem;

function bundledFor(locale: 'en' | 'zh-Hant-HK', relativePath: string): string {
	const content = getBundledContent(`${locale}/prompt-templates/${relativePath}`);
	if (content === undefined) throw new Error(`Missing bundled content for ${locale}/${relativePath}`);
	return content;
}

function mockStoryFolders(folders: Record<string, string | null>): void {
	vi.spyOn(dbStoryFolders, 'getStoryFolder').mockImplementation(async (storyId) => folders[storyId] ?? null);
}

function forbidFolderResolution() {
	return vi.spyOn(storyFolders, 'resolveStoryFolder').mockRejectedValue(new Error('resolveStoryFolder must not be called'));
}

function spyOnMutations() {
	return {
		readIfExists: vi.spyOn(memfs, 'readTextFileIfExists'),
		writeEnsuringDir: vi.spyOn(memfs, 'writeTextFileEnsuringDir'),
		writeDirect: vi.spyOn(memfs, 'writeTextFile'),
		mkdir: vi.spyOn(memfs, 'mkdir'),
	};
}

beforeEach(async () => {
	vi.restoreAllMocks();
	memfs = new InMemoryFileSystem();
	memfs.clear();
	setFileSystem(memfs);
	setActiveLocale('en');
	await loadLocale('en');
});

describe('manifest-based default detection', () => {
	it('returns bundled defaults per locale and falls back to empty string for unknown paths', () => {
		expect(getBundledDefaultPrompt('en', WRITER_ROLE)).toBe(bundledFor('en', WRITER_ROLE));
		expect(getBundledDefaultPrompt('zh-Hant-HK', WRITER_ROLE)).toBe(bundledFor('zh-Hant-HK', WRITER_ROLE));
		expect(getBundledDefaultPrompt('zh-Hant-HK', WRITER_ROLE)).not.toBe(getBundledDefaultPrompt('en', WRITER_ROLE));
		expect(getBundledDefaultPrompt('zh-TW', WRITER_ROLE)).toBe(bundledFor('zh-Hant-HK', WRITER_ROLE));
		expect(getBundledDefaultPrompt('en', 'missing.md')).toBe('');
	});

	it('reports missing config files as default without creating them', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);

		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
		expect(await loadGlobalPrompt('en', WRITER_ROLE)).toEqual({
			content: bundled,
			defaultContent: bundled,
			isCustomized: false,
			configPath,
			locale: 'en',
		});
		expect(await memfs.exists(configPath)).toBe(false);
	});

	it('treats a seeded manifest-identical file as default', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, bundled);

		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
		const loaded = await loadGlobalPrompt('en', WRITER_ROLE);
		expect(loaded.isCustomized).toBe(false);
		expect(loaded.content).toBe(bundled);
		expect(loaded.defaultContent).toBe(bundled);
	});

	it('treats CRLF-only and trailing-whitespace differences as default', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const crlfContent = bundled.replaceAll('\n', '\r\n');
		await memfs.writeTextFileEnsuringDir(configPath, crlfContent);

		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
		const crlfLoaded = await loadGlobalPrompt('en', WRITER_ROLE);
		expect(crlfLoaded.isCustomized).toBe(false);
		expect(crlfLoaded.content).toBe(crlfContent);
		expect(crlfLoaded.defaultContent).toBe(bundled);

		await memfs.writeTextFileEnsuringDir(configPath, `${bundled}\n\n   `);
		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
		const paddedLoaded = await loadGlobalPrompt('en', WRITER_ROLE);
		expect(paddedLoaded.isCustomized).toBe(false);
		expect(paddedLoaded.defaultContent).toBe(bundled);
	});

	it('reports user-modified files as customized and surfaces disk content', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'user customized prompt');

		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(true);
		expect(await loadGlobalPrompt('en', WRITER_ROLE)).toEqual({
			content: 'user customized prompt',
			defaultContent: bundledFor('en', WRITER_ROLE),
			isCustomized: true,
			configPath,
			locale: 'en',
		});
	});

	it('reports accurate customized statuses for all curated paths or a subset', async () => {
		const writerConfig = buildConfigPromptPath('en', WRITER_ROLE);
		const systemConfig = buildConfigPromptPath('en', SYSTEM_PROMPT);
		await memfs.writeTextFileEnsuringDir(writerConfig, 'custom writer');
		await memfs.writeTextFileEnsuringDir(systemConfig, bundledFor('en', SYSTEM_PROMPT));

		const all = await getGlobalPromptCustomizedStatuses('en');
		expect(Object.keys(all)).toEqual([...ALL_GENERAL_CURATED_PROMPT_PATHS]);
		expect(all[WRITER_ROLE]).toBe(true);
		expect(all[SYSTEM_PROMPT]).toBe(false);
		expect(Object.values(all).filter(Boolean)).toHaveLength(1);

		expect(await getGlobalPromptCustomizedStatuses('en', [WRITER_ROLE, SYSTEM_PROMPT, 'world/world-builder-system-prompt.md'])).toEqual({
			[WRITER_ROLE]: true,
			[SYSTEM_PROMPT]: false,
			'world/world-builder-system-prompt.md': false,
		});
	});
});

describe('strict read-only safety', () => {
	it('isGlobalPromptCustomized checks existence without reading missing files or creating directories', async () => {
		const readSpy = vi.spyOn(memfs, 'readTextFile');
		const spies = spyOnMutations();

		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);

		expect(readSpy).not.toHaveBeenCalled();
		expect(spies.readIfExists).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.exists(buildConfigPromptPath('en', WRITER_ROLE))).toBe(false);
	});

	it('loadGlobalPrompt is strictly read-only for missing config files', async () => {
		mockStoryFolders({});
		const resolveSpy = forbidFolderResolution();
		const spies = spyOnMutations();

		await loadGlobalPrompt('en', WRITER_ROLE);
		await loadGlobalPrompt('zh-Hant-HK', WRITER_ROLE);

		expect(resolveSpy).not.toHaveBeenCalled();
		expect(spies.readIfExists).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
	});

	it('loadGlobalPrompt is strictly read-only for an existing config file and reads it from disk only once', async () => {
		const existingPath = buildConfigPromptPath('en', SYSTEM_PROMPT);
		await memfs.writeTextFileEnsuringDir(existingPath, 'existing custom');
		mockStoryFolders({});
		const resolveSpy = forbidFolderResolution();
		const spies = spyOnMutations();
		const readSpy = vi.spyOn(memfs, 'readTextFile');

		const loaded = await loadGlobalPrompt('en', SYSTEM_PROMPT);

		expect(loaded.content).toBe('existing custom');
		expect(loaded.isCustomized).toBe(true);
		expect(readSpy).toHaveBeenCalledTimes(1);
		expect(readSpy).toHaveBeenCalledWith(existingPath);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(spies.readIfExists).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
	});

	it('getGlobalPromptCustomizedStatuses is strictly read-only', async () => {
		await memfs.writeTextFileEnsuringDir(buildConfigPromptPath('en', WRITER_ROLE), 'custom writer');
		mockStoryFolders({});
		const resolveSpy = forbidFolderResolution();
		const spies = spyOnMutations();

		const statuses = await getGlobalPromptCustomizedStatuses('en', [WRITER_ROLE, SYSTEM_PROMPT]);

		expect(statuses).toEqual({ [WRITER_ROLE]: true, [SYSTEM_PROMPT]: false });
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(spies.readIfExists).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
	});

	it('copy target and source listings never resolve story folders, write, or create directories', async () => {
		const enStory: StoryPromptTarget = { id: 'story-en', name: 'English Story', locale: 'en' };
		const enOverrideStory: StoryPromptTarget = { id: 'story-en-override', name: 'English Override', locale: 'en' };
		const legacyStory: StoryPromptTarget = { id: 'story-legacy', name: 'Legacy Story' };
		const zhStory: StoryPromptTarget = { id: 'story-zh', name: 'Chinese Story', locale: 'zh-Hant-HK' };
		const stories = [enStory, enOverrideStory, legacyStory, zhStory];
		await memfs.writeTextFileEnsuringDir('English Override/en/prompt-templates/writer/writer-role.md', 'en override');
		await memfs.writeTextFileEnsuringDir('Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh override');
		mockStoryFolders({
			'story-en': 'English Story',
			'story-en-override': 'English Override',
			'story-legacy': null,
			'story-zh': 'Chinese Story',
		});
		const resolveSpy = forbidFolderResolution();
		const spies = spyOnMutations();

		const targets = await listGlobalCopyTargetStories('en', stories, WRITER_ROLE);
		const sources = await listGlobalCopySourceStories('en', stories, WRITER_ROLE);
		const zhTargets = await listGlobalCopyTargetStories('zh-Hant-HK', stories, WRITER_ROLE);
		const zhSources = await listGlobalCopySourceStories('zh-Hant-HK', stories, WRITER_ROLE);

		expect(targets.map((option) => option.story.id)).toEqual(['story-en', 'story-en-override', 'story-legacy']);
		expect(sources.map((option) => option.story.id)).toEqual(['story-en-override']);
		expect(zhTargets.map((option) => option.story.id)).toEqual(['story-zh']);
		expect(zhSources.map((option) => option.story.id)).toEqual(['story-zh']);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(spies.readIfExists).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.exists('English Story/en/prompt-templates/writer/writer-role.md')).toBe(false);
		expect(await memfs.exists('English Story')).toBe(false);
	});
});

describe('saveGlobalPrompt manifest semantics', () => {
	it('returns unchanged-default with zero writes when saving identical bundled content', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const resolveSpy = forbidFolderResolution();
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const spies = spyOnMutations();

		const result = await saveGlobalPrompt('en', WRITER_ROLE, bundled);

		expect(result).toEqual({
			status: 'unchanged-default',
			isCustomized: false,
			content: bundled,
			defaultContent: bundled,
			configPath,
		});
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(restoreSpy).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.exists(configPath)).toBe(false);
	});

	it('treats CRLF-only and trimmed-default saves as unchanged-default without writes', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const spies = spyOnMutations();
		const candidates = [bundled.replaceAll('\n', '\r\n'), `${bundled}\n\n  `, `\n${bundled.trim()}\t`];

		for (const candidate of candidates) {
			const result = await saveGlobalPrompt('en', WRITER_ROLE, candidate);
			expect(result).toEqual({
				status: 'unchanged-default',
				isCustomized: false,
				content: bundled,
				defaultContent: bundled,
				configPath,
			});
		}

		expect(restoreSpy).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.exists(configPath)).toBe(false);
	});

	it('returns unchanged-default for an existing manifest-identical file without rewriting it', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const wrappedDefault = `${bundled.replaceAll('\n', '\r\n')}\n`;
		await memfs.writeTextFileEnsuringDir(configPath, wrappedDefault);
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const spies = spyOnMutations();

		const result = await saveGlobalPrompt('en', WRITER_ROLE, wrappedDefault);

		expect(result).toEqual({
			status: 'unchanged-default',
			isCustomized: false,
			content: bundled,
			defaultContent: bundled,
			configPath,
		});
		expect(restoreSpy).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.readTextFile(configPath)).toBe(wrappedDefault);
	});

	it('writes custom content to the config path and returns saved-custom', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');

		const result = await saveGlobalPrompt('en', WRITER_ROLE, 'my custom prompt');

		expect(result).toEqual({
			status: 'saved-custom',
			isCustomized: true,
			content: 'my custom prompt',
			defaultContent: bundled,
			configPath,
		});
		expect(writeSpy).toHaveBeenCalledWith(configPath, 'my custom prompt');
		expect(await memfs.readTextFile(configPath)).toBe('my custom prompt');
		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(true);
	});

	it('saves custom edits without reading the existing config file from disk', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'previous custom prompt');
		const readSpy = vi.spyOn(memfs, 'readTextFile');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');

		const result = await saveGlobalPrompt('en', WRITER_ROLE, 'updated custom prompt');

		expect(result).toEqual({
			status: 'saved-custom',
			isCustomized: true,
			content: 'updated custom prompt',
			defaultContent: bundledFor('en', WRITER_ROLE),
			configPath,
		});
		expect(readSpy).not.toHaveBeenCalled();
		expect(writeSpy).toHaveBeenCalledWith(configPath, 'updated custom prompt');
	});

	it('restores the canonical bundled default when a customized file is edited back to default', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'custom body');
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');

		const result = await saveGlobalPrompt('en', WRITER_ROLE, bundled.replaceAll('\n', '\r\n'));

		expect(restoreSpy).toHaveBeenCalledWith(configPath);
		expect(result).toEqual({
			status: 'restored-default',
			isCustomized: false,
			content: bundled,
			defaultContent: bundled,
			configPath,
		});
		expect(writeSpy).toHaveBeenCalledWith(configPath, bundled);
		expect(await memfs.readTextFile(configPath)).toBe(bundled);
		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
	});
});

describe('restoreGlobalPromptToDefault', () => {
	it('restores the bundled default on disk without touching story overrides', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const overridePath = 'Story One/en/prompt-templates/writer/writer-role.md';
		const bundled = bundledFor('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'custom config');
		await memfs.writeTextFileEnsuringDir(overridePath, 'story override');
		mockStoryFolders({ 'story-1': 'Story One' });
		const resolveSpy = forbidFolderResolution();
		const actions = createFileActionState();
		actions.actionError = 'previous error';
		const onComplete = vi.fn(async () => {});

		await restoreGlobalPromptToDefault(actions, configPath, onComplete);

		expect(await memfs.readTextFile(configPath)).toBe(bundled);
		expect(await memfs.readTextFile(overridePath)).toBe('story override');
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(actions.isRestoring).toBe(false);
		expect(actions.actionError).toBeNull();
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect((await loadGlobalPrompt('en', WRITER_ROLE)).isCustomized).toBe(false);
	});

	it('surfaces restore failures, resets restoring state, and skips onComplete', async () => {
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const unknownPath = 'config/en/prompt-templates/unknown-prompt.md';

		await restoreGlobalPromptToDefault(actions, unknownPath, onComplete);

		expect(actions.actionError).toBe('No bundled content for: en/prompt-templates/unknown-prompt.md');
		expect(actions.isRestoring).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('stringifies non-Error restore failures and resets restoring state', async () => {
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		vi.spyOn(fileTree, 'restoreConfigDefault').mockRejectedValue('restore failed');

		await restoreGlobalPromptToDefault(actions, buildConfigPromptPath('en', WRITER_ROLE), onComplete);

		expect(actions.actionError).toBe('restore failed');
		expect(actions.isRestoring).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});
});

describe('copy to story and copy from story', () => {
	const englishStory: StoryPromptTarget = { id: 'story-en', name: 'English Story', locale: 'en' };
	const englishOverrideStory: StoryPromptTarget = { id: 'story-en-override', name: 'English Override', locale: 'en' };
	const legacyStory: StoryPromptTarget = { id: 'story-legacy', name: 'Legacy Story' };
	const chineseStory: StoryPromptTarget = { id: 'story-zh', name: 'Chinese Story', locale: 'zh-Hant-HK' };
	const taiwanStory: StoryPromptTarget = { id: 'story-tw', name: 'Taiwan Story', locale: 'zh-TW' };
	const allStories = [englishStory, englishOverrideStory, legacyStory, chineseStory, taiwanStory];

	beforeEach(async () => {
		await memfs.writeTextFileEnsuringDir('English Override/en/prompt-templates/writer/writer-role.md', 'en override');
		await memfs.writeTextFileEnsuringDir('Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh override');
		await memfs.writeTextFileEnsuringDir('Taiwan Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'tw override');
		mockStoryFolders({
			'story-en': 'English Story',
			'story-en-override': 'English Override',
			'story-legacy': null,
			'story-zh': 'Chinese Story',
			'story-tw': 'Taiwan Story',
		});
	});

	it('listGlobalCopyTargetStories filters by normalized locale and reports override presence', async () => {
		const englishTargets = await listGlobalCopyTargetStories('en', allStories, WRITER_ROLE);
		expect(englishTargets.map((option) => option.story.id)).toEqual(['story-en', 'story-en-override', 'story-legacy']);
		expect(englishTargets.map((option) => option.hasExistingOverride)).toEqual([false, true, false]);
		expect(englishTargets[0].story).toBe(englishStory);
		expect(englishTargets[1].story).toBe(englishOverrideStory);

		const zhTargets = await listGlobalCopyTargetStories('zh-Hant-HK', allStories, WRITER_ROLE);
		expect(zhTargets.map((option) => option.story.id)).toEqual(['story-zh', 'story-tw']);
		expect(zhTargets.map((option) => option.hasExistingOverride)).toEqual([true, true]);

		const zhVariantTargets = await listGlobalCopyTargetStories('zh-TW', allStories, WRITER_ROLE);
		expect(zhVariantTargets.map((option) => option.story.id)).toEqual(['story-zh', 'story-tw']);
	});

	it('listGlobalCopySourceStories returns only same-locale stories with existing overrides', async () => {
		expect(await listGlobalCopySourceStories('en', allStories, WRITER_ROLE)).toEqual([
			{
				story: englishOverrideStory,
				overridePath: 'English Override/en/prompt-templates/writer/writer-role.md',
			},
		]);
		expect(await listGlobalCopySourceStories('zh-Hant-HK', allStories, WRITER_ROLE)).toEqual([
			{
				story: chineseStory,
				overridePath: 'Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md',
			},
			{
				story: taiwanStory,
				overridePath: 'Taiwan Story/zh-Hant-HK/prompt-templates/writer/writer-role.md',
			},
		]);
	});

	it('copyGlobalPromptToStory resolves the target folder and delegates to handleCopyToStory', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'global custom prompt');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const resolveSpy = vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('English Story');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToStory');

		await copyGlobalPromptToStory(actions, configPath, englishStory, onComplete);

		expect(resolveSpy).toHaveBeenCalledWith('story-en', 'English Story');
		expect(handleCopySpy).toHaveBeenCalledWith(actions, configPath, 'English Story', onComplete);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.readTextFile('English Story/en/prompt-templates/writer/writer-role.md')).toBe('global custom prompt');
		expect(actions.isCopying).toBe(false);
		expect(actions.actionError).toBeNull();
	});

	it('copyGlobalPromptToStory reports a missing config file without resolving folders or completing', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const resolveSpy = forbidFolderResolution();
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToStory');

		await copyGlobalPromptToStory(actions, configPath, englishStory, onComplete);

		expect(actions.actionError).toBe(t('settings.prompts.errors.globalPromptNotFound'));
		expect(actions.isCopying).toBe(false);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('copyGlobalPromptToStory surfaces folder resolution errors and resets copying state', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'global custom prompt');
		const actions = createFileActionState();
		let wasCopying = false;
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockImplementation(async () => {
			wasCopying = actions.isCopying;
			throw new Error('folder resolution failed');
		});
		const onComplete = vi.fn(async () => {});

		await expect(copyGlobalPromptToStory(actions, configPath, englishStory, onComplete)).resolves.toBeUndefined();

		expect(wasCopying).toBe(true);
		expect(actions.actionError).toBe('folder resolution failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('copyGlobalPromptToStory preserves an actionError set by handleCopyToStory', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(configPath, 'global custom prompt');
		const actions = createFileActionState();
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('English Story');
		vi.spyOn(fileActions, 'handleCopyToStory').mockImplementation(async (state) => {
			state.actionError = 'copy failed';
		});
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptToStory(actions, configPath, englishStory, onComplete);

		expect(actions.actionError).toBe('copy failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('copyGlobalPromptFromStory delegates non-default overrides to handleCopyToConfig', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const sourcePath = 'English Override/en/prompt-templates/writer/writer-role.md';
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToConfig');
		const resolveSpy = forbidFolderResolution();

		await copyGlobalPromptFromStory(actions, sourcePath, 'en', WRITER_ROLE, onComplete);

		expect(handleCopySpy).toHaveBeenCalledWith(actions, sourcePath, onComplete);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.readTextFile(configPath)).toBe('en override');
		expect(actions.isCopying).toBe(false);
		expect(actions.actionError).toBeNull();
		expect(resolveSpy).not.toHaveBeenCalled();
	});

	it('copyGlobalPromptFromStory restores the canonical default when source matches default and config is customized', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const sourcePath = 'English Override/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, 'custom config');
		await memfs.writeTextFileEnsuringDir(sourcePath, `${bundled.replaceAll('\n', '\r\n')}\n`);
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToConfig');
		const resolveSpy = forbidFolderResolution();
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptFromStory(actions, sourcePath, 'en', WRITER_ROLE, onComplete);

		expect(restoreSpy).toHaveBeenCalledWith(configPath);
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(await memfs.readTextFile(configPath)).toBe(bundled);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(actions.actionError).toBeNull();
		expect(actions.isCopying).toBe(false);
	});

	it('copyGlobalPromptFromStory avoids writes when source matches default and config is missing', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const sourcePath = 'English Override/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(sourcePath, `${bundled}\n  `);
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToConfig');
		const resolveSpy = forbidFolderResolution();
		const spies = spyOnMutations();
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptFromStory(actions, sourcePath, 'en', WRITER_ROLE, onComplete);

		expect(restoreSpy).not.toHaveBeenCalled();
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.exists(configPath)).toBe(false);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(actions.actionError).toBeNull();
		expect(actions.isCopying).toBe(false);
	});

	it('copyGlobalPromptFromStory leaves a manifest-identical config untouched when source matches default', async () => {
		const configPath = buildConfigPromptPath('en', WRITER_ROLE);
		const bundled = bundledFor('en', WRITER_ROLE);
		const wrappedDefault = `${bundled.replaceAll('\n', '\r\n')}\n`;
		const sourcePath = 'English Override/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, wrappedDefault);
		await memfs.writeTextFileEnsuringDir(sourcePath, wrappedDefault);
		const restoreSpy = vi.spyOn(fileTree, 'restoreConfigDefault');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToConfig');
		const spies = spyOnMutations();
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptFromStory(actions, sourcePath, 'en', WRITER_ROLE, onComplete);

		expect(restoreSpy).not.toHaveBeenCalled();
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(spies.writeEnsuringDir).not.toHaveBeenCalled();
		expect(spies.writeDirect).not.toHaveBeenCalled();
		expect(spies.mkdir).not.toHaveBeenCalled();
		expect(await memfs.readTextFile(configPath)).toBe(wrappedDefault);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(actions.actionError).toBeNull();
		expect(actions.isCopying).toBe(false);
	});

	it('copyGlobalPromptFromStory reports a missing source override without completing', async () => {
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const resolveSpy = forbidFolderResolution();
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToConfig');

		await copyGlobalPromptFromStory(actions, 'Missing Story/en/prompt-templates/writer/writer-role.md', 'en', WRITER_ROLE, onComplete);

		expect(actions.actionError).toBe(t('storySettings.prompts.errors.sourceOverrideNotFound'));
		expect(actions.isCopying).toBe(false);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(onComplete).not.toHaveBeenCalled();
		expect(await memfs.exists(buildConfigPromptPath('en', WRITER_ROLE))).toBe(false);
	});

	it('copyGlobalPromptFromStory preserves an actionError set by handleCopyToConfig', async () => {
		const sourcePath = 'English Override/en/prompt-templates/writer/writer-role.md';
		const actions = createFileActionState();
		vi.spyOn(fileActions, 'handleCopyToConfig').mockImplementation(async (state) => {
			state.actionError = 'copy to config failed';
		});
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptFromStory(actions, sourcePath, 'en', WRITER_ROLE, onComplete);

		expect(actions.actionError).toBe('copy to config failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});
});

describe('locale isolation', () => {
	it('saves zh-Hant-HK custom prompts independent of the active en UI locale', async () => {
		setActiveLocale('en');
		expect(getActiveLocale()).toBe('en');
		const enConfigPath = buildConfigPromptPath('en', WRITER_ROLE);
		const zhConfigPath = buildConfigPromptPath('zh-Hant-HK', WRITER_ROLE);

		const saved = await saveGlobalPrompt('zh-Hant-HK', WRITER_ROLE, 'zh custom prompt');

		expect(saved).toEqual({
			status: 'saved-custom',
			isCustomized: true,
			content: 'zh custom prompt',
			defaultContent: bundledFor('zh-Hant-HK', WRITER_ROLE),
			configPath: zhConfigPath,
		});
		expect(await memfs.readTextFile(zhConfigPath)).toBe('zh custom prompt');
		expect(await memfs.exists(enConfigPath)).toBe(false);
		expect(await isGlobalPromptCustomized('zh-Hant-HK', WRITER_ROLE)).toBe(true);
		expect(await isGlobalPromptCustomized('en', WRITER_ROLE)).toBe(false);
		expect(getActiveLocale()).toBe('en');
	});

	it('keeps en and zh-Hant-HK configs and statuses independent', async () => {
		setActiveLocale('en');
		const enConfigPath = buildConfigPromptPath('en', WRITER_ROLE);
		const zhConfigPath = buildConfigPromptPath('zh-Hant-HK', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(enConfigPath, 'en custom');
		await memfs.writeTextFileEnsuringDir(zhConfigPath, bundledFor('zh-Hant-HK', WRITER_ROLE));

		const en = await loadGlobalPrompt('en', WRITER_ROLE);
		const zh = await loadGlobalPrompt('zh-Hant-HK', WRITER_ROLE);
		expect(en.content).toBe('en custom');
		expect(en.defaultContent).toBe(bundledFor('en', WRITER_ROLE));
		expect(en.isCustomized).toBe(true);
		expect(zh.content).toBe(bundledFor('zh-Hant-HK', WRITER_ROLE));
		expect(zh.defaultContent).toBe(bundledFor('zh-Hant-HK', WRITER_ROLE));
		expect(zh.isCustomized).toBe(false);

		expect(await getGlobalPromptCustomizedStatuses('en', [WRITER_ROLE])).toEqual({ [WRITER_ROLE]: true });
		expect(await getGlobalPromptCustomizedStatuses('zh-Hant-HK', [WRITER_ROLE])).toEqual({ [WRITER_ROLE]: false });
	});

	it('normalizes locale variants without consulting the active UI locale', async () => {
		setActiveLocale('en');
		const zhConfigPath = buildConfigPromptPath('zh-Hant-HK', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(zhConfigPath, 'zh custom');

		expect(await isGlobalPromptCustomized('zh-TW', WRITER_ROLE)).toBe(true);
		const loaded = await loadGlobalPrompt('zh-TW', WRITER_ROLE);
		expect(loaded.locale).toBe('zh-Hant-HK');
		expect(loaded.configPath).toBe(zhConfigPath);
		expect(loaded.content).toBe('zh custom');
		expect(loaded.defaultContent).toBe(bundledFor('zh-Hant-HK', WRITER_ROLE));
		expect(getActiveLocale()).toBe('en');
	});

	it('copies from a zh story override into the normalized zh-Hant-HK config path', async () => {
		setActiveLocale('en');
		const sourcePath = 'Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md';
		const configPath = buildConfigPromptPath('zh-Hant-HK', WRITER_ROLE);
		await memfs.writeTextFileEnsuringDir(sourcePath, 'zh override body');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyGlobalPromptFromStory(actions, sourcePath, 'zh-TW', WRITER_ROLE, onComplete);

		expect(await memfs.readTextFile(configPath)).toBe('zh override body');
		expect(await memfs.exists(buildConfigPromptPath('en', WRITER_ROLE))).toBe(false);
		expect(actions.actionError).toBeNull();
		expect(actions.isCopying).toBe(false);
		expect(getActiveLocale()).toBe('en');
	});

	it('lists copy sources and targets per requested locale while active UI locale stays en', async () => {
		setActiveLocale('en');
		const enStory: StoryPromptTarget = { id: 'en', name: 'English Story', locale: 'en' };
		const zhStory: StoryPromptTarget = { id: 'zh', name: 'Chinese Story', locale: 'zh-Hant-HK' };
		mockStoryFolders({ en: 'English Story', zh: 'Chinese Story' });
		await memfs.writeTextFileEnsuringDir('Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh override');

		const targets = await listGlobalCopyTargetStories('zh-Hant-HK', [enStory, zhStory], WRITER_ROLE);
		const sources = await listGlobalCopySourceStories('zh-Hant-HK', [enStory, zhStory], WRITER_ROLE);

		expect(targets.map((option) => option.story.id)).toEqual(['zh']);
		expect(targets.map((option) => option.hasExistingOverride)).toEqual([true]);
		expect(sources).toEqual([
			{
				story: zhStory,
				overridePath: 'Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md',
			},
		]);
		expect(getActiveLocale()).toBe('en');
	});
});
