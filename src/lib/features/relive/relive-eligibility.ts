import * as dbActLines from '#lib/db/act-lines.ts';
import type { ActLineMessage } from '#lib/db/act-lines.ts';

export type ReliveIneligibilityReason = 'no-messages' | 'trailing-user' | 'ended' | 'epilogue' | 'not-latest' | 'not-normal-exchange';

export interface ReliveEligibility {
	eligible: boolean;
	reason: ReliveIneligibilityReason | null;
	messages: ActLineMessage[];
	targetMessage: ActLineMessage | null;
	targetIndex: number | null;
}

function ineligible(
	reason: ReliveIneligibilityReason,
	messages: ActLineMessage[],
	targetMessage: ActLineMessage | null = null,
	targetIndex: number | null = null
): ReliveEligibility {
	return { eligible: false, reason, messages, targetMessage, targetIndex };
}

export function hasEligibleLatestExchange(messages: ReadonlyArray<{ role: string }>): boolean {
	const lastIndex = messages.length - 1;
	if (lastIndex < 0) return false;
	if (messages[lastIndex].role !== 'assistant') return false;
	return lastIndex === 0 || messages[lastIndex - 1].role === 'user';
}

/**
 * Relive can only be started/applied against the latest assistant message of an
 * eligible act line: Scene 1 (opening narration) or a normal user/exchange scene,
 * never an ended act line, an epilogue, or a line with a trailing pending user turn.
 */
export async function getReliveEligibility(actLineId: string, targetMessageId?: string): Promise<ReliveEligibility> {
	const messages = await dbActLines.getMessagesForLine(actLineId);
	if (messages.length === 0) return ineligible('no-messages', messages);

	if (await dbActLines.isActLineEnded(actLineId)) return ineligible('ended', messages);
	if (await dbActLines.isEpilogueWritten(actLineId)) return ineligible('epilogue', messages);

	const lastIndex = messages.length - 1;
	const last = messages[lastIndex];
	if (last.role !== 'assistant') return ineligible('trailing-user', messages);

	if (targetMessageId !== undefined && last.id !== targetMessageId) {
		return ineligible('not-latest', messages, last, lastIndex);
	}

	if (!hasEligibleLatestExchange(messages)) {
		return ineligible('not-normal-exchange', messages, last, lastIndex);
	}

	return { eligible: true, reason: null, messages, targetMessage: last, targetIndex: lastIndex };
}

export async function getIsActLineEligibleForRelive(actLineId: string, targetMessageId?: string): Promise<boolean> {
	return (await getReliveEligibility(actLineId, targetMessageId)).eligible;
}
