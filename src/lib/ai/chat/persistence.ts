import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbMessages from '#lib/db/messages.ts';
import { parseImportantPhrases, serializeImportantPhrases } from '#lib/db/messages.ts';
export { serializeImportantPhrases };
import { deletePhasesForMessages, getPhasesForMessages } from '#lib/db/message-phases.ts';
import { Memory } from '#lib/features/memory/index.ts';
import { log } from '#lib/logging/logger.ts';
import { getMemoryProviderConfig, isMemoryAvailable, isInventoryAvailable } from '#lib/stores/settings.svelte.ts';
import { getActiveStoryId } from '#lib/stores/stories.svelte.ts';
import { deleteInventoryByMessages } from '#lib/db/inventory.ts';
import type { MessageMetadata, PhaseMetadata } from '../chat-stream';
import type { AssistantContext } from '#lib/ai/pipeline/types.ts';
import type { UIMessage } from './types';

export function parseMetadata(raw: string | undefined | null): MessageMetadata | undefined {
	if (!raw) return undefined;
	try {
		const parsed = JSON.parse(raw);
		// Migration: rename old field names
		if ('promptTokens' in parsed && !('inputTokens' in parsed)) {
			parsed.inputTokens = parsed.promptTokens;
			delete parsed.promptTokens;
		}
		if ('completionTokens' in parsed && !('outputTokens' in parsed)) {
			parsed.outputTokens = parsed.completionTokens;
			delete parsed.completionTokens;
		}
		return parsed;
	} catch {
		return undefined;
	}
}

export async function persistMessage(actLineId: string, message: UIMessage, sequence: number): Promise<void> {
	await dbMessages.createMessage({
		id: message.id,
		role: 'assistant',
		content: message.content,
		reasoning: message.reasoning,
		metadata: message.metadata ? JSON.stringify(message.metadata) : undefined,
		sceneNumber: message.sceneNumber,
		variables: message.variables,
		actSummary: message.actSummary,
		scenePlot: message.scenePlot,
		importantPhrases: message.importantPhrases ? serializeImportantPhrases(message.importantPhrases) : undefined,
	});
	await dbActLines.addMessageToLine(actLineId, message.id, sequence);
}

export async function persistUserMessage(playerResponse: string, sceneNumber: number, actLineId: string): Promise<UIMessage> {
	const userSeq = await dbActLines.getNextSequence(actLineId);
	const userMessage: UIMessage = {
		id: crypto.randomUUID(),
		sequence: userSeq,
		role: 'user',
		content: playerResponse,
		sceneNumber: sceneNumber,
	};

	await dbMessages.createMessage({
		id: userMessage.id,
		role: userMessage.role,
		content: userMessage.content,
		sceneNumber: userMessage.sceneNumber,
	});

	await dbActLines.addMessageToLine(actLineId, userMessage.id, userSeq);
	return userMessage;
}

export async function loadActLineMessagesFromDB(actLineId: string): Promise<UIMessage[]> {
	const dbMsgs = await dbActLines.getMessagesForLine(actLineId);
	// Eager attach: UIMessage.phases stays the single source of truth for the
	// phase strip and dialog after a reload (design §5.4).
	const phasesByMessage = await getPhasesForMessages(dbMsgs.map((m) => m.id));
	return dbMsgs.map((m) => {
		const phases = phasesByMessage.get(m.id);
		return {
			id: m.id,
			sequence: m.sequence,
			role: m.role,
			content: m.content,
			reasoning: m.reasoning,
			metadata: parseMetadata(m.metadata),
			sceneNumber: m.sceneNumber ?? 0,
			variables: m.variables,
			actSummary: m.actSummary,
			scenePlot: m.scenePlot,
			importantPhrases: parseImportantPhrases(m.importantPhrases),
			...(phases && { phases }),
		};
	});
}

