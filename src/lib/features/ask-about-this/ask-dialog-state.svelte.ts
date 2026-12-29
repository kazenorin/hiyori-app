import type { AskThreadEntry } from './ask-context.ts';

export type { AskThreadEntry };

export const MAX_ASK_SESSIONS = 20;

export interface AskDraft {
	messageId: string;
	sceneNumber: number | null;
	excerpt: string;
}

export interface AskSession {
	id: string;
	messageId: string;
	sceneNumber: number | null;
	excerpt: string;
	thread: AskThreadEntry[];
	updatedAt: number;
}

let isOpen = $state(false);
let generation = $state(0);
let sessions = $state<AskSession[]>([]);
let activeSessionId = $state<string | null>(null);
let pendingDraft = $state<AskDraft | null>(null);
let isStreaming = $state(false);
let streamContent = $state('');
let error = $state<string | null>(null);
let nextSessionId = 0;

function findActiveSession(): AskSession | undefined {
	if (activeSessionId === null) return undefined;
	return sessions.find((session) => session.id === activeSessionId);
}

function clearStreamState(): void {
	isStreaming = false;
	streamContent = '';
	error = null;
}

function fallbackAfterRemoval(): void {
	if (sessions.length > 0) {
		activeSessionId = sessions[0].id;
	} else if (pendingDraft !== null) {
		activeSessionId = null;
	} else {
		activeSessionId = null;
		isOpen = false;
	}
}

export function openAskDialog(id: string, selectedExcerpt: string, sceneNumber: number | null = null): void {
	generation++;
	pendingDraft = { messageId: id, excerpt: selectedExcerpt, sceneNumber };
	activeSessionId = null;
	clearStreamState();
	isOpen = true;
}

export function openRecentAskDialog(sessionId?: string): boolean {
	if (sessions.length === 0) return false;
	const requested = sessionId ? sessions.find((session) => session.id === sessionId) : undefined;
	const current = activeSessionId ? sessions.find((session) => session.id === activeSessionId) : undefined;
	const target = requested ?? current ?? sessions[0];
	generation++;
	pendingDraft = null;
	activeSessionId = target.id;
	clearStreamState();
	isOpen = true;
	return true;
}

export function closeAskDialog(): void {
	generation++;
	isOpen = false;
	clearStreamState();
	pendingDraft = null;
	if (activeSessionId !== null && !sessions.some((session) => session.id === activeSessionId)) {
		activeSessionId = null;
	}
}

export function activateAskSession(sessionId: string): boolean {
	const session = sessions.find((entry) => entry.id === sessionId);
	if (!session) return false;
	if (activeSessionId === sessionId) return true;
	activeSessionId = sessionId;
	clearStreamState();
	generation++;
	return true;
}

export function activateAskDraft(): boolean {
	if (pendingDraft === null) return false;
	if (activeSessionId === null) return true;
	activeSessionId = null;
	clearStreamState();
	generation++;
	return true;
}

export function startNewAskDraft(messageId: string, sceneNumber: number | null = null): void {
	pendingDraft = { messageId, excerpt: '', sceneNumber };
	activeSessionId = null;
	clearStreamState();
	generation++;
}

export function deleteAskSession(sessionId: string): void {
	const index = sessions.findIndex((session) => session.id === sessionId);
	if (index === -1) return;
	const wasActive = activeSessionId === sessionId;
	sessions = sessions.filter((session) => session.id !== sessionId);
	if (!wasActive) return;
	clearStreamState();
	generation++;
	fallbackAfterRemoval();
}

export function pruneAskSessions(validMessageIds: ReadonlySet<string>): void {
	const nextSessions = sessions.filter((session) => validMessageIds.has(session.messageId));
	const draftPruned = pendingDraft !== null && !validMessageIds.has(pendingDraft.messageId);
	if (nextSessions.length === sessions.length && !draftPruned) return;

	const activePruned =
		activeSessionId !== null
			? sessions.some((session) => session.id === activeSessionId && !validMessageIds.has(session.messageId))
			: draftPruned;

	sessions = nextSessions;
	if (draftPruned) pendingDraft = null;
	if (!activePruned) return;

	clearStreamState();
	generation++;
	fallbackAfterRemoval();
}

export function clearAskSessions(): void {
	sessions = [];
	pendingDraft = null;
	activeSessionId = null;
	isOpen = false;
	clearStreamState();
	generation++;
}

export function getAskDialogOpen(): boolean {
	return isOpen;
}

export function getAskDialogMessageId(): string | null {
	if (activeSessionId === null) return pendingDraft?.messageId ?? null;
	return findActiveSession()?.messageId ?? null;
}

export function getAskDialogExcerpt(): string {
	if (activeSessionId === null) return pendingDraft?.excerpt ?? '';
	return findActiveSession()?.excerpt ?? '';
}

export function getAskDialogSceneNumber(): number | null {
	if (activeSessionId === null) return pendingDraft?.sceneNumber ?? null;
	return findActiveSession()?.sceneNumber ?? null;
}

export function getAskSessions(): AskSession[] {
	return sessions;
}

export function getAskActiveSessionId(): string | null {
	return activeSessionId;
}

export function getAskPendingDraft(): AskDraft | null {
	return pendingDraft;
}

export function removeAskExcerpt(): void {
	if (activeSessionId === null) {
		if (pendingDraft) pendingDraft.excerpt = '';
		return;
	}
	const session = findActiveSession();
	if (session) session.excerpt = '';
}

export function getAskThread(): AskThreadEntry[] {
	if (activeSessionId === null) return [];
	return findActiveSession()?.thread ?? [];
}

export function getAskStreaming(): boolean {
	return isStreaming;
}

export function getAskStreamContent(): string {
	return streamContent;
}

export function getAskError(): string | null {
	return error;
}

export function getAskGeneration(): number {
	return generation;
}

export function appendAskUserMessage(content: string, sceneNumber?: number | null): void {
	if (activeSessionId === null) {
		if (!pendingDraft) return;
		const session: AskSession = {
			id: `ask-${++nextSessionId}`,
			messageId: pendingDraft.messageId,
			sceneNumber: sceneNumber ?? pendingDraft.sceneNumber,
			excerpt: pendingDraft.excerpt,
			thread: [{ role: 'user', content }],
			updatedAt: Date.now(),
		};
		sessions = [session, ...sessions].slice(0, MAX_ASK_SESSIONS);
		activeSessionId = session.id;
		pendingDraft = null;
		return;
	}

	const index = sessions.findIndex((session) => session.id === activeSessionId);
	if (index === -1) return;
	const session = sessions[index];
	session.thread = [...session.thread, { role: 'user', content }];
	if (session.sceneNumber === null && sceneNumber != null) session.sceneNumber = sceneNumber;
	session.updatedAt = Date.now();
	if (index !== 0) sessions = [session, ...sessions.filter((entry) => entry.id !== session.id)];
}

export function setAskStreamContent(content: string): void {
	streamContent = content;
}

export function commitAskAssistantMessage(content: string): void {
	const session = findActiveSession();
	if (session) {
		session.thread = [...session.thread, { role: 'assistant', content }];
		session.updatedAt = Date.now();
	}
	streamContent = '';
}

export function setAskStreaming(value: boolean): void {
	isStreaming = value;
}

export function setAskError(value: string | null): void {
	error = value;
}
