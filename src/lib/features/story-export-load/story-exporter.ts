import JSZip from 'jszip';
import { getStory } from '#lib/db/stories.ts';
import { getActsForStory } from '#lib/db/acts.ts';
import {
	getActLineMetasForStory,
	getActLineEventsForLines,
	getActLineEntriesForLines,
	getActLinePremisesForLines,
	type ActLineEvent,
	type ActLineEntry,
} from '#lib/db/act-lines.ts';
import { getPhaseEventStatusRowsForActLines, type PhaseEventStatusRecord } from '#lib/db/phase-event-statuses.ts';
import { getStoryFolderInfo } from '#lib/db/story-folders.ts';
import { getDirectorNotesForActLines, type DirectorNote } from '#lib/db/director-notes.ts';
import { getMessagesByIds, type Message } from '#lib/db/messages.ts';
import { getPhasesForMessages } from '#lib/db/message-phases.ts';
import { getCharacterProfilesForActLines } from '#lib/db/character-profiles.ts';
import { getInventoryRowsForActLines } from '#lib/db/inventory.ts';
import { fs } from '#lib/fs/file-system.ts';
import { collectFilesInDir, isBinaryData } from '#lib/fs/file-tree.ts';
import { downloadExport } from '#lib/db/data-portability.ts';
import type { UIScenePhase } from '#lib/ai/narrative-types.ts';
import type { StoryExportData } from './archive-schema';
import { CURRENT_ARCHIVE_VERSION } from './archive-schema';
import { collectMessageIds } from './story-loader';

