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
import { ALL_CURATED_PROMPT_PATHS, MODE_PROMPT_GROUPS, PRIMARY_PROMPTS } from '#lib/features/story-settings/story-prompt-catalog.ts';
import {
	ALLOWED_PROMPT_FILE_EXTENSIONS,
	buildConfigPromptPath,
	buildStoryPromptPath,
	copyPromptFromStory,
	copyPromptToStory,
	diffPromptPlaceholders,
	extractPromptPlaceholders,
	getStoryPromptOverrideStatuses,
	isAllowedPromptFileName,
	listCopySourceStories,
	listCopyTargetStories,
	loadStoryPrompt,
	normalizeLineEndings,
	normalizeStoryLocale,
	readEffectiveDefaultPrompt,
	revertPromptToDefault,
	saveStoryPrompt,
	type StoryPromptTarget,
} from '#lib/features/story-settings/story-prompts.ts';

const WRITER_ROLE = 'writer/writer-role.md';
const SYSTEM_PROMPT = 'main-chat-system-prompt.md';

const EXPECTED_CURATED_PATHS = [
	'main-chat-system-prompt.md',
	'general-instructions.md',
	'writer/writer-role.md',
	'plot-planner/guidance-plot-planner-prompt.md',
	'plot-planner/phase-event-plot-planner-prompt.md',
	'game-master/guidance-game-master-extraction-prompt.md',
	'game-master/phase-event-game-master-extraction-prompt.md',
	'reviewer/quick-reviewer-prompt.md',
	'reviewer/reviewer-prompt.md',
];

let memfs: InMemoryFileSystem;

function mockStoryFolders(folders: Record<string, string | null>): void {
	vi.spyOn(dbStoryFolders, 'getStoryFolder').mockImplementation(async (storyId) => folders[storyId] ?? null);
}

function forbidFolderResolution() {
	return vi.spyOn(storyFolders, 'resolveStoryFolder').mockRejectedValue(new Error('resolveStoryFolder must not be called'));
}

beforeEach(() => {
	vi.restoreAllMocks();
	memfs = new InMemoryFileSystem();
	memfs.clear();
	setFileSystem(memfs);
	setActiveLocale('en');
});

