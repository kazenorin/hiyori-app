// Main import orchestrator coordinating all import steps

import { createStory, deleteStory } from '#lib/db/stories.ts';
import { createAct, deleteAct } from '#lib/db/acts.ts';
import { addMessageToLine, createActLine, deleteActLine, deleteLineEntries, getActLine, getLastSceneNumber } from '#lib/db/act-lines.ts';
import { getDefaultPlotMode, settings } from '#lib/stores/settings.svelte.ts';
import { createMessage, deleteMessage } from '#lib/db/messages.ts';
import { resolveStoryFolder } from '#lib/fs/story-folders.ts';
import { deleteStoryFolder } from '#lib/db/story-folders.ts';
import { fs } from '#lib/fs/file-system.ts';
import { loadStories } from '#lib/stores/stories.svelte.ts';
import type {
	CreatedResources,
	ImportFormData,
	ImportPreviewAct,
	ImportPreviewData,
	ImportPreviewMessage,
	ImportProgressUpdate,
	ImportResult,
	ParsedMessage,
} from './types';
import { emptyVariables } from '#lib/ai/narrative-types.ts';
import { DEFAULT_RETRY_CONFIG, type RetryConfig } from '#lib/ai/chat-stream.ts';
import { parseTranscriptFile } from './transcript-parsers';
import { runNarrativeFilling } from './narrative-filler';
import { seedCharacterProfiles } from './profile-seeder';
import { assignSceneNumbers } from './scene-numbering';
import { generateWorldFromCards } from '#lib/ai/world-generator/index.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';
import {
	characterCardCoreIdentityLabel,
	importWorldComplete,
	importWorldCompletedSuccessfully,
	importWorldCompleteWithInterview,
	importWorldFailed,
	importWorldFillingNarrativeVariable,
	importWorldFillingNarrativeVariables,
	importWorldProcessingAct,
	importWorldSeedingProfileFailed,
	importWorldSeedingProfilesSkipped,
	importWorldUnnamedCharacter,
} from '#lib/definitions/feature-prompts.ts';
import { mainLineNameLabel, actWithNumberLabel, nameLabel } from '#lib/definitions/common-labels.ts';
import { resolveImportCharactersDir, saveCharacterCards, saveActCard } from './card-storage';
import { type OutputDescriptor, parseContent } from '#lib/utils/chat-stream-parser/index.ts';
import { setActiveLocale } from '#lib/fs/prompt-loader.ts';
import { WORLD_MD } from '#lib/ai/world-generator/constants.ts';
import { log as logger } from '#lib/logging/logger.ts';

// === Progress Callback Type ===

export type ProgressCallback = (update: ImportProgressUpdate) => void;

// === Phase 1: Prepare Import ===