export async function backfillImportantPhrases(
	msgs: UIMessage[],
	deps: {
		extract: (narrativeBody: string) => Promise<string[]>;
		persist: (messageId: string, metadataUpdates: { importantPhrases?: string }) => Promise<void>;
	}
): Promise<void> {
	for (let i = 0; i < msgs.length; i++) {
		const msg = msgs[i];
		if (msg.role === 'assistant' && !msg.importantPhrases?.length && msg.variables?.narrativeBody) {
			try {
				const phrases = await deps.extract(msg.variables.narrativeBody);
				if (phrases.length > 0) {
					await deps.persist(msg.id, { importantPhrases: serializeImportantPhrases(phrases) });
					msgs[i] = { ...msgs[i], importantPhrases: phrases };
				}
			} catch (err) {
				await log.error('backfill-phrases', `Failed to extract phrases for message=${msg.id}`, err);
			}
		}
	}
}

/** Remove messages from a given index onwards. Returns success + remaining messages. */
export async function removeMessagesFromIndex(
	actLineId: string,
	messages: UIMessage[],
	fromIndex: number
): Promise<{ success: boolean; remaining: UIMessage[] }> {
	const idsToRemove = messages.slice(fromIndex).map((m) => m.id);
	const success = await removeMessagesById(actLineId, idsToRemove);
	return { success, remaining: success ? messages.slice(0, fromIndex) : messages };
}

export async function removeMessagesById(actLineId: string, messageIds: string[]): Promise<boolean> {
	let removedIds: string[];
	try {
		removedIds = await dbActLines.removeMessagesFromActLine(actLineId, messageIds);
	} catch (err) {
		await log.error('remove-messages-from-index', 'Message removal failed', err);
		return false;
	}

	if (removedIds.length > 0) {
		try {
			// removeMessagesFromActLine returns every requested id, but only deletes
			// `messages` rows with no remaining act-line references (forked lines share
			// messages). Delete phases only for messages that are truly gone.
			const survivors = await dbMessages.getMessagesByIds(removedIds);
			const survivorIds = new Set(survivors.map((m) => m.id));
			await deletePhasesForMessages(removedIds.filter((id) => !survivorIds.has(id)));
		} catch (err) {
			await log.error('remove-messages-from-index', 'Phase cleanup failed', err);
		}
		try {
			await removeMemoriesFromActLine(actLineId, removedIds);
		} catch (err) {
			await log.error('remove-messages-from-index', 'Memory cleanup failed', err);
		}
		if (isInventoryAvailable()) {
			try {
				await deleteInventoryByMessages(actLineId, removedIds);
			} catch (err) {
				await log.error('remove-messages-from-index', 'Inventory cleanup failed', err);
			}
		}
	}
	return true;
}

export async function removeMemoriesFromActLine(actLineId: string, messageIdsToRemove: string[]): Promise<void> {
	const storyId = getActiveStoryId();
	if (storyId && isMemoryAvailable()) {
		const config = getMemoryProviderConfig();
		if (config) {
			const memory = new Memory(config);
			await memory.deleteByMessages(storyId, actLineId, messageIdsToRemove);
			await memory.deleteLocationsByMessages(storyId, actLineId, messageIdsToRemove);
			await memory.deleteAliasesByMessages(storyId, actLineId, messageIdsToRemove);
			await memory.deleteInventoryByMessages(storyId, actLineId, messageIdsToRemove);
		}
	}
}

export async function updateLastPlotGeneration(
	phases: PhaseMetadata[] | undefined,
	actLineId: string,
	assistant: AssistantContext,
	sceneNumber: number
): Promise<void> {
	if (phases?.some((p) => p.phaseName === 'PLOT_PLANNER')) {
		if (await dbActLines.hasEventForMessage(assistant.messageId, 'plot-generated', actLineId)) return;
		await dbActLines.recordPlotGeneration(actLineId, assistant, sceneNumber);
	}
}

export async function updatePersistentMessageMetadata(
	messageId: string,
	metadataUpdates: {
		actSummary?: string;
		metadata?: string;
		importantPhrases?: string;
	}
): Promise<void> {
	if (Object.keys(metadataUpdates).length > 0) {
		await dbMessages.updateMessageFields(messageId, metadataUpdates);
	}
}