describe('story-prompt-catalog', () => {
	it('lists the three primary prompts in order with exact metadata', () => {
		expect(PRIMARY_PROMPTS.map((prompt) => prompt.id)).toEqual(['systemPrompt', 'generalInstructions', 'writerRole']);
		expect(PRIMARY_PROMPTS).toEqual([
			{
				id: 'systemPrompt',
				relativePath: 'main-chat-system-prompt.md',
				icon: 'sliders-horizontal',
				titleKey: 'storySettings.prompts.items.systemPrompt.title',
				descriptionKey: 'storySettings.prompts.items.systemPrompt.description',
			},
			{
				id: 'generalInstructions',
				relativePath: 'general-instructions.md',
				icon: 'book-open-text',
				titleKey: 'storySettings.prompts.items.generalInstructions.title',
				descriptionKey: 'storySettings.prompts.items.generalInstructions.description',
			},
			{
				id: 'writerRole',
				relativePath: 'writer/writer-role.md',
				icon: 'pen-line',
				titleKey: 'storySettings.prompts.items.writerRole.title',
				descriptionKey: 'storySettings.prompts.items.writerRole.description',
			},
		]);
	});

	it('lists the three mode prompt groups and their variants in order', () => {
		expect(MODE_PROMPT_GROUPS).toEqual([
			{
				id: 'plotPlanner',
				icon: 'map',
				modeKind: 'plot',
				titleKey: 'storySettings.prompts.groups.plotPlanner.title',
				descriptionKey: 'storySettings.prompts.groups.plotPlanner.description',
				variants: [
					{
						mode: 'guidance',
						labelKey: 'storySettings.prompts.modes.guidance',
						relativePath: 'plot-planner/guidance-plot-planner-prompt.md',
					},
					{
						mode: 'phaseEvent',
						labelKey: 'storySettings.prompts.modes.phaseEvent',
						relativePath: 'plot-planner/phase-event-plot-planner-prompt.md',
					},
				],
			},
			{
				id: 'gameMaster',
				icon: 'dice-5',
				modeKind: 'plot',
				titleKey: 'storySettings.prompts.groups.gameMaster.title',
				descriptionKey: 'storySettings.prompts.groups.gameMaster.description',
				variants: [
					{
						mode: 'guidance',
						labelKey: 'storySettings.prompts.modes.guidance',
						relativePath: 'game-master/guidance-game-master-extraction-prompt.md',
					},
					{
						mode: 'phaseEvent',
						labelKey: 'storySettings.prompts.modes.phaseEvent',
						relativePath: 'game-master/phase-event-game-master-extraction-prompt.md',
					},
				],
			},
			{
				id: 'reviewer',
				icon: 'eye',
				modeKind: 'reviewer',
				titleKey: 'storySettings.prompts.groups.reviewer.title',
				descriptionKey: 'storySettings.prompts.groups.reviewer.description',
				variants: [
					{
						mode: 'quick',
						labelKey: 'storySettings.prompts.modes.quickReview',
						relativePath: 'reviewer/quick-reviewer-prompt.md',
					},
					{
						mode: 'detailed',
						labelKey: 'storySettings.prompts.modes.standardReview',
						relativePath: 'reviewer/reviewer-prompt.md',
					},
				],
			},
		]);
	});

	it('exposes all nine curated prompt paths exactly once in catalog order', () => {
		expect(ALL_CURATED_PROMPT_PATHS).toEqual(EXPECTED_CURATED_PATHS);
		expect(new Set(ALL_CURATED_PROMPT_PATHS).size).toBe(9);
	});

	it('has manifest entries with hashes and bundled content for every curated path in both locales', () => {
		const manifest = loadManifest();
		for (const locale of ['en', 'zh-Hant-HK']) {
			for (const relativePath of ALL_CURATED_PROMPT_PATHS) {
				const configPath = `${locale}/prompt-templates/${relativePath}`;
				const entry = manifest.get(configPath);
				expect(entry, `manifest entry for ${configPath}`).toBeDefined();
				expect(entry!.hash, `hash for ${configPath}`).not.toBeNull();
				const bundled = getBundledContent(configPath);
				expect(typeof bundled, `bundled content type for ${configPath}`).toBe('string');
				expect(bundled!.length, `bundled content length for ${configPath}`).toBeGreaterThan(0);
			}
		}
	});
});

describe('path builders, line endings, and effective defaults', () => {
	it('builds config and story prompt paths per locale', () => {
		expect(buildConfigPromptPath('en', WRITER_ROLE)).toBe('config/en/prompt-templates/writer/writer-role.md');
		expect(buildConfigPromptPath('zh-Hant-HK', WRITER_ROLE)).toBe('config/zh-Hant-HK/prompt-templates/writer/writer-role.md');
		expect(buildStoryPromptPath('My Story', 'en', WRITER_ROLE)).toBe('My Story/en/prompt-templates/writer/writer-role.md');
		expect(buildStoryPromptPath('My Story', 'zh-Hant-HK', WRITER_ROLE)).toBe('My Story/zh-Hant-HK/prompt-templates/writer/writer-role.md');
	});

	it('normalizes CRLF line endings to LF', () => {
		expect(normalizeLineEndings('line one\r\nline two\r\n')).toBe('line one\nline two\n');
		expect(normalizeLineEndings('line one\nline two\n')).toBe('line one\nline two\n');
	});

	it('reads the effective default from config disk when present and falls back to bundled content otherwise', async () => {
		const bundled = getBundledContent('en/prompt-templates/writer/writer-role.md');
		expect(await readEffectiveDefaultPrompt('en', WRITER_ROLE)).toBe(bundled);

		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'disk default');
		expect(await readEffectiveDefaultPrompt('en', WRITER_ROLE)).toBe('disk default');
	});
});

