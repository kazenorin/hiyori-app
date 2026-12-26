import { actSummaryHeader, turnOfEventsHeader, summaryHeader, sectionFormat } from '#lib/definitions/common-headers.ts';
import { sceneWithNumberLabel, locationLabel, timeLabel, aliasesLabel, lastUpdateLabel } from '#lib/definitions/common-labels.ts';
import {
	stateLabel,
	loglineLabel,
	goalLabel,
	relationshipsLabel,
	voiceLabel,
	traitsLabel,
	importanceLabel,
} from '#lib/definitions/character-profile-labels.ts';
import { parseTraits, toCanonicalName, type CharacterImportance } from '#lib/db/character-profiles.ts';
import {
	sceneSummariesHeader,
	characterSummariesHeader,
	characterProfilesHeader,
	characterSummariesSinceSceneLabel,
} from '#lib/definitions/pipeline-prompts.ts';

// === Types ===

export interface CharacterAliasEntry {
	characterName: string;
	aliases: string[];
}

export interface SceneSummary {
	sceneNumber: number;
	title: string;
	time?: string;
	location: string;
	summary: string;
}

export interface CharacterSceneEntry {
	sceneNumber: number;
	summary: string;
}

export interface CharacterSummary {
	characterName: string;
	aliases: string[];
	sceneEntries: CharacterSceneEntry[];
}

export interface CharacterProfile {
	characterName: string;
	logline: string;
	state: string;
	goal: string;
	relationships: string;
	voice: string;
	traits: string[];
	importance: number | null;
}

export interface ActSummary {
	completedScenes: number;
	scenes: SceneSummary[];
	characters: CharacterSummary[];
	characterProfiles: CharacterProfile[];
	characterProfileLastScene: number | null;
	turnOfEvents: string | null;
	turnOfEventsSceneNumber: number | null;
	turnOfEventsSceneTitle: string | null;
}

export interface IncrementalUpdate {
	completedScenes?: number;
	newScene?: SceneSummary;
	characterUpdates: CharacterSummary[];
}

// === Helpers ===

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

import { stripCodeFences } from '#lib/utils/strings.ts';

function stripListMarker(text: string): string {
	return text.replace(/^[-*]\s+/, '');
}

/** Build a locale-aware regex matching "Scene N: Title" / "場景 N: Title" / etc. */
function buildSceneHeaderRegex(): RegExp {
	const sample = sceneWithNumberLabel(0);
	const numMatch = sample.match(/^(.*?)0(.*)$/);
	if (!numMatch) return /^(\d+)\s*[:\-–]\s*(.+)$/;
	const [, prefix, suffix] = numMatch;
	return new RegExp(`^${escapeRegex(prefix)}(\\d+)${escapeRegex(suffix)}\\s*[:\\-–]\\s*(.+)$`, 'i');
}

function extractLabeledValue(text: string, label: string): string | null {
	const regex = new RegExp(`^${escapeRegex(label)}[:：]\\s*(.*)$`, 'i');
	const match = text.match(regex);
	if (!match) return null;
	const value = match[1].trim();
	return value.length > 0 ? value : null;
}

function isLabeledLine(text: string, label: string): boolean {
	return new RegExp(`^${escapeRegex(label)}[:：]`, 'i').test(text);
}

// === H2 Section Splitter ===

function splitByH2Sections(content: string): Map<string, string> {
	const sections = new Map<string, string>();
	const h2Regex = /^## (.+)$/;
	let currentHeader: string | null = null;
	const currentLines: string[] = [];

	for (const line of content.split('\n')) {
		const match = line.match(h2Regex);
		if (match) {
			if (currentHeader !== null) {
				sections.set(currentHeader, currentLines.join('\n').trim());
			}
			currentHeader = match[1].trim();
			currentLines.length = 0;
		} else if (currentHeader !== null) {
			currentLines.push(line);
		}
	}

	if (currentHeader !== null) {
		sections.set(currentHeader, currentLines.join('\n').trim());
	}

	return sections;
}

// === Sub-parsers ===

