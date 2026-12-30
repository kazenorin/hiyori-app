import { describe, expect, it } from 'vitest';
import {
	buildReliveTurnTTSPassage,
	getReliveTurnTtsId,
	parseReliveTurnTtsId,
	RELIVE_TTS_ID_PREFIX,
	shouldStopReliveTurnTts,
} from '#lib/features/relive/relive-tts.ts';

describe('buildReliveTurnTTSPassage', () => {
	it('strips markdown and HTML from narrator turns', () => {
		expect(buildReliveTurnTTSPassage({ role: 'narrator', text: '# Title\n\n<p>The **hero** stepped *forward*.</p>' })).toBe(
			'Title\n\nThe hero stepped forward.'
		);
	});

	it('returns an empty string for player turns', () => {
		expect(buildReliveTurnTTSPassage({ role: 'player', text: 'I open the door.' })).toBe('');
	});

	it('returns an empty string for empty, whitespace-only, or formatting-only narrator turns', () => {
		expect(buildReliveTurnTTSPassage({ role: 'narrator', text: '' })).toBe('');
		expect(buildReliveTurnTTSPassage({ role: 'narrator', text: '   \n\t  ' })).toBe('');
		expect(buildReliveTurnTTSPassage({ role: 'narrator', text: '---' })).toBe('');
		expect(buildReliveTurnTTSPassage({ role: 'narrator', text: '![img](x)' })).toBe('');
	});
});

describe('relive TTS IDs', () => {
	it('round-trips valid turn IDs', () => {
		const turnId = 'turn-123';
		const playingMessageId = getReliveTurnTtsId(turnId);
		expect(playingMessageId).toBe(`${RELIVE_TTS_ID_PREFIX}${turnId}`);
		expect(parseReliveTurnTtsId(playingMessageId)).toBe(turnId);
	});

	it('returns null for non-relive or malformed IDs', () => {
		expect(parseReliveTurnTtsId(null)).toBeNull();
		expect(parseReliveTurnTtsId('main-chat-message-id')).toBeNull();
		expect(parseReliveTurnTtsId(RELIVE_TTS_ID_PREFIX)).toBeNull();
	});
});

describe('shouldStopReliveTurnTts', () => {
	const narratorTurn = { id: 'turn-1', role: 'narrator' as const };
	const playerTurn = { id: 'turn-2', role: 'player' as const };

	it('returns false when no relive turn is playing', () => {
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: null,
				isReliveActive: false,
				status: 'preview',
				turns: [],
			})
		).toBe(false);
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: 'main-chat-message-id',
				isReliveActive: false,
				status: 'preview',
				turns: [],
			})
		).toBe(false);
	});

	it('returns false while relive is active in an active or compiling session with the narrator turn present', () => {
		for (const status of ['active', 'compiling'] as const) {
			expect(
				shouldStopReliveTurnTts({
					playingMessageId: getReliveTurnTtsId(narratorTurn.id),
					isReliveActive: true,
					status,
					turns: [narratorTurn],
				})
			).toBe(false);
		}
	});

	it('returns true when relive becomes inactive', () => {
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: getReliveTurnTtsId(narratorTurn.id),
				isReliveActive: false,
				status: 'active',
				turns: [narratorTurn],
			})
		).toBe(true);
	});

	it('returns true when status enters preview', () => {
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: getReliveTurnTtsId(narratorTurn.id),
				isReliveActive: true,
				status: 'preview',
				turns: [narratorTurn],
			})
		).toBe(true);
	});

	it('returns true when the playing turn is no longer present', () => {
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: getReliveTurnTtsId(narratorTurn.id),
				isReliveActive: true,
				status: 'active',
				turns: [],
			})
		).toBe(true);
	});

	it('returns true when the turn ID belongs to a player turn', () => {
		expect(
			shouldStopReliveTurnTts({
				playingMessageId: getReliveTurnTtsId(playerTurn.id),
				isReliveActive: true,
				status: 'active',
				turns: [playerTurn],
			})
		).toBe(true);
	});
});