describe('read-only viewing', () => {
	it('loads the bundled default without override, folder resolution, or filesystem mutations', async () => {
		mockStoryFolders({ 'story-1': null });
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await loadStoryPrompt('story-1', 'en', WRITER_ROLE);

		const bundled = getBundledContent('en/prompt-templates/writer/writer-role.md');
		expect(result.content).toBe(bundled);
		expect(result.defaultContent).toBe(bundled);
		expect(result.hasOverride).toBe(false);
		expect(result.overridePath).toBeNull();
		expect(result.locale).toBe('en');
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('reads config/<locale>/prompt-templates defaults from disk when present', async () => {
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'disk config default');
		mockStoryFolders({ 'story-1': null });
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await loadStoryPrompt('story-1', 'en', WRITER_ROLE);

		expect(result.content).toBe('disk config default');
		expect(result.defaultContent).toBe('disk config default');
		expect(result.hasOverride).toBe(false);
		expect(result.overridePath).toBeNull();
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('loads an existing story override without creating directories or reading via readTextFileIfExists', async () => {
		const overridePath = 'Story One/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(overridePath, 'story override content');
		mockStoryFolders({ 'story-1': 'Story One' });
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await loadStoryPrompt('story-1', 'en', WRITER_ROLE);

		expect(result.content).toBe('story override content');
		expect(result.defaultContent).toBe(getBundledContent('en/prompt-templates/writer/writer-role.md'));
		expect(result.hasOverride).toBe(true);
		expect(result.overridePath).toBe(overridePath);
		expect(result.locale).toBe('en');
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('reports accurate override statuses read-only for all curated or requested paths', async () => {
		await memfs.writeTextFileEnsuringDir('Story One/en/prompt-templates/writer/writer-role.md', 'override');
		await memfs.writeTextFileEnsuringDir('Story One/en/prompt-templates/main-chat-system-prompt.md', 'override 2');
		mockStoryFolders({ 'story-1': 'Story One', 'story-2': null, 'story-3': 'Story Three' });
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const all = await getStoryPromptOverrideStatuses('story-1', 'en');
		expect(Object.keys(all)).toEqual([...ALL_CURATED_PROMPT_PATHS]);
		expect(all[WRITER_ROLE]).toBe(true);
		expect(all[SYSTEM_PROMPT]).toBe(true);
		expect(all['general-instructions.md']).toBe(false);

		const subset = await getStoryPromptOverrideStatuses('story-1', 'en', [WRITER_ROLE, 'general-instructions.md']);
		expect(subset).toEqual({ [WRITER_ROLE]: true, 'general-instructions.md': false });

		expect(await getStoryPromptOverrideStatuses('story-2', 'en', [WRITER_ROLE])).toEqual({ [WRITER_ROLE]: false });
		expect(await getStoryPromptOverrideStatuses('story-3', 'en', [WRITER_ROLE])).toEqual({ [WRITER_ROLE]: false });

		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});
});

describe('lazy persistence on save', () => {
	it('treats default-identical content as unchanged-default without creating files or directories', async () => {
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'line one\nline two\n');
		mockStoryFolders({ 'story-1': null });
		const resolveSpy = forbidFolderResolution();
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await saveStoryPrompt({ id: 'story-1', name: 'Story One', locale: 'en' }, WRITER_ROLE, 'line one\nline two\n');

		expect(result).toEqual({
			status: 'unchanged-default',
			hasOverride: false,
			content: 'line one\nline two\n',
			defaultContent: 'line one\nline two\n',
			overridePath: null,
		});
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
		expect(await memfs.exists('Story One')).toBe(false);
	});

	it('treats CRLF-only differences from default as unchanged-default without creating files or directories', async () => {
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'line one\nline two\n');
		mockStoryFolders({ 'story-1': null });
		const resolveSpy = forbidFolderResolution();
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await saveStoryPrompt({ id: 'story-1', name: 'Story One', locale: 'en' }, WRITER_ROLE, 'line one\r\nline two\r\n');

		expect(result).toEqual({
			status: 'unchanged-default',
			hasOverride: false,
			content: 'line one\nline two\n',
			defaultContent: 'line one\nline two\n',
			overridePath: null,
		});
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
		expect(await memfs.exists('Story One')).toBe(false);
	});

	it('resolves the story folder and writes an override when content differs from the effective default', async () => {
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'default body');
		mockStoryFolders({ 'story-1': null });
		const resolveSpy = vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Story One');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');

		const result = await saveStoryPrompt({ id: 'story-1', name: 'Story One', locale: 'en' }, WRITER_ROLE, 'custom body');

		const expectedOverridePath = 'Story One/en/prompt-templates/writer/writer-role.md';
		expect(resolveSpy).toHaveBeenCalledWith('story-1', 'Story One');
		expect(writeSpy).toHaveBeenCalledWith(expectedOverridePath, 'custom body');
		expect(result).toEqual({
			status: 'saved-override',
			hasOverride: true,
			content: 'custom body',
			defaultContent: 'default body',
			overridePath: expectedOverridePath,
		});
		expect(await memfs.readTextFile(expectedOverridePath)).toBe('custom body');
		expect(await memfs.readTextFile('config/en/prompt-templates/writer/writer-role.md')).toBe('default body');
	});

	it('deletes an existing override when edited back to default without resolving or rewriting folders', async () => {
		const configPath = 'config/en/prompt-templates/writer/writer-role.md';
		const overridePath = 'Story One/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, 'default body');
		await memfs.writeTextFileEnsuringDir(overridePath, 'custom body');
		mockStoryFolders({ 'story-1': 'Story One' });
		const resolveSpy = forbidFolderResolution();
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');
		const removeSpy = vi.spyOn(memfs, 'remove');

		const result = await saveStoryPrompt({ id: 'story-1', name: 'Story One', locale: 'en' }, WRITER_ROLE, 'default body');

		expect(result).toEqual({
			status: 'reverted-to-default',
			hasOverride: false,
			content: 'default body',
			defaultContent: 'default body',
			overridePath: null,
		});
		expect(removeSpy).toHaveBeenCalledWith(overridePath);
		expect(await memfs.exists(overridePath)).toBe(false);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
		expect(await memfs.readTextFile(configPath)).toBe('default body');
	});
});

describe('revertPromptToDefault', () => {
	it('deletes the story override through handleDeleteFile, leaves config untouched, and reloads default state', async () => {
		const configPath = 'config/en/prompt-templates/writer/writer-role.md';
		const overridePath = 'Story One/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, 'config default');
		await memfs.writeTextFileEnsuringDir(overridePath, 'custom override');
		mockStoryFolders({ 'story-1': 'Story One' });
		const resolveSpy = forbidFolderResolution();
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const handleDeleteSpy = vi.spyOn(fileActions, 'handleDeleteFile');

		await revertPromptToDefault(actions, overridePath, onComplete);

		expect(handleDeleteSpy).toHaveBeenCalledWith(actions, overridePath, onComplete);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.exists(overridePath)).toBe(false);
		expect(await memfs.exists(configPath)).toBe(true);
		expect(await memfs.readTextFile(configPath)).toBe('config default');
		expect(actions.isDeleting).toBe(false);
		expect(actions.actionError).toBeNull();

		const loaded = await loadStoryPrompt('story-1', 'en', WRITER_ROLE);
		expect(loaded.hasOverride).toBe(false);
		expect(loaded.content).toBe('config default');
		expect(loaded.overridePath).toBeNull();
		expect(resolveSpy).not.toHaveBeenCalled();
	});
});

