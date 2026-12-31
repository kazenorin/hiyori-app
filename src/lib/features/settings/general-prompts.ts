import '#lib/fs/prompts.ts';
import { fs } from '#lib/fs/file-system.ts';
import { getBundledContent, hashContent, loadManifest } from '#lib/fs/config-manifest.ts';
import type { SupportedLocale } from '#lib/fs/prompt-loader.ts';
import * as fileTree from '#lib/fs/file-tree.ts';
import * as dbStoryFolders from '#lib/db/story-folders.ts';
import * as storyFolders from '#lib/fs/story-folders.ts';
import * as fileActions from '#lib/features/file-actions.ts';
import type { FileActionState } from '#lib/features/file-actions.ts';
import {
	buildConfigPromptPath,
	buildStoryPromptPath,
	normalizeLineEndings,
	normalizeStoryLocale,
	type CopySourceStoryOption,
	type CopyTargetStoryOption,
	type StoryPromptTarget,
} from '#lib/features/story-settings/story-prompts.ts';
import { ALL_GENERAL_CURATED_PROMPT_PATHS } from './general-prompt-catalog.ts';

const manifest = loadManifest();

export type { CopySourceStoryOption, CopyTargetStoryOption, StoryPromptTarget };

export interface LoadedGlobalPrompt {
	content: string;
	defaultContent: string;
	isCustomized: boolean;
	configPath: string;
	locale: SupportedLocale;
}

export type SaveGlobalPromptStatus = 'saved-custom' | 'restored-default' | 'unchanged-default';

export interface SaveGlobalPromptResult {
	status: SaveGlobalPromptStatus;
	isCustomized: boolean;
	content: string;
	defaultContent: string;
	configPath: string;
}

function normalizeLocale(locale: string): SupportedLocale {
	return normalizeStoryLocale(locale) as SupportedLocale;
}

async function contentMatchesBundledDefault(configPath: string, content: string, defaultContent: string): Promise<boolean> {
	const manifestEntry = manifest.get(configPath.slice('config/'.length));
	if (manifestEntry && manifestEntry.hash !== null) {
		const { trimmed } = await hashContent(content);
		return trimmed === manifestEntry.hash;
	}
	return normalizeLineEndings(content).trim() === normalizeLineEndings(defaultContent).trim();
}

async function findExistingStoryOverridePath(storyId: string, locale: string, relativePath: string): Promise<string | null> {
	const storyFolder = await dbStoryFolders.getStoryFolder(storyId);
	if (!storyFolder) return null;
	const overridePath = buildStoryPromptPath(storyFolder, locale, relativePath);
	return (await fs.exists(overridePath)) ? overridePath : null;
}

export function getBundledDefaultPrompt(locale: string, relativePath: string): string {
	const configPath = buildConfigPromptPath(locale, relativePath);
	return getBundledContent(configPath.slice('config/'.length)) ?? '';
}

export async function isGlobalPromptCustomized(locale: string, relativePath: string): Promise<boolean> {
	const configPath = buildConfigPromptPath(locale, relativePath);
	if (!(await fs.exists(configPath))) return false;
	return await fileTree.isConfigUserModified(configPath);
}

export async function getGlobalPromptCustomizedStatuses(
	locale: string,
	relativePaths: readonly string[] = ALL_GENERAL_CURATED_PROMPT_PATHS
): Promise<Record<string, boolean>> {
	const statuses: Record<string, boolean> = {};
	for (const relativePath of relativePaths) {
		statuses[relativePath] = await isGlobalPromptCustomized(locale, relativePath);
	}
	return statuses;
}

export async function loadGlobalPrompt(locale: string, relativePath: string): Promise<LoadedGlobalPrompt> {
	const normalizedLocale = normalizeLocale(locale);
	const configPath = buildConfigPromptPath(normalizedLocale, relativePath);
	const defaultContent = getBundledDefaultPrompt(normalizedLocale, relativePath);
	if (await fs.exists(configPath)) {
		const content = await fileTree.readFileContent(configPath);
		const isCustomized = await fileTree.isConfigUserModified(configPath);
		return { content, defaultContent, isCustomized, configPath, locale: normalizedLocale };
	}
	return { content: defaultContent, defaultContent, isCustomized: false, configPath, locale: normalizedLocale };
}

