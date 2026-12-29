import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from '../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

let testDb: ReturnType<typeof createTestDatabase>;

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

import * as reliveSessions from '#lib/db/relive-sessions.ts';
import type { ReliveSessionRecord } from '#lib/db/relive-sessions.ts';

function makeSession(overrides: Partial<ReliveSessionRecord> = {}): ReliveSessionRecord {
	return {
		actLineId: 'line-1',
		storyId: 'story-1',
		targetMessageId: 'msg-1',
		quotedExcerpt: 'She opened the door.',
		originalScene: {
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'She opened the door and stepped inside.',
			cg: 'cg-door',
		},
		status: 'active',
		modelMessages: [
			{ role: 'system', content: 'You are a narrator.' },
			{ role: 'user', content: [{ type: 'text', text: 'What is behind the door?' }], id: 'm1' },
		],
		turns: [
			{
				id: 'turn-1',
				role: 'narrator',
				text: 'Behind the door lay a silent library.',
				choices: ['Enter quietly', 'Call out'],
				metadata: {
					model: 'test-model',
					finishReason: 'stop',
					inputTokens: 10,
					outputTokens: 5,
					totalTokens: 15,
					durationMs: 20,
				},
				modelMessageCountBeforeTurn: 2,
			},
			{
				id: 'turn-2',
				role: 'player',
				text: 'Enter quietly',
				endingOutcome: 'diverged',
				toolCallId: 'call-1',
				reasoning: 'Keep it low profile.',
				modelMessageCountBeforeTurn: 3,
			},
		],
		compiledOutput: { narrativeBody: 'The library was still.', cg: 'cg-library' },
		createdAt: 1000,
		updatedAt: 2000,
		...overrides,
	};
}

