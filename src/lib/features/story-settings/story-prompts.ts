// Registers bundled prompt contents with config-manifest before getBundledContent lookups.
import '#lib/fs/prompts.ts';
import { fs } from '#lib/fs/file-system.ts';
import { getBundledContent } from '#lib/fs/config-manifest.ts';
import { SUPPORTED_LOCALES, type SupportedLocale } from '#lib/fs/prompt-loader.ts';
import { readFileContent, saveFileContent, deleteFile } from '#lib/fs/file-tree.ts';
import * as dbStoryFolders from '#lib/db/story-folders.ts';
import * as storyFolders from '#lib/fs/story-folders.ts';
import * as fileActions from '#lib/features/file-actions.ts';
import type { FileActionState } from '#lib/features/file-actions.ts';
import { t } from '#lib/i18n/index.ts';
import { log } from '#lib/logging/logger.ts';
import { ALL_CURATED_PROMPT_PATHS } from './story-prompt-catalog.ts';

export interface StoryPromptTarget {
	id: string;
	name: string;
	locale?: string | null;
}

export interface LoadedStoryPrompt {
	content: string;
	defaultContent: string;
	hasOverride: boolean;
	overridePath: string | null;
	locale: SupportedLocale;
}

export type SaveStoryPromptStatus = 'saved-override' | 'reverted-to-default' | 'unchanged-default';

export interface SaveStoryPromptResult {
	status: SaveStoryPromptStatus;
	hasOverride: boolean;
	content: string;
	defaultContent: string;
	overridePath: string | null;
}

export interface CopyTargetStoryOption {
	story: StoryPromptTarget;
	hasExistingOverride: boolean;
}

export interface CopySourceStoryOption {
	story: StoryPromptTarget;
	overridePath: string;
}

export function normalizeStoryLocale(locale: string | null | undefined): SupportedLocale {
	if (!locale) return 'en';
	const trimmed = locale.trim();
	if (!trimmed) return 'en';
	const matched = SUPPORTED_LOCALES.find((supported) => supported === trimmed);
	if (matched) return matched;
	if (trimmed.toLowerCase().startsWith('zh')) return 'zh-Hant-HK';
	return 'en';
}

export function normalizeLineEndings(text: string): string {
	return text.replaceAll('\r\n', '\n');
}

export const ALLOWED_PROMPT_FILE_EXTENSIONS = ['.txt', '.md'] as const;

export function isAllowedPromptFileName(fileName: string): boolean {
	const trimmed = fileName.trim().toLowerCase();
	return ALLOWED_PROMPT_FILE_EXTENSIONS.some((extension) => trimmed.length > extension.length && trimmed.endsWith(extension));
}

export interface PromptPlaceholderDiff {
	missing: string[];
	extra: string[];
	hasDifferences: boolean;
}

export function extractPromptPlaceholders(content: string): Set<string> {
	return new Set(content.match(/\{\{[^{}\r\n]+\}\}/g) ?? []);
}

export function diffPromptPlaceholders(defaultContent: string, customContent: string): PromptPlaceholderDiff {
	const defaultSet = extractPromptPlaceholders(defaultContent);
	const customSet = extractPromptPlaceholders(customContent);
	const missing = [...defaultSet].filter((token) => !customSet.has(token)).sort();
	const extra = [...customSet].filter((token) => !defaultSet.has(token)).sort();
	return { missing, extra, hasDifferences: missing.length > 0 || extra.length > 0 };
}

export function buildConfigPromptPath(locale: string, relativePath: string): string {
	return `config/${normalizeStoryLocale(locale)}/prompt-templates/${relativePath}`;
}

export function buildStoryPromptPath(storyFolder: string, locale: string, relativePath: string): string {
	return `${storyFolder}/${normalizeStoryLocale(locale)}/prompt-templates/${relativePath}`;
}

export async function readEffectiveDefaultPrompt(locale: string, relativePath: string): Promise<string> {
	const configPath = buildConfigPromptPath(locale, relativePath);
	if (await fs.exists(configPath)) {
		return await readFileContent(configPath);
	}
	return getBundledContent(configPath.slice('config/'.length)) ?? '';
}

export async function findExistingStoryOverridePath(storyId: string, locale: string, relativePath: string): Promise<string | null> {
	const storyFolder = await dbStoryFolders.getStoryFolder(storyId);
	if (!storyFolder) return null;
	const overridePath = buildStoryPromptPath(storyFolder, locale, relativePath);
	return (await fs.exists(overridePath)) ? overridePath : null;
}

export async function getStoryPromptOverrideStatuses(
	storyId: string,
	locale: string,
	relativePaths: readonly string[] = ALL_CURATED_PROMPT_PATHS
): Promise<Record<string, boolean>> {
	const normalizedLocale = normalizeStoryLocale(locale);
	const storyFolder = await dbStoryFolders.getStoryFolder(storyId);
	const statuses: Record<string, boolean> = {};
	for (const relativePath of relativePaths) {
		const overridePath = storyFolder ? buildStoryPromptPath(storyFolder, normalizedLocale, relativePath) : null;
		statuses[relativePath] = overridePath ? await fs.exists(overridePath) : false;
	}
	return statuses;
}

export async function loadStoryPrompt(storyId: string, locale: string, relativePath: string): Promise<LoadedStoryPrompt> {
	const normalizedLocale = normalizeStoryLocale(locale);
	const defaultContent = await readEffectiveDefaultPrompt(normalizedLocale, relativePath);
	const overridePath = await findExistingStoryOverridePath(storyId, normalizedLocale, relativePath);
	if (overridePath) {
		const content = await readFileContent(overridePath);
		return { content, defaultContent, hasOverride: true, overridePath, locale: normalizedLocale };
	}
	return { content: defaultContent, defaultContent, hasOverride: false, overridePath: null, locale: normalizedLocale };
}