describe('copy to/from other stories', () => {
	const current: StoryPromptTarget = { id: 'current', name: 'Current Story', locale: 'en' };
	const targetWithOverride: StoryPromptTarget = { id: 'target-with', name: 'Target With', locale: 'en' };
	const targetWithout: StoryPromptTarget = { id: 'target-without', name: 'Target Without', locale: 'en' };
	const zhStory: StoryPromptTarget = { id: 'zh', name: 'Chinese Story', locale: 'zh-Hant-HK' };
	const allStories = [current, targetWithOverride, targetWithout, zhStory];

	beforeEach(async () => {
		await memfs.writeTextFileEnsuringDir('Current Story/en/prompt-templates/writer/writer-role.md', 'current override');
		await memfs.writeTextFileEnsuringDir('Target With/en/prompt-templates/writer/writer-role.md', 'target override');
		await memfs.writeTextFileEnsuringDir('Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh override');
		mockStoryFolders({
			current: 'Current Story',
			'target-with': 'Target With',
			'target-without': null,
			zh: 'Chinese Story',
		});
	});

	it('listCopyTargetStories excludes self and other locales and reports override presence without writes', async () => {
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await listCopyTargetStories(current, allStories, WRITER_ROLE);

		expect(result.map((option) => option.story.id)).toEqual(['target-with', 'target-without']);
		expect(result.map((option) => option.hasExistingOverride)).toEqual([true, false]);
		expect(result[0].story).toBe(targetWithOverride);
		expect(result[1].story).toBe(targetWithout);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('listCopySourceStories returns only same-locale stories with existing overrides and no writes', async () => {
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await listCopySourceStories(current, allStories, WRITER_ROLE);

		expect(result).toEqual([
			{
				story: targetWithOverride,
				overridePath: 'Target With/en/prompt-templates/writer/writer-role.md',
			},
		]);
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('copyPromptToStory resolves the target folder and delegates to handleCopyToAnotherStory', async () => {
		const sourcePath = 'Current Story/en/prompt-templates/writer/writer-role.md';
		const resolveSpy = vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Target Without');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToAnotherStory');

		await copyPromptToStory(actions, sourcePath, targetWithout, onComplete);

		expect(resolveSpy).toHaveBeenCalledWith('target-without', 'Target Without');
		expect(handleCopySpy).toHaveBeenCalledWith(actions, sourcePath, 'Target Without', onComplete);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.readTextFile('Target Without/en/prompt-templates/writer/writer-role.md')).toBe('current override');
		expect(actions.isCopying).toBe(false);
		expect(actions.actionError).toBeNull();
	});

	it('copyPromptFromStory copies a non-default source override via handleCopyToAnotherStory', async () => {
		const sourcePath = 'Target With/en/prompt-templates/writer/writer-role.md';
		await memfs.remove('Current Story/en/prompt-templates/writer/writer-role.md');
		const resolveSpy = vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Current Story');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToAnotherStory');

		await copyPromptFromStory(actions, sourcePath, current, WRITER_ROLE, onComplete);

		expect(resolveSpy).toHaveBeenCalledWith('current', 'Current Story');
		expect(handleCopySpy).toHaveBeenCalledWith(actions, sourcePath, 'Current Story', onComplete);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.readTextFile('Current Story/en/prompt-templates/writer/writer-role.md')).toBe('target override');
		expect(actions.isCopying).toBe(false);
		expect(actions.actionError).toBeNull();
	});

	it('copyPromptFromStory avoids creating a redundant override when source matches the effective default', async () => {
		const configPath = 'config/en/prompt-templates/writer/writer-role.md';
		const sourcePath = 'Target With/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, 'shared default\n');
		await memfs.writeTextFileEnsuringDir(sourcePath, 'shared default\r\n');
		await memfs.remove('Current Story/en/prompt-templates/writer/writer-role.md');
		const resolveSpy = forbidFolderResolution();
		const readIfExistsSpy = vi.spyOn(memfs, 'readTextFileIfExists');
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const writeDirectSpy = vi.spyOn(memfs, 'writeTextFile');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');
		const removeSpy = vi.spyOn(memfs, 'remove');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToAnotherStory');
		const handleDeleteSpy = vi.spyOn(fileActions, 'handleDeleteFile');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyPromptFromStory(actions, sourcePath, current, WRITER_ROLE, onComplete);

		expect(resolveSpy).not.toHaveBeenCalled();
		expect(readIfExistsSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(writeDirectSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
		expect(removeSpy).not.toHaveBeenCalled();
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(handleDeleteSpy).not.toHaveBeenCalled();
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.exists('Current Story/en/prompt-templates/writer/writer-role.md')).toBe(false);
		expect(await memfs.readTextFile(configPath)).toBe('shared default\n');
	});

	it('copyPromptFromStory deletes an existing override instead of writing when source matches the effective default', async () => {
		const configPath = 'config/en/prompt-templates/writer/writer-role.md';
		const sourcePath = 'Target With/en/prompt-templates/writer/writer-role.md';
		const currentOverridePath = 'Current Story/en/prompt-templates/writer/writer-role.md';
		await memfs.writeTextFileEnsuringDir(configPath, 'shared default');
		await memfs.writeTextFileEnsuringDir(sourcePath, 'shared default');
		const resolveSpy = forbidFolderResolution();
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');
		const handleCopySpy = vi.spyOn(fileActions, 'handleCopyToAnotherStory');
		const handleDeleteSpy = vi.spyOn(fileActions, 'handleDeleteFile');
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});

		await copyPromptFromStory(actions, sourcePath, current, WRITER_ROLE, onComplete);

		expect(handleDeleteSpy).toHaveBeenCalledWith(actions, currentOverridePath, onComplete);
		expect(handleCopySpy).not.toHaveBeenCalled();
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(await memfs.exists(currentOverridePath)).toBe(false);
		expect(await memfs.exists(configPath)).toBe(true);
		expect(await memfs.readTextFile(configPath)).toBe('shared default');
	});

	it('copyPromptToStory surfaces folder resolution errors and resets copying state', async () => {
		const sourcePath = 'Current Story/en/prompt-templates/writer/writer-role.md';
		const actions = createFileActionState();
		let wasCopying = false;
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockImplementation(async () => {
			wasCopying = actions.isCopying;
			throw new Error('folder resolution failed');
		});
		const onComplete = vi.fn(async () => {});

		await expect(copyPromptToStory(actions, sourcePath, targetWithout, onComplete)).resolves.toBeUndefined();

		expect(wasCopying).toBe(true);
		expect(actions.actionError).toBe('folder resolution failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('copyPromptToStory preserves an actionError set by handleCopyToAnotherStory', async () => {
		const sourcePath = 'Current Story/en/prompt-templates/writer/writer-role.md';
		const actions = createFileActionState();
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Target Without');
		vi.spyOn(fileActions, 'handleCopyToAnotherStory').mockImplementation(async (state) => {
			state.actionError = 'copy failed';
		});
		const onComplete = vi.fn(async () => {});

		await copyPromptToStory(actions, sourcePath, targetWithout, onComplete);

		expect(actions.actionError).toBe('copy failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('copyPromptFromStory reports a missing source override without invoking onComplete', async () => {
		const sourcePath = 'Missing Story/en/prompt-templates/writer/writer-role.md';
		const actions = createFileActionState();
		const onComplete = vi.fn(async () => {});
		const resolveSpy = forbidFolderResolution();

		await copyPromptFromStory(actions, sourcePath, current, WRITER_ROLE, onComplete);

		expect(actions.actionError).toBe('Source prompt override not found');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
		expect(resolveSpy).not.toHaveBeenCalled();
	});

	it('copyPromptFromStory surfaces folder resolution errors and resets copying state', async () => {
		const sourcePath = 'Target With/en/prompt-templates/writer/writer-role.md';
		await memfs.remove('Current Story/en/prompt-templates/writer/writer-role.md');
		const actions = createFileActionState();
		let wasCopying = false;
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockImplementation(async () => {
			wasCopying = actions.isCopying;
			throw new Error('folder resolution failed');
		});
		const onComplete = vi.fn(async () => {});

		await expect(copyPromptFromStory(actions, sourcePath, current, WRITER_ROLE, onComplete)).resolves.toBeUndefined();

		expect(wasCopying).toBe(true);
		expect(actions.actionError).toBe('folder resolution failed');
		expect(actions.isCopying).toBe(false);
		expect(onComplete).not.toHaveBeenCalled();
	});
});

describe('locale isolation', () => {
	it('normalizes story locales without consulting the active UI locale', () => {
		expect(normalizeStoryLocale('zh-Hant-HK')).toBe('zh-Hant-HK');
		expect(normalizeStoryLocale('en')).toBe('en');
		expect(normalizeStoryLocale(undefined)).toBe('en');
		expect(normalizeStoryLocale(null)).toBe('en');
		expect(normalizeStoryLocale('')).toBe('en');
		expect(normalizeStoryLocale('en-US')).toBe('en');
		expect(normalizeStoryLocale('zh-TW')).toBe('zh-Hant-HK');
	});

	it('loads zh-Hant-HK defaults for a zh story while the active UI locale is en', async () => {
		setActiveLocale('en');
		expect(getActiveLocale()).toBe('en');
		mockStoryFolders({ zh: 'Chinese Story' });
		const resolveSpy = forbidFolderResolution();
		const writeSpy = vi.spyOn(memfs, 'writeTextFileEnsuringDir');
		const mkdirSpy = vi.spyOn(memfs, 'mkdir');

		const result = await loadStoryPrompt('zh', 'zh-Hant-HK', WRITER_ROLE);

		expect(result.locale).toBe('zh-Hant-HK');
		expect(result.hasOverride).toBe(false);
		expect(result.content).toBe(getBundledContent('zh-Hant-HK/prompt-templates/writer/writer-role.md'));
		expect(result.content).not.toBe(getBundledContent('en/prompt-templates/writer/writer-role.md'));
		expect(resolveSpy).not.toHaveBeenCalled();
		expect(writeSpy).not.toHaveBeenCalled();
		expect(mkdirSpy).not.toHaveBeenCalled();
	});

	it('reads zh-Hant-HK config defaults from disk independent of en config', async () => {
		setActiveLocale('en');
		await memfs.writeTextFileEnsuringDir('config/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh config default');
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'en config default');
		mockStoryFolders({ zh: 'Chinese Story' });
		forbidFolderResolution();

		const result = await loadStoryPrompt('zh', 'zh-Hant-HK', WRITER_ROLE);

		expect(result.content).toBe('zh config default');
		expect(result.defaultContent).toBe('zh config default');
		expect(result.locale).toBe('zh-Hant-HK');
	});

	it('saves zh-Hant-HK overrides under zh-Hant-HK/prompt-templates even when active locale is en', async () => {
		setActiveLocale('en');
		await memfs.writeTextFileEnsuringDir('config/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh default');
		mockStoryFolders({ zh: null });
		const resolveSpy = vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Chinese Story');

		const result = await saveStoryPrompt({ id: 'zh', name: 'Chinese Story', locale: 'zh-Hant-HK' }, WRITER_ROLE, 'zh custom override');

		const zhOverridePath = 'Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md';
		expect(resolveSpy).toHaveBeenCalledWith('zh', 'Chinese Story');
		expect(result).toEqual({
			status: 'saved-override',
			hasOverride: true,
			content: 'zh custom override',
			defaultContent: 'zh default',
			overridePath: zhOverridePath,
		});
		expect(await memfs.readTextFile(zhOverridePath)).toBe('zh custom override');
		expect(await memfs.exists('Chinese Story/en/prompt-templates/writer/writer-role.md')).toBe(false);
		expect(getActiveLocale()).toBe('en');
	});

	it('reports override statuses using the normalized story locale path', async () => {
		setActiveLocale('en');
		await memfs.writeTextFileEnsuringDir('Chinese Story/zh-Hant-HK/prompt-templates/writer/writer-role.md', 'zh override');
		await memfs.writeTextFileEnsuringDir('Chinese Story/en/prompt-templates/main-chat-system-prompt.md', 'en override');
		mockStoryFolders({ zh: 'Chinese Story' });
		forbidFolderResolution();

		const statuses = await getStoryPromptOverrideStatuses('zh', 'zh-Hant-HK', [WRITER_ROLE, SYSTEM_PROMPT]);

		expect(statuses).toEqual({ [WRITER_ROLE]: true, [SYSTEM_PROMPT]: false });
	});

	it('defaults stories without a locale to en for loads, saves, and statuses', async () => {
		await memfs.writeTextFileEnsuringDir('config/en/prompt-templates/writer/writer-role.md', 'en default');
		mockStoryFolders({ legacy: null });
		vi.spyOn(storyFolders, 'resolveStoryFolder').mockResolvedValue('Legacy Story');

		const statuses = await getStoryPromptOverrideStatuses('legacy', '', [WRITER_ROLE]);
		expect(statuses).toEqual({ [WRITER_ROLE]: false });

		const saved = await saveStoryPrompt({ id: 'legacy', name: 'Legacy Story' }, WRITER_ROLE, 'legacy override');
		expect(saved.overridePath).toBe('Legacy Story/en/prompt-templates/writer/writer-role.md');
		expect(saved.defaultContent).toBe('en default');
	});
});