function parseScenesBody(body: string): SceneSummary[] {
	const scenes: SceneSummary[] = [];
	const sceneHeaderRegex = buildSceneHeaderRegex();
	let currentScene: SceneSummary | null = null;

	for (const line of body.split('\n')) {
		const trimmed = line.trim();
		const h3Match = trimmed.match(/^###\s+(.+)$/);
		if (h3Match) {
			if (currentScene) scenes.push(currentScene);
			const headerText = h3Match[1];
			const sceneMatch = headerText.match(sceneHeaderRegex);
			currentScene = sceneMatch
				? { sceneNumber: parseInt(sceneMatch[1], 10), title: sceneMatch[2].trim(), location: '', summary: '' }
				: { sceneNumber: 0, title: headerText.trim(), location: '', summary: '' };
			continue;
		}

		if (!currentScene) continue;

		const text = stripListMarker(trimmed);
		if (!text) continue;

		const time = extractLabeledValue(text, timeLabel());
		if (time !== null) {
			currentScene.time = time;
			continue;
		}
		if (isLabeledLine(text, timeLabel())) continue;

		const location = extractLabeledValue(text, locationLabel());
		if (location !== null) {
			currentScene.location = location;
			continue;
		}
		if (isLabeledLine(text, locationLabel())) continue;

		const summary = extractLabeledValue(text, summaryHeader());
		if (summary !== null) {
			currentScene.summary = summary;
			continue;
		}
		if (isLabeledLine(text, summaryHeader())) continue;

		if (!currentScene.summary) {
			currentScene.summary = text;
		} else if (!currentScene.location) {
			currentScene.location = text;
		}
	}

	if (currentScene) scenes.push(currentScene);
	return scenes;
}

/** The summarizer may re-emit a scene; the later summary of a scene replaces the earlier one. */
function dedupeSceneEntries(entries: CharacterSceneEntry[]): CharacterSceneEntry[] {
	const byScene = new Map<number, CharacterSceneEntry>();
	for (const entry of entries) byScene.set(entry.sceneNumber, entry);
	return [...byScene.values()];
}

function parseCharactersBody(body: string): CharacterSummary[] {
	const characters: CharacterSummary[] = [];
	const sceneItemRegex = buildSceneHeaderRegex();
	const aliasRegex = new RegExp(`^${escapeRegex(aliasesLabel())}:\\s*\\[?(.+?)\\]?$`, 'i');
	let currentCharacter: CharacterSummary | null = null;

	for (const line of body.split('\n')) {
		const trimmed = line.trim();
		const h3Match = trimmed.match(/^###\s+(.+)$/);
		if (h3Match) {
			if (currentCharacter) characters.push(currentCharacter);
			// The summary template uses [bracket] placeholders; models copy the brackets
			// into names, and name-form drift breaks exact-match sceneDetails derivation
			// and mergeActSummary identity.
			currentCharacter = {
				characterName: h3Match[1]
					.trim()
					.replace(/^\[(.+)\]$/, '$1')
					.trim(),
				aliases: [],
				sceneEntries: [],
			};
			continue;
		}

		if (!currentCharacter) continue;

		const text = stripListMarker(trimmed);
		if (!text) continue;

		const aliasMatch = text.match(aliasRegex);
		if (aliasMatch) {
			currentCharacter.aliases = aliasMatch[1]
				.trim()
				.split(',')
				.map((a) => a.trim())
				.filter((a) => a.length > 0);
			continue;
		}

		const sceneMatch = text.match(sceneItemRegex);
		if (sceneMatch) {
			currentCharacter.sceneEntries = [
				...currentCharacter.sceneEntries,
				{ sceneNumber: parseInt(sceneMatch[1], 10), summary: sceneMatch[2].trim() },
			];
		}
	}

	if (currentCharacter) characters.push(currentCharacter);
	return characters.map((c) => ({ ...c, sceneEntries: dedupeSceneEntries(c.sceneEntries) }));
}

function parseLastSceneFromCharacterSummaries(body: string): number | null {
	const sample = characterSummariesSinceSceneLabel(0);
	const numMatch = sample.match(/^(.*?)0(.*?)$/s);
	if (!numMatch) return null;
	const [, prefix, suffix] = numMatch;
	const regex = new RegExp(`${escapeRegex(prefix)}(\\d+)${escapeRegex(suffix)}`);
	const match = body.match(regex);
	return match ? parseInt(match[1], 10) : null;
}

function parseTurnOfEventsBody(body: string): {
	turnOfEvents: string;
	turnOfEventsSceneNumber: number | null;
	turnOfEventsSceneTitle: string | null;
} {
	const sceneHeaderRegex = buildSceneHeaderRegex();
	let turnOfEventsSceneNumber: number | null = null;
	let turnOfEventsSceneTitle: string | null = null;
	const textLines: string[] = [];

	for (const line of body.split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) continue;

		const h3Match = trimmed.match(/^###\s+(.+)$/);
		if (h3Match) {
			const sceneMatch = h3Match[1].match(sceneHeaderRegex);
			if (sceneMatch) {
				turnOfEventsSceneNumber = parseInt(sceneMatch[1], 10);
				turnOfEventsSceneTitle = sceneMatch[2].trim();
			}
			continue;
		}

		textLines.push(trimmed);
	}

	return {
		turnOfEvents: textLines.join('\n'),
		turnOfEventsSceneNumber,
		turnOfEventsSceneTitle,
	};
}

export function parseProfilesBody(rawBody: string): { profiles: CharacterProfile[]; lastScene: number | null } {
	const body = stripCodeFences(rawBody).replace(/^##\s+.*\n?/, '');
	const profiles: CharacterProfile[] = [];
	let lastScene: number | null = null;
	let currentProfile: CharacterProfile | null = null;

	for (const line of body.split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) continue;

		const h3Match = trimmed.match(/^###\s+(.+)$/);
		if (h3Match) {
			if (currentProfile) profiles.push(currentProfile);
			currentProfile = {
				characterName: h3Match[1].trim(),
				logline: '',
				state: '',
				goal: '',
				relationships: '',
				voice: '',
				traits: [],
				importance: null,
			};
			continue;
		}

		if (!currentProfile) {
			const lastUpdateMatch = extractLabeledValue(trimmed, lastUpdateLabel());
			if (lastUpdateMatch) {
				const numMatch = lastUpdateMatch.match(/(\d+)/);
				if (numMatch) {
					lastScene = parseInt(numMatch[1], 10);
				}
			}
			continue;
		}

		const text = stripListMarker(trimmed);
		if (!text) continue;

		const logline = extractLabeledValue(text, loglineLabel());
		if (logline !== null) {
			currentProfile.logline = logline;
			continue;
		}

		const state = extractLabeledValue(text, stateLabel());
		if (state !== null) {
			currentProfile.state = state;
			continue;
		}

		const goal = extractLabeledValue(text, goalLabel());
		if (goal !== null) {
			currentProfile.goal = goal;
			continue;
		}

		const relationships = extractLabeledValue(text, relationshipsLabel());
		if (relationships !== null) {
			currentProfile.relationships = relationships;
			continue;
		}

		const voice = extractLabeledValue(text, voiceLabel());
		if (voice !== null) {
			currentProfile.voice = voice;
			continue;
		}

		const traits = extractLabeledValue(text, traitsLabel());
		if (traits !== null) {
			currentProfile.traits = parseTraits(traits);
			continue;
		}

		const importance = extractLabeledValue(text, importanceLabel());
		if (importance !== null) {
			const num = parseInt(importance, 10);
			if (!isNaN(num) && num >= 1 && num <= 4) {
				currentProfile.importance = num as CharacterImportance;
			}
			continue;
		}
	}

	if (currentProfile) profiles.push(currentProfile);
	return { profiles, lastScene };
}

// === Public API ===

export function parseCharacterAliases(actSummaryMarkdown: string): CharacterAliasEntry[] {
	const entries: CharacterAliasEntry[] = [];
	let currentName: string | null = null;
	let currentAliases: string[] = [];
	const headerPrefix = `## ${characterSummariesHeader()}`;
	const aliasRegex = new RegExp(`^-?\\s*${escapeRegex(aliasesLabel())}:\\s*\\[?(.+?)\\]?$`, 'i');

	let foundSection = false;

	for (const line of actSummaryMarkdown.split('\n')) {
		if (!foundSection) {
			if (line.trim() === headerPrefix) foundSection = true;
			continue;
		}

		const headerMatch = line.match(/^###\s+(.+)$/);
		if (headerMatch) {
			if (currentName !== null) {
				entries.push({ characterName: currentName, aliases: currentAliases });
			}
			currentName = headerMatch[1].trim();
			currentAliases = [];
			continue;
		}

		if (currentName !== null) {
			const aliasMatch = line.match(aliasRegex);
			if (aliasMatch) {
				currentAliases = aliasMatch[1]
					.trim()
					.split(',')
					.map((a) => a.trim())
					.filter((a) => a.length > 0);
			}
		}
	}

	if (currentName !== null) {
		entries.push({ characterName: currentName, aliases: currentAliases });
	}

	return entries;
}

export function parseActSummary(markdown: string): ActSummary {
	const content = stripCodeFences(markdown);
	const sections = splitByH2Sections(content);

	const scenesBody = sections.get(sceneSummariesHeader()) ?? null;
	const charactersBody = sections.get(characterSummariesHeader()) ?? null;
	const profilesBody = sections.get(characterProfilesHeader()) ?? null;
	const turnOfEventsBody = sections.get(turnOfEventsHeader()) ?? null;

	const scenes = scenesBody ? parseScenesBody(scenesBody) : [];
	const characters = charactersBody ? parseCharactersBody(charactersBody) : [];
	const profilesResult = profilesBody
		? parseProfilesBody(profilesBody)
		: { profiles: [] as CharacterProfile[], lastScene: null as number | null };
	if (profilesResult.lastScene === null && charactersBody) {
		profilesResult.lastScene = parseLastSceneFromCharacterSummaries(charactersBody);
	}
	const toeResult = turnOfEventsBody
		? parseTurnOfEventsBody(turnOfEventsBody)
		: {
				turnOfEvents: null as string | null,
				turnOfEventsSceneNumber: null as number | null,
				turnOfEventsSceneTitle: null as string | null,
			};

	return {
		completedScenes: 0,
		scenes,
		characters,
		characterProfiles: profilesResult.profiles,
		characterProfileLastScene: profilesResult.lastScene,
		turnOfEvents: toeResult.turnOfEvents,
		turnOfEventsSceneNumber: toeResult.turnOfEventsSceneNumber,
		turnOfEventsSceneTitle: toeResult.turnOfEventsSceneTitle,
	};
}

export function serializeActSummary(data: ActSummary): string {
	const lines: string[] = [];

	lines.push(sectionFormat(actSummaryHeader(), 1).trimEnd());
	lines.push('');
	lines.push(sectionFormat(sceneSummariesHeader()).trimEnd());

	if (data.completedScenes > 0) {
		lines.push(`${lastUpdateLabel()}: ${sceneWithNumberLabel(data.completedScenes)}`);
	}

	for (const scene of data.scenes) {
		lines.push(`### ${sceneWithNumberLabel(scene.sceneNumber)}: ${scene.title}`);
		const trimmedTime = scene.time?.trim();
		if (trimmedTime) {
			lines.push(`${timeLabel()}: ${trimmedTime}`);
		}
		if (scene.location) {
			lines.push(`${locationLabel()}: ${scene.location}`);
		}
		if (scene.summary) {
			lines.push(`${summaryHeader()}: ${scene.summary}`);
		}
		lines.push('');
	}

	if (data.characterProfiles.length > 0) {
		lines.push(sectionFormat(characterProfilesHeader()).trimEnd());
		if (data.characterProfileLastScene != null) {
			lines.push(`${lastUpdateLabel()}: ${sceneWithNumberLabel(data.characterProfileLastScene)}`);
		}
		for (const profile of data.characterProfiles) {
			lines.push(`### ${profile.characterName}`);
			lines.push(`- ${loglineLabel()}: ${profile.logline}`);
			lines.push(`- ${stateLabel()}: ${profile.state}`);
			lines.push(`- ${goalLabel()}: ${profile.goal}`);
			lines.push(`- ${relationshipsLabel()}: ${profile.relationships}`);
			lines.push(`- ${voiceLabel()}: ${profile.voice}`);
			if (profile.traits.length > 0) {
				lines.push(`- ${traitsLabel()}: ${profile.traits.join(', ')}`);
			}
			if (profile.importance !== null) {
				lines.push(`- ${importanceLabel()}: ${profile.importance}`);
			}
			lines.push('');
		}
	}

	lines.push(sectionFormat(characterSummariesHeader()).trimEnd());

	if (data.characterProfileLastScene != null) {
		lines.push(characterSummariesSinceSceneLabel(data.characterProfileLastScene));
	}

	for (const character of data.characters) {
		lines.push(`### ${character.characterName}`);
		if (character.aliases.length > 0) {
			lines.push(`- ${aliasesLabel()}: [${character.aliases.join(', ')}]`);
		}
		for (const entry of character.sceneEntries) {
			lines.push(`- ${sceneWithNumberLabel(entry.sceneNumber)}: ${entry.summary}`);
		}
		lines.push('');
	}

	if (data.turnOfEvents && data.turnOfEvents.trim().length > 0) {
		lines.push(sectionFormat(turnOfEventsHeader()).trimEnd());
		if (data.turnOfEventsSceneNumber != null && data.turnOfEventsSceneTitle) {
			lines.push(`### ${sceneWithNumberLabel(data.turnOfEventsSceneNumber)}: ${data.turnOfEventsSceneTitle}`);
		}
		lines.push(data.turnOfEvents);
	}

	return lines.join('\n').trimEnd();
}

export function serializeCharacterSceneDetails(actSummary: ActSummary, characterNames: readonly string[]): string {
	// The summarizer refers to characters by short/role names; the profile's
	// accumulated aliases are the structural link (canonical-form intersection),
	// while name equality stays the stronger signal.
	const names = new Set(characterNames.map(toCanonicalName));
	const byName = actSummary.characters.find((c) => names.has(toCanonicalName(c.characterName)));
	const character = byName ?? actSummary.characters.find((c) => c.aliases.some((a) => names.has(toCanonicalName(a))));
	if (!character || character.sceneEntries.length === 0) return '';
	const lines = character.sceneEntries.map((e) => `- ${e.sceneNumber}: ${e.summary}`);
	return lines.join('\n');
}

export function parseIncrementalOutput(markdown: string): IncrementalUpdate {
	const content = stripCodeFences(markdown);
	const sections = splitByH2Sections(content);

	const scenesBody = sections.get(sceneSummariesHeader()) ?? null;
	const charactersBody = sections.get(characterSummariesHeader()) ?? null;

	const scenes = scenesBody ? parseScenesBody(scenesBody) : [];
	const characters = charactersBody ? parseCharactersBody(charactersBody) : [];

	return {
		completedScenes: undefined,
		newScene: scenes.length > 0 ? scenes[0] : undefined,
		characterUpdates: characters,
	};
}

export function pruneCharacterScenes(data: ActSummary): ActSummary {
	if (data.characterProfileLastScene == null) return data;

	return {
		...data,
		characters: data.characters.map((character) => ({
			...character,
			sceneEntries: character.sceneEntries.filter((entry) => entry.sceneNumber > data.characterProfileLastScene!),
		})),
	};
}

export function mergeActSummary(existing: ActSummary, incremental: IncrementalUpdate): ActSummary {
	const result: ActSummary = {
		completedScenes: incremental.completedScenes ?? existing.completedScenes,
		scenes: incremental.newScene ? [...existing.scenes, incremental.newScene] : [...existing.scenes],
		characters: [...existing.characters.map((c) => ({ ...c, aliases: [...c.aliases], sceneEntries: [...c.sceneEntries] }))],
		characterProfiles: [...existing.characterProfiles.map((p) => ({ ...p }))],
		characterProfileLastScene: existing.characterProfileLastScene,
		turnOfEvents: existing.turnOfEvents,
		turnOfEventsSceneNumber: existing.turnOfEventsSceneNumber,
		turnOfEventsSceneTitle: existing.turnOfEventsSceneTitle,
	};

	for (const update of incremental.characterUpdates) {
		const existingIdx = result.characters.findIndex((c) => c.characterName === update.characterName);

		if (existingIdx >= 0) {
			const existingChar = result.characters[existingIdx];
			const mergedAliases = [...existingChar.aliases];
			for (const alias of update.aliases) {
				if (!mergedAliases.includes(alias)) {
					mergedAliases.push(alias);
				}
			}
			result.characters[existingIdx] = {
				...existingChar,
				aliases: mergedAliases,
				sceneEntries: dedupeSceneEntries([...existingChar.sceneEntries, ...update.sceneEntries]),
			};
		} else {
			result.characters = [
				...result.characters,
				{ ...update, aliases: [...update.aliases], sceneEntries: dedupeSceneEntries(update.sceneEntries) },
			];
		}
	}

	return result;
}