export async function prepareImport(formData: ImportFormData, onProgress: ProgressCallback): Promise<ImportPreviewData | null> {
	const locale = settings.locale;
	setActiveLocale(locale);
	await loadLocaleStrings(locale);

	const logs: string[] = [];
	// A world-only import still needs an empty act line to enter the act plot interview.
	const normalizedFormData: ImportFormData = {
		...formData,
		acts:
			formData.acts.length === 0 && formData.worldFile
				? [{ id: crypto.randomUUID(), name: '', actFile: null, transcript: null }]
				: formData.acts,
	};

	function log(message: string): void {
		logs.push(message);
		onProgress({
			phase: 'creating-story',
			message,
			consoleOutput: logs.join('\n'),
		});
	}

	const createdResources: CreatedResources = {
		storyId: null,
		storyFolder: null,
		actIds: [],
		actLineIds: [],
		messageIds: [],
	};

	let worldContent: string | null = null;
	let storyFolder: string;
	let storyId: string;
	let storyName: string;

	try {
		log('Creating story...');
		storyId = crypto.randomUUID();
		storyName = formData.storyName.trim() || `Story-${storyId.slice(-8)}`;

		await createStory(storyId, storyName, locale);
		createdResources.storyId = storyId;
		log(`Story created: "${storyName}" (${storyId.slice(-8)})`);

		await loadStories();

		storyFolder = await resolveStoryFolder(storyId, storyName);
		createdResources.storyFolder = storyFolder;

		if (formData.worldFile) {
			worldContent = await formData.worldFile.text();
			const worldPath = `${storyFolder}/${WORLD_MD}`;
			await fs.writeTextFileEnsuringDir(worldPath, worldContent);
			log(`World file saved: ${formData.worldFile.name}`);
		}

		const characterCards = await loadCharacterCards(formData.characters, log);

		const retryConfig: RetryConfig = {
			retryCount: formData.retryCount,
			backoffIntervalSeconds: formData.backoffIntervalSeconds,
		};

		const previewActs = await createActStructure(normalizedFormData, storyId, createdResources, onProgress, log);

		const charactersDir = await resolveImportCharactersDir(storyFolder, previewActs[0] ?? null);
		await saveCharacterCards(charactersDir, characterCards, log);

		const actCards = await readAndSaveActCards(storyFolder, normalizedFormData, log);

		const interviewActCard = actCards.length > 0 ? actCards[actCards.length - 1] : null;
		if (!worldContent) {
			worldContent = await regenerateWorldFromCards(storyFolder, interviewActCard, characterCards, log);
		}

		await enrichActTranscripts(previewActs, normalizedFormData, retryConfig, storyId, storyName, onProgress, log);

		return {
			storyId,
			storyFolder,
			storyName,
			worldContent,
			acts: previewActs,
			characterCards,
			actCards,
			interviewActCard,
			createdResources,
		};
	} catch (error) {
		const errorMsg = error instanceof Error ? error.message : String(error);
		logs.push(`\n✗ Import preparation failed: ${errorMsg}`);
		logs.push('Cleaning up partially created data...');
		await cleanupImport(createdResources, logs);

		onProgress({
			phase: 'error',
			message: importWorldFailed(),
			errorMessage: errorMsg,
			consoleOutput: logs.join('\n'),
		});

		return null;
	}
}

// === Phase 2: Confirm Import ===

export async function confirmImport(preview: ImportPreviewData, onProgress: ProgressCallback): Promise<ImportResult> {
	const logs: string[] = [];

	function log(message: string): void {
		logs.push(message);
		onProgress({
			phase: 'saving-messages',
			message,
			consoleOutput: logs.join('\n'),
		});
	}

	try {
		for (const act of preview.acts) {
			const selectedMessages: ParsedMessage[] = act.messages
				.filter((m) => !m.removed && m.role !== 'system')
				.map(({ id: _id, removed: _removed, ...rest }) => rest);

			const messageIds = await createMessagesFromParsed(selectedMessages, act.actLineId, log, (msg) => {
				onProgress({
					phase: 'saving-messages',
					message: msg,
					consoleOutput: '',
				});
			});
			preview.createdResources.messageIds.push(...messageIds);
		}

		await loadStories();

		const lastAct = preview.acts.length > 0 ? preview.acts[preview.acts.length - 1] : null;
		if (lastAct && preview.characterCards.length > 0) {
			// Seeding is enrichment: the story is already committed, so a failure here
			// must never reach the outer catch and trigger cleanupImport.
			try {
				const actLine = await getActLine(lastAct.actLineId);
				if (actLine) {
					await seedCharacterProfiles({
						storyId: preview.storyId,
						storyName: preview.storyName,
						actLine,
						actNumber: lastAct.actNumber,
						currentScene: (await getLastSceneNumber(lastAct.actLineId)) ?? 0,
						characterCards: preview.characterCards,
						retryConfig: DEFAULT_RETRY_CONFIG,
						onProgress: (message) => log(message),
					});
				}
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				await logger.warn('import-world', `Character profile seeding skipped: ${detail}`);
				log(importWorldSeedingProfilesSkipped());
			}
		}

		const needsInterview =
			preview.acts.length > 0 &&
			preview.acts[preview.acts.length - 1].messages.filter((m) => !m.removed && m.role !== 'system').length === 0;

		onProgress({
			phase: 'complete',
			message: needsInterview && preview.worldContent ? importWorldCompleteWithInterview() : importWorldComplete(),
			consoleOutput: logs.join('\n') + '\n\n✓ ' + importWorldCompletedSuccessfully(),
		});

		const firstActId = preview.acts.length > 0 ? preview.acts[0].actId : undefined;
		const lastActId = preview.acts.length > 0 ? preview.acts[preview.acts.length - 1].actId : undefined;
		const lastActLineId = preview.acts.length > 0 ? preview.acts[preview.acts.length - 1].actLineId : undefined;

		return {
			success: true,
			storyId: preview.storyId,
			actId: firstActId,
			lastActId,
			actLineId: lastActLineId,
			warnings: [],
			importComplete: true,
			needsInterview,
			worldContent: preview.worldContent ?? undefined,
			interviewContext: needsInterview
				? {
						actCard: preview.interviewActCard,
						characterCards: preview.characterCards,
					}
				: undefined,
		};
	} catch (error) {
		const errorMsg = error instanceof Error ? error.message : String(error);
		logs.push(`\n✗ Import failed: ${errorMsg}`);
		logs.push('Cleaning up...');
		await cleanupImport(preview.createdResources, logs);

		onProgress({
			phase: 'error',
			message: importWorldFailed(),
			errorMessage: errorMsg,
			consoleOutput: logs.join('\n'),
		});

		return {
			success: false,
			error: errorMsg,
			warnings: [],
			importComplete: false,
		};
	}
}

