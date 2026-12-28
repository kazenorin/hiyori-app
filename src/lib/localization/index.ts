import { LocaleStringBundle, registerLocaleStringDefaults, flattenToPaths } from '#lib/fs/locale-string-loader.ts';
import { log } from '#lib/logging/logger.ts';
import { registerBundledContent } from '#lib/fs/config-manifest.ts';
import defaultEnStrings from '#lib/fs/locale-strings/en.yaml?raw';
import defaultZhHantHkStrings from '#lib/fs/locale-strings/zh-Hant-HK.yaml?raw';

let cache: Record<string, string> = {};
let loadGeneration = 0;
const enBundle = new LocaleStringBundle({ locale: 'en', defaultContent: defaultEnStrings });
const zhHantHkBundle = new LocaleStringBundle({ locale: 'zh-Hant-HK', defaultContent: defaultZhHantHkStrings });

export type LocaleStringLookup = (key: string, params?: Record<string, string | number>) => string;

registerLocaleStringDefaults([enBundle, zhHantHkBundle]);
registerBundledContent('en/locale-strings.yaml', defaultEnStrings);
registerBundledContent('zh-Hant-HK/locale-strings.yaml', defaultZhHantHkStrings);

export async function loadLocaleStrings(locale: string, storyId?: string, storyName?: string): Promise<void> {
	const generation = ++loadGeneration;
	const data = await loadBundleData(locale, storyId, storyName);

	if (generation !== loadGeneration) return;
	cache = flattenToPaths(data);
}

export async function resolveLocaleStringsForStory(locale: string, storyId?: string, storyName?: string): Promise<LocaleStringLookup> {
	const data = await loadBundleData(locale, storyId, storyName);
	const strings = flattenToPaths(data);
	return (key, params) => lookupString(strings, key, params);
}

function getBundle(locale: string): LocaleStringBundle {
	if (locale === 'zh-Hant-HK') return zhHantHkBundle;
	return enBundle;
}

async function loadBundleData(locale: string, storyId?: string, storyName?: string): Promise<Record<string, unknown>> {
	const bundle = getBundle(locale);
	if (storyId && storyName) {
		const storyFolder = await resolveStoryFolder(storyId, storyName);
		return await bundle.loadForStory(storyFolder);
	}
	return await bundle.load();
}

async function resolveStoryFolder(_storyId: string, _storyName: string): Promise<string> {
	try {
		// To avoid circular dependencies, if `story-folders` needs localization too.
		const { resolveStoryFolder: resolve } = await import('#lib/fs/story-folders.ts');
		return await resolve(_storyId, _storyName);
	} catch {
		return '';
	}
}

function lookupString(strings: Record<string, string>, key: string, params?: Record<string, string | number>): string {
	const template = strings[key];
	if (template === undefined) {
		void log.warn('locale-strings', `Missing locale string key: ${key}`);
		return key;
	}
	return formatString(template, params);
}

function formatString(template: string, params?: Record<string, string | number>): string {
	if (!params) return template;

	return template.replace(/\{\{(\w+)}}/g, (match, paramKey) => {
		const value = params[paramKey];
		return value !== undefined ? String(value) : match;
	});
}

export function ls(key: string, params?: Record<string, string | number>): string {
	return lookupString(cache, key, params);
}