export async function saveGlobalPrompt(locale: string, relativePath: string, newContent: string): Promise<SaveGlobalPromptResult> {
	const normalizedLocale = normalizeLocale(locale);
	const configPath = buildConfigPromptPath(normalizedLocale, relativePath);
	const defaultContent = getBundledDefaultPrompt(normalizedLocale, relativePath);
	const matchesDefault = await contentMatchesBundledDefault(configPath, newContent, defaultContent);
	const currentlyCustomized = await isGlobalPromptCustomized(normalizedLocale, relativePath);

	if (matchesDefault) {
		if (currentlyCustomized) {
			await fileTree.restoreConfigDefault(configPath);
			return { status: 'restored-default', isCustomized: false, content: defaultContent, defaultContent, configPath };
		}
		return { status: 'unchanged-default', isCustomized: false, content: defaultContent, defaultContent, configPath };
	}

	await fileTree.saveFileContent(configPath, newContent);
	return { status: 'saved-custom', isCustomized: true, content: newContent, defaultContent, configPath };
}

export async function listGlobalCopyTargetStories(
	locale: string,
	allStories: readonly StoryPromptTarget[],
	relativePath: string
): Promise<CopyTargetStoryOption[]> {
	const normalizedLocale = normalizeLocale(locale);
	const options: CopyTargetStoryOption[] = [];
	for (const story of allStories) {
		if (normalizeStoryLocale(story.locale) !== normalizedLocale) continue;
		const hasExistingOverride = (await findExistingStoryOverridePath(story.id, normalizedLocale, relativePath)) !== null;
		options.push({ story, hasExistingOverride });
	}
	return options;
}

export async function listGlobalCopySourceStories(
	locale: string,
	allStories: readonly StoryPromptTarget[],
	relativePath: string
): Promise<CopySourceStoryOption[]> {
	const normalizedLocale = normalizeLocale(locale);
	const options: CopySourceStoryOption[] = [];
	for (const story of allStories) {
		if (normalizeStoryLocale(story.locale) !== normalizedLocale) continue;
		const overridePath = await findExistingStoryOverridePath(story.id, normalizedLocale, relativePath);
		if (overridePath) {
			options.push({ story, overridePath });
		}
	}
	return options;
}

export async function copyGlobalPromptToStory(
	actions: FileActionState,
	configFilePath: string,
	targetStory: StoryPromptTarget,
	onComplete: () => Promise<void>
): Promise<void> {
	actions.isCopying = true;
	actions.actionError = null;
	try {
		if (!(await fs.exists(configFilePath))) {
			actions.actionError = 'Global prompt file not found';
			return;
		}
		const targetStoryFolder = await storyFolders.resolveStoryFolder(targetStory.id, targetStory.name);
		await fileActions.handleCopyToStory(actions, configFilePath, targetStoryFolder, onComplete);
	} catch (err) {
		actions.actionError ??= err instanceof Error ? err.message : String(err);
	} finally {
		actions.isCopying = false;
	}
}

export async function copyGlobalPromptFromStory(
	actions: FileActionState,
	sourceOverridePath: string,
	locale: string,
	relativePath: string,
	onComplete: () => Promise<void>
): Promise<void> {
	actions.isCopying = true;
	actions.actionError = null;
	try {
		if (!(await fs.exists(sourceOverridePath))) {
			actions.actionError = 'Source prompt override not found';
			return;
		}
		const normalizedLocale = normalizeLocale(locale);
		const configPath = buildConfigPromptPath(normalizedLocale, relativePath);
		const defaultContent = getBundledDefaultPrompt(normalizedLocale, relativePath);
		const sourceContent = await fileTree.readFileContent(sourceOverridePath);

		if (await contentMatchesBundledDefault(configPath, sourceContent, defaultContent)) {
			if (await isGlobalPromptCustomized(normalizedLocale, relativePath)) {
				await fileTree.restoreConfigDefault(configPath);
			}
			await onComplete();
			return;
		}

		await fileActions.handleCopyToConfig(actions, sourceOverridePath, onComplete);
	} catch (err) {
		actions.actionError ??= err instanceof Error ? err.message : String(err);
	} finally {
		actions.isCopying = false;
	}
}

export async function restoreGlobalPromptToDefault(
	actions: FileActionState,
	configFilePath: string,
	onComplete: () => Promise<void>
): Promise<void> {
	actions.isRestoring = true;
	actions.actionError = null;
	try {
		await fileTree.restoreConfigDefault(configFilePath);
		await onComplete();
	} catch (err) {
		actions.actionError = err instanceof Error ? err.message : String(err);
	} finally {
		actions.isRestoring = false;
	}
}