export async function buildStoryExportData(storyId: string): Promise<StoryExportData> {
	const story = await getStory(storyId);
	if (!story) throw new Error('Story not found');

	const storyFolder = await getStoryFolderInfo(storyId);

	const acts = await getActsForStory(storyId);
	const actLineMetas = await getActLineMetasForStory(storyId);
	const actLineIds = actLineMetas.map((m) => m.id);

	let actLineEvents: ActLineEvent[] = [];
	let phaseEventStatuses: PhaseEventStatusRecord[] = [];
	let actLineEntries: ActLineEntry[] = [];
	let actLinePremises: ActLineEntry[] = [];
	let directorNotes: DirectorNote[] = [];

	if (actLineIds.length > 0) {
		actLineEvents = await getActLineEventsForLines(actLineIds);
		phaseEventStatuses = await getPhaseEventStatusRowsForActLines(actLineIds);
		actLineEntries = await getActLineEntriesForLines(actLineIds);
		actLinePremises = await getActLinePremisesForLines(actLineIds);
		directorNotes = await getDirectorNotesForActLines(actLineIds);
	}

	const msgIdList = [...collectMessageIds(actLineEntries, actLinePremises, actLineEvents, phaseEventStatuses)];
	let messages: Message[] = [];
	const phasesByMessage = msgIdList.length > 0 ? await getPhasesForMessages(msgIdList) : new Map<string, UIScenePhase[]>();

	if (msgIdList.length > 0) {
		messages = await getMessagesByIds(msgIdList);
	}

	const characterProfiles = actLineIds.length > 0 ? await getCharacterProfilesForActLines(actLineIds) : [];
	const inventory = actLineIds.length > 0 ? await getInventoryRowsForActLines(actLineIds) : [];

	return {
		version: CURRENT_ARCHIVE_VERSION,
		story: {
			id: story.id,
			name: story.name,
			locale: story.locale,
			createdAt: story.createdAt,
			updatedAt: story.updatedAt,
		},
		storyFolder: {
			storyId: storyFolder?.storyId ?? storyId,
			folderName: storyFolder?.folderName ?? '',
			createdAt: storyFolder?.createdAt ?? Date.now(),
		},
		acts: acts.map((a) => ({
			id: a.id,
			storyId: a.storyId,
			name: a.name,
			actNumber: a.actNumber,
			continuesFromActLineId: a.continuesFromActLineId,
			createdAt: a.createdAt,
			updatedAt: a.updatedAt,
		})),
		actLineMeta: actLineMetas.map((m) => ({
			id: m.id,
			actId: m.actId,
			name: m.name,
			isMainLine: m.isMainLine,
			createdAt: m.createdAt,
			plotMode: m.plotMode,
		})),
		actLineEvents: actLineEvents.map((e) => ({
			id: e.id,
			actLineId: e.actLineId,
			messageId: e.messageId,
			messageSequence: e.messageSequence,
			event: e.event,
			value: e.value,
			createdAt: e.createdAt,
		})),
		phaseEventStatuses,
		actLineEntries: actLineEntries.map((e) => ({
			actLineId: e.actLineId,
			messageId: e.messageId,
			sequence: e.sequence,
		})),
		actLinePremises: actLinePremises.map((p) => ({
			actLineId: p.actLineId,
			messageId: p.messageId,
			sequence: p.sequence,
		})),
		directorNotes: directorNotes.map((n) => ({
			id: n.id,
			actLineId: n.actLineId,
			text: n.text,
			isActive: n.isActive,
			effectiveFromScene: n.effectiveFromScene,
			effectiveToScene: n.effectiveToScene,
			createdAt: n.createdAt,
		})),
		messages: messages.map((m) => ({
			id: m.id,
			role: m.role,
			content: m.content,
			reasoning: m.reasoning ?? null,
			metadata: m.metadata ?? null,
			variables: m.variables ? JSON.stringify(m.variables) : null,
			actSummary: m.actSummary ?? null,
			scenePlot: m.scenePlot ?? null,
			importantPhrases: m.importantPhrases ?? null,
			sceneNumber: m.sceneNumber ?? null,
			createdAt: m.createdAt,
		})),
		messagePhases: msgIdList.flatMap((id) =>
			(phasesByMessage.get(id) ?? []).map((phase, index) => ({
				messageId: id,
				phaseName: phase.phaseName,
				reasoning: phase.reasoning ?? null,
				content: phase.content,
				processedContent: phase.processedContent ?? null,
				sequence: index,
			}))
		),
		characterProfiles: characterProfiles.map((p) => ({
			id: p.id,
			actLineId: p.actLineId,
			sceneNumber: p.sceneNumber,
			canonicalName: p.canonicalName,
			preferredName: p.preferredName,
			aliases: p.aliases,
			logline: p.logline,
			state: p.state,
			goal: p.goal,
			relationships: p.relationships,
			voice: p.voice,
			traits: p.traits,
			sceneDetails: p.sceneDetails,
			importance: p.importance,
			removed: p.removed,
			createdAt: p.createdAt,
			updatedAt: p.updatedAt,
		})),
		inventory: inventory.map((r) => ({
			id: r.id,
			storyId: r.story_id,
			actLineId: r.act_line_id,
			messageId: r.message_id,
			sceneNumber: r.scene_number,
			characterCanonicalName: r.character_canonical_name,
			itemName: r.item_name,
			eventType: r.event_type,
			category: r.category,
			equipStatus: r.equip_status,
			description: r.description,
			createdAt: r.created_at,
		})),
	};
}

export async function buildStoryArchive(storyId: string): Promise<{ data: Uint8Array; filename: string }> {
	const exportData = await buildStoryExportData(storyId);
	const storyFolder = await getStoryFolderInfo(storyId);

	const zip = new JSZip();
	zip.file('story-data.json', JSON.stringify(exportData, null, 2));

	const folderName = storyFolder?.folderName ?? '';
	if (folderName) {
		const folderExists = await fs.exists(folderName).catch(() => false);
		if (folderExists) {
			const files = await collectFilesInDir(folderName);
			for (const filePath of files) {
				const relativePath = filePath.slice(folderName.length + 1);
				const zipPath = `${folderName}/${relativePath}`;
				try {
					const data = await fs.readBinaryFile(filePath);
					if (isBinaryData(data)) {
						zip.file(zipPath, data);
					} else {
						const textContent = new TextDecoder().decode(data);
						zip.file(zipPath, textContent);
					}
				} catch (err) {
					console.warn(`Skipping file ${filePath} in export: ${err}`);
				}
			}
		}
	}

	const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
	const filename = `${folderName || `story-${storyId.slice(0, 8)}`}.zip`;
	return { data, filename };
}

export async function exportStory(storyId: string): Promise<boolean> {
	const { data, filename } = await buildStoryArchive(storyId);
	return await downloadExport(data, filename);
}