// === Cancel Import ===

export async function cancelImport(preview: ImportPreviewData): Promise<void> {
	await cleanupImport(preview.createdResources, []);
}

// === Act Preparation ===

async function createActStructure(
	formData: ImportFormData,
	storyId: string,
	createdResources: CreatedResources,
	onProgress: ProgressCallback,
	log: (msg: string) => void
): Promise<ImportPreviewAct[]> {
	let previousActLineId: string | null = null;
	const previewActs: ImportPreviewAct[] = [];

	for (let actIndex = 0; actIndex < formData.acts.length; actIndex++) {
		const actInput = formData.acts[actIndex];
		const actNumber = actIndex + 1;

		const { actId, actLineId } = await createActAndLine(actInput, actNumber, storyId, previousActLineId, log, onProgress, createdResources);

		previewActs.push({
			actId,
			actLineId,
			actName: actInput.name.trim() || actWithNumberLabel(actNumber),
			actNumber,
			messages: [],
		});

		previousActLineId = actLineId;
	}

	return previewActs;
}

async function enrichActTranscripts(
	previewActs: ImportPreviewAct[],
	formData: ImportFormData,
	retryConfig: RetryConfig,
	storyId: string,
	storyName: string,
	onProgress: ProgressCallback,
	log: (msg: string) => void
): Promise<void> {
	for (const [index, act] of previewActs.entries()) {
		const actInput = formData.acts[index];
		if (!actInput.transcript) continue;
		const parsed = await enrichTranscriptAct(actInput, retryConfig, storyId, storyName, log, onProgress);
		act.messages = toPreviewMessages(parsed);
	}
}

async function createActAndLine(
	actInput: { id: string; name: string; actFile: File | null; transcript: File | null },
	actNumber: number,
	storyId: string,
	previousActLineId: string | null,
	log: (msg: string) => void,
	onProgress: ProgressCallback,
	createdResources: CreatedResources
): Promise<{ actId: string; actLineId: string }> {
	const isPlaceholderName = !actInput.name.trim();

	onProgress({
		phase: 'processing-act',
		message: importWorldProcessingAct(actNumber),
		consoleOutput: '',
	});

	const actId = crypto.randomUUID();
	const placeholderName = isPlaceholderName ? actWithNumberLabel(actNumber) : actInput.name.trim();
	await createAct(actId, storyId, placeholderName, actNumber, previousActLineId);
	createdResources.actIds.push(actId);
	log(`Act ${actNumber} created: "${placeholderName}"`);

	const actLineId = crypto.randomUUID();
	await createActLine(actLineId, actId, mainLineNameLabel(), true, getDefaultPlotMode());
	createdResources.actLineIds.push(actLineId);

	return { actId, actLineId };
}