describe('prompt file extensions', () => {
	it('allows only .txt and .md extensions', () => {
		expect(ALLOWED_PROMPT_FILE_EXTENSIONS).toEqual(['.txt', '.md']);
	});

	it('accepts .txt and .md files case-insensitively, including spaces and dots in names', () => {
		expect(isAllowedPromptFileName('custom.md')).toBe(true);
		expect(isAllowedPromptFileName('notes.txt')).toBe(true);
		expect(isAllowedPromptFileName('notes.TXT')).toBe(true);
		expect(isAllowedPromptFileName('My Prompt.MD')).toBe(true);
		expect(isAllowedPromptFileName('my.custom.prompt.md')).toBe(true);
		expect(isAllowedPromptFileName('  padded.md  ')).toBe(true);
		expect(isAllowedPromptFileName('dir/sub/notes.txt')).toBe(true);
	});

	it('rejects unsupported, missing, or misleading extensions', () => {
		expect(isAllowedPromptFileName('prompt.json')).toBe(false);
		expect(isAllowedPromptFileName('prompt.yaml')).toBe(false);
		expect(isAllowedPromptFileName('prompt.pdf')).toBe(false);
		expect(isAllowedPromptFileName('prompt.txt.bak')).toBe(false);
		expect(isAllowedPromptFileName('prompt.docx')).toBe(false);
		expect(isAllowedPromptFileName('md')).toBe(false);
		expect(isAllowedPromptFileName('txt')).toBe(false);
		expect(isAllowedPromptFileName('.md')).toBe(false);
		expect(isAllowedPromptFileName('.txt')).toBe(false);
		expect(isAllowedPromptFileName('')).toBe(false);
		expect(isAllowedPromptFileName('   ')).toBe(false);
	});
});