export async function saveStoryPrompt(story: StoryPromptTarget, relativePath: string, newContent: string): Promise<SaveStoryPromptResult> {
	const locale = normalizeStoryLocale(story.locale);
	const defaultContent = await readEffectiveDefaultPrompt(locale, relativePath);

	if (normalizeLineEndings(newContent) === normalizeLineEndings(defaultContent)) {
		const existingOverridePath = await findExistingStoryOverridePath(story.id, locale, relativePath);
		if (existingOverridePath) {
			await deleteFile(existingOverridePath);
			return {
				status: 'reverted-to-default',
				hasOverride: false,
				content: defaultContent,
				defaultContent,
				overridePath: null,
			};
		}
		return {
			status: 'unchanged-default',
			hasOverride: false,
			content: defaultContent,
			defaultContent,
			overridePath: null,
		};
	}

	const storyFolder = await storyFolders.resolveStoryFolder(story.id, story.name);
	const overridePath = buildStoryPromptPath(storyFolder, locale, relativePath);
	await saveFileContent(overridePath, newContent);
	return {
		status: 'saved-override',
		hasOverride: true,
		content: newContent,
		defaultContent,
		overridePath,
	};
}

export async function listStoryCopyTargets(
	locale: string,
	allStories: readonly StoryPromptTarget[],
	relativePath: string,
	excludeStoryId?: string
): Promise<CopyTargetStoryOption[]> {
	const normalizedLocale = normalizeStoryLocale(locale);
	const options: CopyTargetStoryOption[] = [];
	for (const story of allStories) {
		if (story.id === excludeStoryId) continue;
		if (normalizeStoryLocale(story.locale) !== normalizedLocale) continue;
		const exists = (await findExistingStoryOverridePath(story.id, normalizedLocale, relativePath)) !== null;
		options.push({ story, hasExistingOverride: exists });
	}
	return options;
}

export async function listStoryCopySources(
	locale: string,
	allStories: readonly StoryPromptTarget[],
	relativePath: string,
	excludeStoryId?: string
): Promise<CopySourceStoryOption[]> {
	const normalizedLocale = normalizeStoryLocale(locale);
	const options: CopySourceStoryOption[] = [];
	for (const story of allStories) {
		if (story.id === excludeStoryId) continue;
		if (normalizeStoryLocale(story.locale) !== normalizedLocale) continue;
		const overridePath = await findExistingStoryOverridePath(story.id, normalizedLocale, relativePath);
		if (overridePath) {
			options.push({ story, overridePath });
		}
	}
	return options;
}

export async function listCopyTargetStories(
	currentStory: StoryPromptTarget,
	allStories: readonly StoryPromptTarget[],
	relativePath: string
): Promise<CopyTargetStoryOption[]> {
	return listStoryCopyTargets(currentStory.locale ?? 'en', allStories, relativePath, currentStory.id);
}

export async function listCopySourceStories(
	currentStory: StoryPromptTarget,
	allStories: readonly StoryPromptTarget[],
	relativePath: string
): Promise<CopySourceStoryOption[]> {
	return listStoryCopySources(currentStory.locale ?? 'en', allStories, relativePath, currentStory.id);
}

export async function copyPromptToStory(
	actions: FileActionState,
	currentOverridePath: string,
	targetStory: StoryPromptTarget,
	onComplete: () => Promise<void>
): Promise<void> {
	actions.isCopying = true;
	actions.actionError = null;
	try {
		const targetStoryFolder = await storyFolders.resolveStoryFolder(targetStory.id, targetStory.name);
		await fileActions.handleCopyToAnotherStory(actions, currentOverridePath, targetStoryFolder, onComplete);
	} catch (err) {
		if (!actions.actionError) {
			actions.actionError = err instanceof Error ? err.message : String(err);
			await log.error('story-prompts', 'Failed to copy prompt to story', err);
		}
	} finally {
		actions.isCopying = false;
	}
}

export async function copyPromptFromStory(
	actions: FileActionState,
	sourceOverridePath: string,
	currentStory: StoryPromptTarget,
	relativePath: string,
	onComplete: () => Promise<void>
): Promise<void> {
	actions.isCopying = true;
	actions.actionError = null;
	try {
		if (!(await fs.exists(sourceOverridePath))) {
			actions.actionError = t('storySettings.prompts.errors.sourceOverrideNotFound');
			return;
		}

		const locale = normalizeStoryLocale(currentStory.locale);
		const defaultContent = await readEffectiveDefaultPrompt(locale, relativePath);
		const sourceContent = await readFileContent(sourceOverridePath);

		if (normalizeLineEndings(sourceContent) === normalizeLineEndings(defaultContent)) {
			const existingOverridePath = await findExistingStoryOverridePath(currentStory.id, locale, relativePath);
			if (existingOverridePath) {
				await fileActions.handleDeleteFile(actions, existingOverridePath, onComplete);
			} else {
				await onComplete();
			}
			return;
		}

		const currentStoryFolder = await storyFolders.resolveStoryFolder(currentStory.id, currentStory.name);
		await fileActions.handleCopyToAnotherStory(actions, sourceOverridePath, currentStoryFolder, onComplete);
	} catch (err) {
		if (!actions.actionError) {
			actions.actionError = err instanceof Error ? err.message : String(err);
			await log.error('story-prompts', 'Failed to copy prompt from story', err);
		}
	} finally {
		actions.isCopying = false;
	}
}

export async function revertPromptToDefault(
	actions: FileActionState,
	currentOverridePath: string,
	onComplete: () => Promise<void>
): Promise<void> {
	await fileActions.handleDeleteFile(actions, currentOverridePath, onComplete);
}