async function enrichTranscriptAct(
	actInput: { id: string; name: string; actFile: File | null; transcript: File | null },
	retryConfig: RetryConfig,
	storyId: string,
	storyName: string,
	log: (msg: string) => void,
	onProgress: ProgressCallback
): Promise<ParsedMessage[]> {
	const transcriptName = actInput.transcript!.name;
	log(`Parsing transcript: ${transcriptName}`);

	const parsedTranscript = await parseTranscriptFile(actInput.transcript!);
	const parsedMessages = [...parsedTranscript.messages];

	log(`Parsed ${parsedMessages.length} messages (${parsedTranscript.format} format)`);

	const missingNarrative = parsedMessages.filter((m) => m.role === 'assistant' && !m.variables?.sceneTitle).length;

	if (missingNarrative > 0) {
		onProgress({
			phase: 'processing-act',
			message: importWorldFillingNarrativeVariables(missingNarrative),
			consoleOutput: '',
		});
		log(`Filling narrative variables for ${missingNarrative} messages...`);

		const narrativeResults = await runNarrativeFilling(
			parsedMessages,
			retryConfig,
			storyId,
			storyName,
			log,
			(msgIndex, state) => {
				onProgress({
					phase: 'processing-act',
					message: importWorldFillingNarrativeVariable(msgIndex),
					consoleOutput: state.content ?? state.reasoning ?? '',
				});
			},
			(msgIndex, err, attempt) => {
				const errorContent = `[filling-narrative-variables] attempt ${attempt + 1} failed: ${err.message}. Retrying...`;
				onProgress({
					phase: 'processing-act',
					message: importWorldFillingNarrativeVariable(msgIndex),
					consoleOutput: '[ERROR]' + errorContent,
				});
			}
		);

		for (const result of narrativeResults) {
			if (result.variables) {
				const existing = parsedMessages[result.messageIndex].variables ?? emptyVariables();
				parsedMessages[result.messageIndex] = {
					...parsedMessages[result.messageIndex],
					variables: { ...existing, ...result.variables },
				};
			}
		}

		const filled = narrativeResults.filter((r) => r.variables).length;
		log(`Narrative filling: ${filled}/${missingNarrative} messages processed`);
	}

	return parsedMessages;
}

function toPreviewMessages(messages: ParsedMessage[]): ImportPreviewMessage[] {
	return messages.map((m) => ({
		id: crypto.randomUUID(),
		role: m.role,
		content: m.content,
		reasoning: m.reasoning,
		metadata: m.metadata,
		variables: m.variables,
		removed: false,
	}));
}

// === Helper Functions ===

async function regenerateWorldFromCards(
	storyFolder: string,
	interviewActCard: { actNumber: number; content: string } | null,
	characterCards: { name: string; content: string }[],
	log: (message: string) => void
) {
	let result: string | null = null;
	const lastActCardContent = interviewActCard?.content ?? null;
	if (lastActCardContent || characterCards.length > 0) {
		log('Generating world file from provided cards...');
		result = await generateWorldFromCards(lastActCardContent, characterCards, storyFolder);
		log(`World file generated (${result.length} chars)`);
	}
	return result;
}

async function readAndSaveActCards(
	storyFolder: string,
	formData: ImportFormData,
	log: (message: string) => void
): Promise<{ actNumber: number; content: string }[]> {
	const actCards: { actNumber: number; content: string }[] = [];

	for (const [index, act] of formData.acts.entries()) {
		if (!act.actFile) continue;
		const content = await act.actFile.text();
		if (!content.trim()) continue;

		const actNumber = index + 1;
		const actCard = { actNumber: actNumber, content };
		actCards.push(actCard);
		await saveActCard(storyFolder, actNumber, content);
		log(`Act card saved: ${act.actFile.name}`);
	}

	return actCards;
}

