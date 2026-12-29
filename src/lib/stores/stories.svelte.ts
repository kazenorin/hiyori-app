import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbAppState from '#lib/db/app-state.ts';
import * as dbDirectorNotes from '#lib/db/director-notes.ts';
import { cloneCharacterProfiles, inheritProfilesFromActLine } from '#lib/db/character-profiles.ts';
import { cloneInventory } from '#lib/db/inventory.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';
import { log } from '#lib/logging/logger.ts';
import { moveWorldBuilderLog } from '#lib/logging/chat-logger.ts';
import { getLogFilePath } from '#lib/features/world-builder/world-builder.svelte.ts';
import { Memory } from '#lib/features/memory/index.ts';
import { getDefaultPlotMode, getMemoryProviderConfig, isMemoryAvailable, settings, updateSettings } from '#lib/stores/settings.svelte.ts';
import { setActiveLocale } from '#lib/fs/prompt-loader.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/index.ts';
import { writeWorldTemplateId } from '#lib/ai/world-generator/template-resolution.ts';
import { deriveStoryName, renameStoryFolder, resolveStoryFolder } from '#lib/fs/story-folders.ts';
import { fs } from '#lib/fs/file-system.ts';
import { writeRequirementsBlock } from '#lib/fs/requirements-files.ts';
import * as dbStoryFolders from '#lib/db/story-folders.ts';
import { cleanupAct, cleanupActLine, cleanupStory } from '#lib/ai/chat/run-manager.ts';
import {
	buildLineDir,
	buildLineSubdirSuffix,
	computeLineSubdir,
	copyActPlotFileBetweenLines,
	getLineDir,
	resolveLineSubdir,
} from '#lib/ai/card-output-path.ts';
import { type ActPlotPhase } from '#lib/ai/act-plot/index.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';
import { actWithNumberLabel, mainLineNameLabel } from '#lib/definitions/common-labels.ts';
import { WORLD_MD } from '#lib/ai/world-generator/constants.ts';

let stories = $state<dbStories.Story[]>([]);
let acts = $state<dbActs.Act[]>([]);
let actLines = $state<dbActLines.ActLineMeta[]>([]);
let activeStoryId = $state<string | null>(null);
let activeStoryName = $state<string | null>(null);
let activeActId = $state<string | null>(null);
let activeActLineId = $state<string | null>(null);
let isLoading = $state(true);
let isSelectingStory = $state(false);
let actPlotGenerationPhase = $state<ActPlotPhase | null>(null);
let activeDirectorNotes = $state<dbDirectorNotes.DirectorNote[]>([]);

export function getStories(): dbStories.Story[] {
	return stories;
}
export function getActs(): dbActs.Act[] {
	return acts;
}
export function getActLines(): dbActLines.ActLineMeta[] {
	return actLines;
}
export function getActiveStoryId(): string | null {
	return activeStoryId;
}
export function getActiveStoryName(): string | null {
	return activeStoryName;
}
export function getActiveActId(): string | null {
	return activeActId;
}
export function getActiveActLineId(): string | null {
	return activeActLineId;
}
export function getIsLoading(): boolean {
	return isLoading;
}
export function getIsSelectingStory(): boolean {
	return isSelectingStory;
}
export function getActPlotGenerationPhase(): ActPlotPhase | null {
	return actPlotGenerationPhase;
}
export function setActPlotGenerationPhase(phase: ActPlotPhase | null): void {
	actPlotGenerationPhase = phase;
}
export function getActiveDirectorNotes(): dbDirectorNotes.DirectorNote[] {
	return activeDirectorNotes;
}
export function getActiveDirectorNotesText(currentScene: number): string {
	const active = activeDirectorNotes.filter((n) => {
		if (!n.isActive) return false;
		if (n.effectiveFromScene !== null && currentScene < n.effectiveFromScene) return false;
		if (n.effectiveToScene !== null && currentScene > n.effectiveToScene) return false;
		return true;
	});
	if (active.length === 0) return '';
	return active.map((n, i) => `${i + 1}. ${n.text}`).join('\n');
}

export function getActiveStory(): dbStories.Story | null {
	return stories.find((s) => s.id === activeStoryId) ?? null;
}

