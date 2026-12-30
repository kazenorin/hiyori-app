import type { ReliveSessionStatus, ReliveTurn } from '#lib/db/relive-sessions.ts';
import { buildTTSPassage } from '#lib/kokoro/passage.ts';

export const RELIVE_TTS_ID_PREFIX = 'relive-turn:';

export function getReliveTurnTtsId(turnId: string): string {
	return `${RELIVE_TTS_ID_PREFIX}${turnId}`;
}

export function parseReliveTurnTtsId(playingMessageId: string | null): string | null {
	if (!playingMessageId || !playingMessageId.startsWith(RELIVE_TTS_ID_PREFIX)) return null;
	const turnId = playingMessageId.slice(RELIVE_TTS_ID_PREFIX.length);
	return turnId.length > 0 ? turnId : null;
}

export function buildReliveTurnTTSPassage(turn: Pick<ReliveTurn, 'role' | 'text'>): string {
	if (turn.role !== 'narrator') return '';
	return buildTTSPassage(undefined, turn.text);
}

export function shouldStopReliveTurnTts(params: {
	playingMessageId: string | null;
	isReliveActive: boolean;
	status: ReliveSessionStatus;
	turns: readonly Pick<ReliveTurn, 'id' | 'role'>[];
}): boolean {
	const turnId = parseReliveTurnTtsId(params.playingMessageId);
	if (!turnId) return false;
	if (!params.isReliveActive) return true;
	if (params.status === 'preview') return true;
	return !params.turns.some((turn) => turn.id === turnId && turn.role === 'narrator');
}