describe('relive_sessions CRUD', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
	});

	afterEach(() => {
		testDb.close();
	});

	it('creates the relive_sessions table and story index via migration', () => {
		const tables = testDb._db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
		expect(tables.map((t) => t.name)).toContain('relive_sessions');
		const indexes = testDb._db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>;
		expect(indexes.map((i) => i.name)).toContain('idx_relive_sessions_story');
		const columns = testDb._db.prepare('PRAGMA table_info(relive_sessions)').all() as Array<{ name: string }>;
		expect(columns.map((c) => c.name)).toEqual([
			'act_line_id',
			'story_id',
			'target_message_id',
			'quoted_excerpt',
			'original_scene_json',
			'status',
			'model_messages_json',
			'turns_json',
			'compiled_output_json',
			'created_at',
			'updated_at',
		]);
	});

	it('inserts and retrieves a session by act line', async () => {
		await reliveSessions.upsertReliveSession(makeSession());
		const loaded = await reliveSessions.getReliveSessionForActLine('line-1');
		expect(loaded).not.toBeNull();
		expect(loaded!.storyId).toBe('story-1');
		expect(loaded!.targetMessageId).toBe('msg-1');
		expect(loaded!.quotedExcerpt).toBe('She opened the door.');
		expect(loaded!.status).toBe('active');
		expect(loaded!.createdAt).toBe(1000);
		expect(loaded!.updatedAt).toBe(2000);
	});

	it('returns null when no session exists for the act line', async () => {
		expect(await reliveSessions.getReliveSessionForActLine('missing')).toBeNull();
	});

	it('round-trips originalScene, modelMessages, turns and compiledOutput JSON', async () => {
		const session = makeSession();
		await reliveSessions.upsertReliveSession(session);
		const loaded = await reliveSessions.getReliveSessionForActLine('line-1');
		expect(loaded).not.toBeNull();
		expect(loaded!.originalScene).toEqual(session.originalScene);
		expect(loaded!.modelMessages).toEqual(session.modelMessages);
		expect(loaded!.turns).toEqual(session.turns);
		expect(loaded!.compiledOutput).toEqual(session.compiledOutput);
	});

	it('round-trips null quotedExcerpt and compiledOutput', async () => {
		await reliveSessions.upsertReliveSession(makeSession({ quotedExcerpt: null, compiledOutput: null }));
		const loaded = await reliveSessions.getReliveSessionForActLine('line-1');
		expect(loaded!.quotedExcerpt).toBeNull();
		expect(loaded!.compiledOutput).toBeNull();
	});

	it('upsert updates the existing row in place without changing createdAt', async () => {
		await reliveSessions.upsertReliveSession(makeSession());
		await reliveSessions.upsertReliveSession(
			makeSession({
				targetMessageId: 'msg-2',
				quotedExcerpt: 'A new quote.',
				status: 'preview',
				turns: [],
				compiledOutput: { narrativeBody: 'v2', cg: 'cg-v2' },
				updatedAt: 3000,
			})
		);

		const loaded = await reliveSessions.getReliveSessionForActLine('line-1');
		expect(loaded!.targetMessageId).toBe('msg-2');
		expect(loaded!.quotedExcerpt).toBe('A new quote.');
		expect(loaded!.status).toBe('preview');
		expect(loaded!.turns).toEqual([]);
		expect(loaded!.compiledOutput).toEqual({ narrativeBody: 'v2', cg: 'cg-v2' });
		expect(loaded!.createdAt).toBe(1000);
		expect(loaded!.updatedAt).toBe(3000);
		const count = testDb._db.prepare('SELECT COUNT(*) AS c FROM relive_sessions').get() as { c: number };
		expect(count.c).toBe(1);
	});

	it('deletes a session by act line', async () => {
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-1', storyId: 'story-1' }));
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-2', storyId: 'story-1' }));

		await reliveSessions.deleteReliveSessionForActLine('line-1');

		expect(await reliveSessions.getReliveSessionForActLine('line-1')).toBeNull();
		expect(await reliveSessions.getReliveSessionForActLine('line-2')).not.toBeNull();
	});

	it('deletes sessions by act via act_line_meta membership', async () => {
		await testDb.execute('INSERT INTO act_line_meta (id, act_id, name, is_main_line, created_at) VALUES ($1, $2, $3, $4, $5)', [
			'line-1',
			'act-1',
			'Main',
			1,
			0,
		]);
		await testDb.execute('INSERT INTO act_line_meta (id, act_id, name, is_main_line, created_at) VALUES ($1, $2, $3, $4, $5)', [
			'line-2',
			'act-2',
			'Main',
			1,
			0,
		]);
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-1' }));
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-2' }));

		await reliveSessions.deleteReliveSessionsForAct('act-1');

		expect(await reliveSessions.getReliveSessionForActLine('line-1')).toBeNull();
		expect(await reliveSessions.getReliveSessionForActLine('line-2')).not.toBeNull();
	});

	it('deletes sessions by story', async () => {
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-1', storyId: 'story-1' }));
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-2', storyId: 'story-1' }));
		await reliveSessions.upsertReliveSession(makeSession({ actLineId: 'line-3', storyId: 'story-2' }));

		await reliveSessions.deleteReliveSessionsForStory('story-1');

		expect(await reliveSessions.getReliveSessionForActLine('line-1')).toBeNull();
		expect(await reliveSessions.getReliveSessionForActLine('line-2')).toBeNull();
		expect(await reliveSessions.getReliveSessionForActLine('line-3')).not.toBeNull();
	});

	it('flushes after every write and delete', async () => {
		const flushSpy = vi.spyOn(testDb, 'flush');

		await reliveSessions.upsertReliveSession(makeSession());
		expect(flushSpy).toHaveBeenCalledTimes(1);

		await reliveSessions.deleteReliveSessionForActLine('line-1');
		expect(flushSpy).toHaveBeenCalledTimes(2);

		await reliveSessions.deleteReliveSessionsForAct('act-1');
		expect(flushSpy).toHaveBeenCalledTimes(3);

		await reliveSessions.deleteReliveSessionsForStory('story-1');
		expect(flushSpy).toHaveBeenCalledTimes(4);
	});

	it('tolerates malformed JSON columns and unknown status', async () => {
		await testDb.execute(
			`INSERT INTO relive_sessions (act_line_id, story_id, target_message_id, quoted_excerpt, original_scene_json, status, model_messages_json, turns_json, compiled_output_json, created_at, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
			['line-bad', 'story-1', 'msg-1', 'quote', '{not json', 'bogus', '{not json', '{not json', '{not json', 1, 2]
		);

		const loaded = await reliveSessions.getReliveSessionForActLine('line-bad');
		expect(loaded).not.toBeNull();
		expect(loaded!.originalScene).toEqual({ sceneTitle: '', background: '', narrativeBody: '', cg: '' });
		expect(loaded!.status).toBe('active');
		expect(loaded!.modelMessages).toEqual([]);
		expect(loaded!.turns).toEqual([]);
		expect(loaded!.compiledOutput).toBeNull();
		expect(loaded!.quotedExcerpt).toBe('quote');
	});
});