async function loadCharacterCards(
	characters: { id: string; name: string; cardFile: File | null }[],
	log: (msg: string) => void
): Promise<{ name: string; content: string }[]> {
	const characterCards: { name: string; content: string }[] = [];
	for (const char of characters) {
		if (char.cardFile) {
			const content = await char.cardFile.text();
			const name = char.name.trim() || extractCharacterName(content) || importWorldUnnamedCharacter();
			characterCards.push({ name, content });
			log(`Character loaded: ${name}`);
		}
	}
	return characterCards;
}

async function createMessagesFromParsed(
	parsedMessages: ParsedMessage[],
	actLineId: string,
	log: (msg: string) => void,
	onProgress?: (message: string) => void
): Promise<string[]> {
	const sceneNumbers = assignSceneNumbers(parsedMessages);
	let sequence = 1;
	const messageIds: string[] = [];
	const total = parsedMessages.length;
	const reportInterval = Math.max(1, Math.floor(total / 5));

	for (let i = 0; i < parsedMessages.length; i++) {
		const msg = parsedMessages[i];

		if (msg.role === 'system') {
			continue;
		}

		const messageId = crypto.randomUUID();

		try {
			await createMessage({
				id: messageId,
				role: msg.role,
				content: msg.content,
				reasoning: msg.reasoning,
				metadata: msg.metadata,
				variables: msg.variables ?? undefined,
				sceneNumber: sceneNumbers.get(i),
			});

			await addMessageToLine(actLineId, messageId, sequence++);
			messageIds.push(messageId);
		} catch (e) {
			const errorMsg = e instanceof Error ? e.message : String(e);
			log(`Failed to save message ${sequence}: ${errorMsg}`);
			throw e;
		}

		if (onProgress && sequence % reportInterval === 0) {
			onProgress(`Saving messages: ${sequence}/${total}`);
		}
	}

	log(`Saved ${sequence - 1} messages to act line`);
	return messageIds;
}

function extractCharacterName(content: string): string | null {
	const coreIdentityHeader = characterCardCoreIdentityLabel();

	const descriptors: OutputDescriptor[] = [
		{
			outputPath: 'name',
			match: { type: 'list_labeled_item', content: nameLabel(), parent: { type: 'header', content: coreIdentityHeader } },
			bodyOnly: true,
		},
	];

	const result = parseContent<{ name: string | null }>(content, descriptors);
	return result.name;
}

async function cleanupImport(resources: CreatedResources, logs: string[]): Promise<void> {
	const safeDelete = async (fn: () => Promise<void>, label: string) => {
		try {
			await fn();
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			logs.push(`  Warning: Failed to delete ${label}: ${msg}`);
		}
	};

	for (const msgId of resources.messageIds) {
		await safeDelete(() => deleteMessage(msgId), `message ${msgId.slice(-8)}`);
	}

	for (const lineId of resources.actLineIds) {
		await safeDelete(() => deleteLineEntries(lineId), `line entries for ${lineId.slice(-8)}`);
		await safeDelete(() => deleteActLine(lineId), `act line ${lineId.slice(-8)}`);
	}

	for (const actId of resources.actIds) {
		await safeDelete(() => deleteAct(actId), `act ${actId.slice(-8)}`);
	}

	if (resources.storyFolder && resources.storyId) {
		const storyId = resources.storyId;
		await safeDelete(() => deleteStoryFolder(storyId), `story folder`);
	}

	if (resources.storyId) {
		const storyId = resources.storyId;
		await safeDelete(() => deleteStory(storyId), `story ${storyId.slice(-8)}`);
	}

	logs.push('Cleanup complete.');
}