describe('prompt placeholder extraction', () => {
	it('extracts camelCase and space-containing tokens', () => {
		const tokens = extractPromptPlaceholders('{{act number}} {{writerOutputHeader}} {{story title}} {{character name}}');
		expect(tokens).toEqual(new Set(['{{act number}}', '{{writerOutputHeader}}', '{{story title}}', '{{character name}}']));
	});

	it('deduplicates repeated placeholder appearances', () => {
		const tokens = extractPromptPlaceholders('{{a}} {{a}} {{b}} {{a}}');
		expect(tokens).toEqual(new Set(['{{a}}', '{{b}}']));
	});

	it('ignores unclosed braces and multi-line spans', () => {
		const tokens = extractPromptPlaceholders('{{unclosed {{\nfoo\n}} {{line\nbreak}} {{ok}} {{}}');
		expect(tokens).toEqual(new Set(['{{ok}}']));
	});

	it('returns an empty set when there are no placeholders', () => {
		expect(extractPromptPlaceholders('plain text with no tokens')).toEqual(new Set());
		expect(extractPromptPlaceholders('')).toEqual(new Set());
	});
});

describe('prompt placeholder diff', () => {
	it('ignores different occurrence counts when token sets match', () => {
		const diff = diffPromptPlaceholders('Default {{a}}', 'Custom {{a}} {{a}} {{a}}');
		expect(diff).toEqual({ missing: [], extra: [], hasDifferences: false });
	});

	it('reports missing placeholders sorted', () => {
		const diff = diffPromptPlaceholders('{{zeta}} {{alpha}} {{shared}}', '{{shared}}');
		expect(diff).toEqual({
			missing: ['{{alpha}}', '{{zeta}}'],
			extra: [],
			hasDifferences: true,
		});
	});

	it('reports extra placeholders sorted', () => {
		const diff = diffPromptPlaceholders('{{shared}}', '{{shared}} {{zeta}} {{alpha}}');
		expect(diff).toEqual({
			missing: [],
			extra: ['{{alpha}}', '{{zeta}}'],
			hasDifferences: true,
		});
	});

	it('reports both missing and extra placeholders sorted', () => {
		const diff = diffPromptPlaceholders('{{defaultOnly}} {{shared}}', '{{customOnly}} {{shared}}');
		expect(diff).toEqual({
			missing: ['{{defaultOnly}}'],
			extra: ['{{customOnly}}'],
			hasDifferences: true,
		});
	});

	it('reports no differences when neither contains placeholders', () => {
		expect(diffPromptPlaceholders('plain default', 'plain custom')).toEqual({
			missing: [],
			extra: [],
			hasDifferences: false,
		});
	});
});