export function getActiveAct(): dbActs.Act | null {
	return acts.find((a) => a.id === activeActId) ?? null;
}

export function getActiveActLine(): dbActLines.ActLineMeta | null {
	return actLines.find((l) => l.id === activeActLineId) ?? null;
}

export async function loadStories(): Promise<void> {
	stories = orderStories(await dbStories.getAllStories(), settings.storySortOrder ?? []);
}

/**
 * Merge DB order (updated_at DESC) with the manual sidebar order: stories
 * listed in `order` follow it; unlisted stories (new/imported) come first.
 */
export function orderStories(loaded: dbStories.Story[], order: string[]): dbStories.Story[] {
	if (order.length === 0) return loaded;
	const listed = loaded.filter((s) => order.includes(s.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
	const unlisted = loaded.filter((s) => !order.includes(s.id));
	return [...unlisted, ...listed];
}

export async function setStoryOrder(order: string[]): Promise<void> {
	await updateSettings({ storySortOrder: order });
	stories = orderStories(stories, order);
}

export async function loadActs(storyId: string): Promise<void> {
	acts = await dbActs.getActsForStory(storyId);
}

export async function loadActLines(actId: string): Promise<void> {
	actLines = await dbActLines.getActLinesForAct(actId);
}

/**
 * Load story-specific content (system prompt, world content).
 * Shared between selectStory and restoreState to ensure consistent behavior.
 */
async function loadStoryContent(storyId: string, storyName: string): Promise<void> {
	await ensureWorldFile(storyId, storyName);
}

function resetStoryContent(): void {
	activeDirectorNotes = [];
}

export async function selectStory(storyId: string | null, options: { ensureWorldFile?: boolean } = {}): Promise<void> {
	isSelectingStory = true;
	activeStoryId = storyId;
	activeActId = null;
	activeActLineId = null;
	acts = [];
	actLines = [];

	try {
		await dbAppState.setActiveStory(storyId);

		if (storyId) {
			await loadActs(storyId);
			const story = stories.find((s) => s.id === storyId);
			if (story) {
				if (options.ensureWorldFile !== false) {
					await loadStoryContent(storyId, story.name);
				}
				activeStoryName = story.name;
				setActiveLocale(story.locale || 'en');
				await loadLocaleStrings(story.locale || 'en', story.id, story.name);
			}
		} else {
			resetStoryContent();
			setActiveLocale(settings.locale || 'en');
			await loadLocaleStrings(settings.locale || 'en');
		}
	} finally {
		isSelectingStory = false;
	}
}

export async function selectAct(actId: string | null): Promise<void> {
	activeActId = actId;
	activeActLineId = null;
	actLines = [];
	await dbAppState.setActiveAct(actId);

	if (actId) {
		await loadActLines(actId);
	}
}

export async function selectActLine(actLineId: string | null): Promise<void> {
	activeActLineId = actLineId;
	await dbAppState.setActiveActLine(actLineId);

	if (actLineId) {
		activeDirectorNotes = await dbDirectorNotes.getDirectorNotes(actLineId);
	} else {
		activeDirectorNotes = [];
	}
}

export async function createStory(name: string, locale: string): Promise<dbStories.Story> {
	const story = await dbStories.createStory(crypto.randomUUID(), name, locale);
	stories = [story, ...stories];
	return story;
}

async function insertAct(
	storyId: string,
	name: string,
	actNumber: number,
	continuesFromActLineId: string | null = null
): Promise<dbActs.Act> {
	const act = await dbActs.createAct(crypto.randomUUID(), storyId, name, actNumber, continuesFromActLineId);
	acts = [...acts, act].sort((a, b) => a.actNumber - b.actNumber);
	return act;
}

export async function createActLine(
	actId: string,
	name: string,
	plotMode: PlotMode = getDefaultPlotMode(),
	isMainLine?: boolean
): Promise<dbActLines.ActLineMeta> {
	const existingLines = await dbActLines.getActLinesForAct(actId);
	const resolvedIsMainLine = isMainLine ?? existingLines.length === 0;
	const line = await dbActLines.createActLine(crypto.randomUUID(), actId, name, resolvedIsMainLine, plotMode);
	actLines = [...actLines, line];
	return line;
}

/**
 * Resolve the identity of a continuation's first line. The main-line folder
 * ('act-N/main-line') is shared across all acts of the same number, so only
 * the first continuation at a given act number may be the main line; later
 * ones get a disambiguated name like 'Main Line (2)'.
 */
async function resolveContinuationLineIdentity(storyId: string, actNumber: number): Promise<{ isMainLine: boolean; lineName: string }> {
	const [storyActs, storyLines] = await Promise.all([dbActs.getActsForStory(storyId), dbActLines.getActLinesForStory(storyId)]);
	const sameNumberActIds = new Set(storyActs.filter((a) => a.actNumber === actNumber).map((a) => a.id));
	const siblingLines = storyLines.filter((l) => sameNumberActIds.has(l.actId));
	const isMainLine = !siblingLines.some((l) => l.isMainLine);
	const mainLineName = mainLineNameLabel();
	const mainsCount = siblingLines.filter((l) => l.name.startsWith(mainLineName)).length;
	return { isMainLine, lineName: mainsCount > 0 ? `${mainLineName} (${mainsCount + 1})` : mainLineName };
}

async function buildActLineDirectory(
	storyId: string,
	storyName: string,
	actNumber: number,
	actLineId: string,
	lineName: string,
	isMainLine: boolean
) {
	try {
		const storyFolder = await resolveStoryFolder(storyId, storyName);
		const lineDir = buildLineDir(storyFolder, actNumber, isMainLine, actLineId, buildLineSubdirSuffix(lineName));
		await fs.mkdir(lineDir);
	} catch (err) {
		await log.error('act-line-continuation', 'Failed to pre-create forked line folder', err);
	}
}

export async function createActLineContinuation(
	fromAct: dbActs.Act,
	fromActLine: dbActLines.ActLineMeta,
	story: dbStories.Story
): Promise<{ act: dbActs.Act; actLine: dbActLines.ActLineMeta }> {
	const toActNumber = fromAct.actNumber + 1;

	// Acts are forward-looking and bound to exactly one source act line via
	// `continuesFromActLineId`, so every continuation starts a fresh act —
	// an existing act must never be reused by a diverging continuation.
	const newAct = await insertAct(story.id, actWithNumberLabel(toActNumber), toActNumber, fromActLine.id);
	const { isMainLine, lineName } = await resolveContinuationLineIdentity(story.id, toActNumber);
	const actLine = await createActLine(newAct.id, lineName, fromActLine.plotMode, isMainLine);
	await inheritProfilesFromActLine(fromActLine.id, actLine.id);
	if (!isMainLine) {
		await buildActLineDirectory(story.id, story.name, toActNumber, actLine.id, lineName, isMainLine);
	}

	return { act: newAct, actLine };
}

export async function renameStory(id: string, newName: string): Promise<void> {
	await dbStories.updateStory(id, newName);
	stories = stories.map((s) => (s.id === id ? { ...s, name: newName, updatedAt: Date.now() } : s));
	try {
		await renameStoryFolder(id, newName);
	} catch (err) {
		await log.error('story', 'Failed to rename folder', err);
	}
}

export async function renameAct(id: string, newName: string): Promise<void> {
	await dbActs.updateAct(id, newName);
	acts = acts.map((a) => (a.id === id ? { ...a, name: newName, updatedAt: Date.now() } : a));
}

export async function renameActLine(id: string, newName: string): Promise<void> {
	await dbActLines.updateActLine(id, newName);
	actLines = actLines.map((l) => (l.id === id ? { ...l, name: newName } : l));

	// Rename folder on disk to match new name
	const storyId = activeStoryId;
	const storyName = stories.find((s) => s.id === storyId)?.name;
	const act = acts.find((a) => a.id === activeActId);
	if (storyId && storyName && act) {
		try {
			const storyFolder = await resolveStoryFolder(storyId, storyName);
			const actDir = `${storyFolder}/act-${act.actNumber}`;
			const oldSubdir = await resolveLineSubdir(actDir, id);
			if (oldSubdir) {
				const newSubdir = computeLineSubdir(false, id, buildLineSubdirSuffix(newName));
				if (oldSubdir !== newSubdir) {
					await fs.rename(`${actDir}/${oldSubdir}`, `${actDir}/${newSubdir}`);
				}
			}
		} catch (err) {
			await log.error('act-line', 'Failed to rename act line folder', err);
		}
	}
}

export async function deleteStory(id: string, removeFolder: boolean = false): Promise<void> {
	await cleanupStory(id);
	await dbStories.deleteStory(id);
	stories = stories.filter((s) => s.id !== id);
	const prunedGroups = { ...(settings.groupByActLine ?? {}) };
	delete prunedGroups[id];
	await updateSettings({ storySortOrder: (settings.storySortOrder ?? []).filter((sid) => sid !== id), groupByActLine: prunedGroups });
	if (removeFolder) {
		const folderName = await dbStoryFolders.getStoryFolder(id);
		if (folderName) {
			try {
				await fs.remove(folderName);
			} catch {
				// Folder may already be gone
			}
			await dbStoryFolders.deleteStoryFolder(id);
		}
	}
	if (activeStoryId === id) {
		activeStoryId = null;
		activeStoryName = null;
		activeActId = null;
		activeActLineId = null;
		acts = [];
		actLines = [];
		resetStoryContent();
		await dbAppState.setActiveStory(null);
	}
}

export async function deleteAct(id: string, removeFolder: boolean): Promise<void> {
	const act = acts.find((a) => a.id === id);
	const storyId = activeStoryId;
	const storyName = activeStoryName;

	await cleanupAct(id);
	await dbActs.deleteAct(id);
	acts = acts.filter((a) => a.id !== id);
	if (activeActId === id) {
		activeActId = null;
		activeActLineId = null;
		actLines = [];
		await dbAppState.setActiveAct(null);
	}

	if (removeFolder && act && storyId && storyName) {
		try {
			const storyFolder = await resolveStoryFolder(storyId, storyName);
			const actDir = `${storyFolder}/act-${act.actNumber}`;
			await fs.remove(actDir);
		} catch (err) {
			await log.error('delete-act', 'Failed to remove act folder', err);
		}
	}
}

export async function deleteActLine(id: string, removeFolder: boolean = false): Promise<void> {
	// Read metadata before DB deletion (needed for folder path construction)
	const line = actLines.find((l) => l.id === id);
	const act = line ? acts.find((a) => a.id === line.actId) : null;
	const storyId = activeStoryId;
	const storyName = activeStoryName;

	await cleanupActLine(id);
	await dbActLines.deleteActLine(id);

	// Remove folder if requested
	if (removeFolder && line && act && storyId && storyName) {
		try {
			const storyFolder = await resolveStoryFolder(storyId, storyName);
			const lineDir = await getLineDir(storyFolder, act.actNumber, line.isMainLine, line.id);
			await fs.remove(lineDir);
		} catch (err) {
			await log.error('delete-act-line', 'Failed to remove line folder', err);
		}
	}

	actLines = actLines.filter((l) => l.id !== id);
	if (activeActLineId === id) {
		activeActLineId = null;
		await dbAppState.setActiveActLine(null);
	}
}

export async function addDirectorNote(text: string, effectiveFromScene?: number | null, effectiveToScene?: number | null): Promise<void> {
	if (!activeActLineId) return;
	const id = crypto.randomUUID();
	const note: dbDirectorNotes.DirectorNote = {
		id,
		actLineId: activeActLineId,
		text,
		isActive: true,
		effectiveFromScene: effectiveFromScene ?? null,
		effectiveToScene: effectiveToScene ?? null,
		createdAt: Date.now(),
	};
	try {
		await dbDirectorNotes.createDirectorNote(id, activeActLineId, text, effectiveFromScene, effectiveToScene);
		activeDirectorNotes = [...activeDirectorNotes, note];
	} catch {
		activeDirectorNotes = activeDirectorNotes.filter((n) => n.id !== id);
		throw new Error('Failed to add director note.');
	}
}

export async function updateDirectorNote(
	id: string,
	fields: { text?: string; isActive?: boolean; effectiveFromScene?: number | null; effectiveToScene?: number | null }
): Promise<void> {
	const prev = activeDirectorNotes;
	const sanitized = { ...fields, ...(fields.isActive !== undefined ? { isActive: fields.isActive } : {}) };
	activeDirectorNotes = activeDirectorNotes.map((n) => (n.id === id ? { ...n, ...sanitized } : n));
	try {
		await dbDirectorNotes.updateDirectorNote(id, fields);
	} catch {
		activeDirectorNotes = prev;
		throw new Error('Failed to update director note.');
	}
}

export async function deleteDirectorNote(id: string): Promise<void> {
	const prev = activeDirectorNotes;
	activeDirectorNotes = activeDirectorNotes.filter((n) => n.id !== id);
	try {
		await dbDirectorNotes.deleteDirectorNote(id);
	} catch {
		activeDirectorNotes = prev;
		throw new Error('Failed to delete director note.');
	}
}

export async function forkActLine(fromLineId: string, fromSequence: number, actId: string, name: string): Promise<dbActLines.ActLineMeta> {
	const newLineId = crypto.randomUUID();
	const { lineMeta, remappedMessageIds } = await dbActLines.branchFromLine(newLineId, fromLineId, fromSequence, actId, name);
	actLines = [...actLines, lineMeta];

	// Copy act-plot file from source to forked line before selectActLine triggers ensureActPlot
	await copyActPlotForFork(fromLineId, lineMeta.id);
	await dbDirectorNotes.cloneDirectorNotes(fromLineId, lineMeta.id);
	const forkSceneNumber = await dbActLines.getSceneNumberAtSequence(fromLineId, fromSequence);
	if (forkSceneNumber !== null) {
		await cloneCharacterProfiles(fromLineId, lineMeta.id, forkSceneNumber);
	}
	await cloneInventory(fromLineId, lineMeta.id, forkSceneNumber, remappedMessageIds);

	await selectActLine(lineMeta.id);

	await copyMemoriesForFork(fromLineId, lineMeta.id, fromSequence, remappedMessageIds);

	return lineMeta;
}

/**
 * Copy the act-plot.md file from the source act line to the forked line.
 * This prevents ensureActPlot from regenerating the act-plot via LLM.
 */
async function copyActPlotForFork(fromLineId: string, toLineId: string): Promise<void> {
	const storyId = activeStoryId;
	const storyName = activeStoryName;
	if (!storyId || !storyName) return;

	const act = acts.find((a) => a.id === activeActId);
	if (!act) return;

	const fromLine = actLines.find((l) => l.id === fromLineId);
	const toLine = actLines.find((l) => l.id === toLineId);
	if (!fromLine || !toLine) return;

	try {
		const storyFolder = await resolveStoryFolder(storyId, storyName);
		await copyActPlotFileBetweenLines({
			storyFolder,
			actNumber: act.actNumber,
			sourceLineId: fromLineId,
			sourceIsMainLine: fromLine.isMainLine,
			targetLineId: toLineId,
			targetName: toLine.name,
		});
	} catch (err) {
		await log.error('fork', 'Failed to copy act-plot for fork', err);
	}
}

/**
 * Fork an act line for the interview path: copies messages and premises,
 * but does NOT copy the act-plot file or select the line.
 * Call selectActLine after this to set the active line.
 */
export async function forkActLineForInterview(
	fromLineId: string,
	fromSequence: number,
	actId: string,
	name: string,
	plotModeOverride?: PlotMode
): Promise<dbActLines.ActLineMeta> {
	const newLineId = crypto.randomUUID();
	const { lineMeta, remappedMessageIds } = await dbActLines.branchFromLine(
		newLineId,
		fromLineId,
		fromSequence,
		actId,
		name,
		plotModeOverride
	);
	actLines = [...actLines, lineMeta];

	// Create the line directory with proper naming at fork time
	const storyId = activeStoryId;
	const storyName = activeStoryName;
	if (storyId && storyName) {
		const act = acts.find((a) => a.id === activeActId);
		const storyFolder = await resolveStoryFolder(storyId, storyName);
		if (act && storyFolder) {
			const lineDir = buildLineDir(storyFolder, act.actNumber, false, lineMeta.id, buildLineSubdirSuffix(name));
			await fs.mkdir(lineDir);
		}
	}

	// Do NOT copy act-plot — it will be generated after the interview
	// Do NOT call selectActLine — it would trigger ensureActPlot

	await copyMemoriesForFork(fromLineId, lineMeta.id, fromSequence, remappedMessageIds);
	await dbDirectorNotes.cloneDirectorNotes(fromLineId, lineMeta.id);
	const forkSceneNumber = await dbActLines.getSceneNumberAtSequence(fromLineId, fromSequence);
	if (forkSceneNumber !== null) {
		await cloneCharacterProfiles(fromLineId, lineMeta.id, forkSceneNumber);
	}
	await cloneInventory(fromLineId, lineMeta.id, forkSceneNumber, remappedMessageIds);

	return lineMeta;
}

async function copyMemoriesForFork(
	fromLineId: string,
	toLineId: string,
	fromSequence: number,
	remappedMessageIds: Map<string, string>
): Promise<void> {
	const storyId = activeStoryId;
	if (!storyId || !isMemoryAvailable()) return;

	const config = getMemoryProviderConfig();
	if (!config) return;

	try {
		const messageIds = await dbActLines.getMessageIdsUpToSequence(fromLineId, fromSequence);
		if (messageIds.length === 0) return;

		// Remap message IDs: cloned messages on the forked line have new IDs
		const remappedIds = messageIds.map((id) => remappedMessageIds.get(id) ?? id);

		const memory = new Memory(config);
		const result = await memory.copyMemoriesForFork(storyId, fromLineId, toLineId, remappedIds);
		log.info(
			'fork',
			`Copied ${result.memoriesCopied} memories, ${result.locationsCopied} locations, ${result.aliasesCopied} aliases, ${result.inventoryCopied} inventory items to line ${toLineId}`
		);
	} catch (err) {
		log.error('fork', 'Failed to copy memories for fork', err);
	}
}

export async function restoreState(): Promise<void> {
	const state = await dbAppState.getAppState();
	if (state.activeStoryId) {
		activeStoryId = state.activeStoryId;

		// Must load stories list before looking up the active story
		await loadStories();
		await loadActs(state.activeStoryId);

		const story = stories.find((s) => s.id === state.activeStoryId);
		if (story) {
			try {
				await loadStoryContent(story.id, story.name);
			} catch (err) {
				// A story can legitimately have no world document or messages; restoration must not block startup.
				const detail = err instanceof Error ? err.message : String(err);
				await log.warn('restore-state', `World content unavailable for restored story: ${detail}`);
			}
			activeStoryName = story.name;
			setActiveLocale(story.locale || 'en');
			await loadLocaleStrings(story.locale || 'en', story.id, story.name);
		}
	}
	if (state.activeActId) {
		activeActId = state.activeActId;
		await loadActLines(state.activeActId);
		const restoredLineId =
			state.activeActLineId && actLines.some((line) => line.id === state.activeActLineId) ? state.activeActLineId : null;
		activeActLineId = restoredLineId;
		if (state.activeActLineId && restoredLineId === null) {
			await dbAppState.setActiveActLine(null);
		}
	}
	isLoading = false;
}

export async function createStoryFromWorldBuilder(
	name: string,
	worldContent: string,
	locale: string,
	templateId: string | null = null,
	requirementsBlock: string = ''
): Promise<void> {
	const story = await createStory(name, locale);
	const act = await insertAct(story.id, actWithNumberLabel(1), 1);
	const actLine = await createActLine(act.id, mainLineNameLabel());

	// Write world.md to story folder before selectStory triggers ensureWorldFile
	const effectiveName = deriveStoryName(story.name, story.id);
	const folderName = await resolveStoryFolder(story.id, effectiveName);
	const worldPath = `${folderName}/${WORLD_MD}`;
	await fs.writeTextFile(worldPath, worldContent);
	await writeWorldTemplateId(folderName, templateId);

	if (requirementsBlock) {
		await writeRequirementsBlock(folderName, requirementsBlock);
	}

	// Move world builder log from AppData/logs/ to story folder
	const logFile = getLogFilePath();
	if (logFile) {
		await moveWorldBuilderLog(logFile, folderName);
	}

	await selectStory(story.id);
	await selectAct(act.id);
	await selectActLine(actLine.id);
}
