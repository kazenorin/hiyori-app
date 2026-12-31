import type { ModelMessage } from 'ai';
import { getDatabase } from './database';
import type { MessageMetadata } from '#lib/ai/chat-stream.ts';

export type ReliveSessionStatus = 'active' | 'compiling' | 'preview';

export interface ReliveOriginalScene {
	sceneTitle: string;
	background: string;
	narrativeBody: string;
	cg: string;
}

export interface ReliveTurn {
	id: string;
	role: 'narrator' | 'player';
	text: string;
	choices?: string[];
	endingOutcome?: 'original_ending' | 'diverged';
	toolCallId?: string;
	reasoning?: string;
	metadata?: MessageMetadata;
	modelMessageCountBeforeTurn: number;
}

export interface ReliveCompiledOutput {
	narrativeBody: string;
	cg: string;
}

export interface ReliveSessionRecord {
	actLineId: string;
	storyId: string;
	targetMessageId: string;
	quotedExcerpt: string | null;
	originalScene: ReliveOriginalScene;
	status: ReliveSessionStatus;
	modelMessages: ModelMessage[];
	turns: ReliveTurn[];
	compiledOutput: ReliveCompiledOutput | null;
	createdAt: number;
	updatedAt: number;
}

interface ReliveSessionRow {
	act_line_id: string;
	story_id: string;
	target_message_id: string;
	quoted_excerpt: string | null;
	original_scene_json: string;
	status: string;
	model_messages_json: string;
	turns_json: string;
	compiled_output_json: string | null;
	created_at: number;
	updated_at: number;
}

export type ReliveSessionDeletedTarget = { type: 'actLine'; id: string } | { type: 'act'; id: string } | { type: 'story'; id: string };

type ReliveSessionDeletedListener = (target: ReliveSessionDeletedTarget) => void;

const deletedListeners = new Set<ReliveSessionDeletedListener>();

export function onReliveSessionDeleted(listener: ReliveSessionDeletedListener): () => void {
	deletedListeners.add(listener);
	return () => {
		deletedListeners.delete(listener);
	};
}

function notifyReliveSessionDeleted(target: ReliveSessionDeletedTarget): void {
	for (const listener of deletedListeners) {
		listener(target);
	}
}

const SELECT_COLUMNS =
	'act_line_id, story_id, target_message_id, quoted_excerpt, original_scene_json, status, model_messages_json, turns_json, compiled_output_json, created_at, updated_at';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function parseStatus(raw: string): ReliveSessionStatus {
	return raw === 'active' || raw === 'compiling' || raw === 'preview' ? raw : 'active';
}

function parseOriginalScene(raw: string): ReliveOriginalScene {
	const parsed = parseJson<Record<string, unknown> | null>(raw, null);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { sceneTitle: '', background: '', narrativeBody: '', cg: '' };
	}
	return {
		sceneTitle: typeof parsed.sceneTitle === 'string' ? parsed.sceneTitle : '',
		background: typeof parsed.background === 'string' ? parsed.background : '',
		narrativeBody: typeof parsed.narrativeBody === 'string' ? parsed.narrativeBody : '',
		cg: typeof parsed.cg === 'string' ? parsed.cg : '',
	};
}

function parseCompiledOutput(raw: string | null): ReliveCompiledOutput | null {
	if (!raw) return null;
	const parsed = parseJson<Record<string, unknown> | null>(raw, null);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
	return {
		narrativeBody: typeof parsed.narrativeBody === 'string' ? parsed.narrativeBody : '',
		cg: typeof parsed.cg === 'string' ? parsed.cg : '',
	};
}

function mapRowToRecord(row: ReliveSessionRow): ReliveSessionRecord {
	const modelMessages = parseJson<unknown>(row.model_messages_json, []);
	const turns = parseJson<unknown>(row.turns_json, []);
	return {
		actLineId: row.act_line_id,
		storyId: row.story_id,
		targetMessageId: row.target_message_id,
		quotedExcerpt: row.quoted_excerpt,
		originalScene: parseOriginalScene(row.original_scene_json),
		status: parseStatus(row.status),
		modelMessages: Array.isArray(modelMessages) ? (modelMessages as ModelMessage[]) : [],
		turns: Array.isArray(turns) ? (turns as ReliveTurn[]) : [],
		compiledOutput: parseCompiledOutput(row.compiled_output_json),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export async function upsertReliveSession(session: ReliveSessionRecord): Promise<void> {
	const db = getDatabase();
	await db.execute(
		`INSERT INTO relive_sessions (act_line_id, story_id, target_message_id, quoted_excerpt, original_scene_json, status, model_messages_json, turns_json, compiled_output_json, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		 ON CONFLICT(act_line_id) DO UPDATE SET
			story_id = excluded.story_id,
			target_message_id = excluded.target_message_id,
			quoted_excerpt = excluded.quoted_excerpt,
			original_scene_json = excluded.original_scene_json,
			status = excluded.status,
			model_messages_json = excluded.model_messages_json,
			turns_json = excluded.turns_json,
			compiled_output_json = excluded.compiled_output_json,
			updated_at = excluded.updated_at`,
		[
			session.actLineId,
			session.storyId,
			session.targetMessageId,
			session.quotedExcerpt,
			JSON.stringify(session.originalScene),
			session.status,
			JSON.stringify(session.modelMessages),
			JSON.stringify(session.turns),
			session.compiledOutput === null ? null : JSON.stringify(session.compiledOutput),
			session.createdAt,
			session.updatedAt,
		]
	);
	// Flush immediately so in-progress Relive sessions survive Web OPFS page unload.
	await db.flush();
}

export async function getReliveSessionForActLine(actLineId: string): Promise<ReliveSessionRecord | null> {
	const db = getDatabase();
	const rows = await db.select<ReliveSessionRow[]>(`SELECT ${SELECT_COLUMNS} FROM relive_sessions WHERE act_line_id = $1`, [actLineId]);
	return rows.length > 0 ? mapRowToRecord(rows[0]) : null;
}

export async function deleteReliveSessionForActLine(actLineId: string): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM relive_sessions WHERE act_line_id = $1', [actLineId]);
	await db.flush();
	notifyReliveSessionDeleted({ type: 'actLine', id: actLineId });
}

export async function deleteReliveSessionsForAct(actId: string): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM relive_sessions WHERE act_line_id IN (SELECT id FROM act_line_meta WHERE act_id = $1)', [actId]);
	await db.flush();
	notifyReliveSessionDeleted({ type: 'act', id: actId });
}

export async function deleteReliveSessionsForStory(storyId: string): Promise<void> {
	const db = getDatabase();
	await db.execute('DELETE FROM relive_sessions WHERE story_id = $1', [storyId]);
	await db.flush();
	notifyReliveSessionDeleted({ type: 'story', id: storyId });
}
