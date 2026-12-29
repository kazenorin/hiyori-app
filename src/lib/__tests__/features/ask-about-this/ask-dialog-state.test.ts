import { beforeEach, describe, expect, it } from 'vitest';
import {
	activateAskDraft,
	activateAskSession,
	appendAskUserMessage,
	clearAskSessions,
	closeAskDialog,
	commitAskAssistantMessage,
	deleteAskSession,
	getAskActiveSessionId,
	getAskDialogExcerpt,
	getAskDialogMessageId,
	getAskDialogOpen,
	getAskDialogSceneNumber,
	getAskError,
	getAskGeneration,
	getAskPendingDraft,
	getAskSessions,
	getAskStreamContent,
	getAskStreaming,
	getAskThread,
	MAX_ASK_SESSIONS,
	openAskDialog,
	openRecentAskDialog,
	pruneAskSessions,
	removeAskExcerpt,
	setAskError,
	setAskStreamContent,
	setAskStreaming,
	startNewAskDraft,
} from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';

beforeEach(() => clearAskSessions());

function createSession(messageId: string, question: string, excerpt = 'excerpt', sceneNumber: number | null = null): string {
	openAskDialog(messageId, excerpt, sceneNumber);
	appendAskUserMessage(question, sceneNumber);
	const id = getAskActiveSessionId();
	if (!id) throw new Error('session was not created');
	return id;
}

describe('ask dialog state', () => {
	it('opens with a pending draft binding, excerpt and scene, preserving existing sessions', () => {
		const savedId = createSession('m1', 'q1', 'first excerpt', 1);
		setAskError('stale error');
		setAskStreamContent('stale tail');
		setAskStreaming(true);

		openAskDialog('m2', 'second excerpt', 4);

		expect(getAskDialogOpen()).toBe(true);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toEqual({ messageId: 'm2', excerpt: 'second excerpt', sceneNumber: 4 });
		expect(getAskDialogMessageId()).toBe('m2');
		expect(getAskDialogExcerpt()).toBe('second excerpt');
		expect(getAskDialogSceneNumber()).toBe(4);
		expect(getAskThread()).toEqual([]);
		expect(getAskError()).toBe(null);
		expect(getAskStreamContent()).toBe('');
		expect(getAskStreaming()).toBe(false);
		expect(getAskSessions().map((session) => session.id)).toEqual([savedId]);
	});

	it('bumps the generation on open and close so stale streams are detectable', () => {
		const g0 = getAskGeneration();
		openAskDialog('m1', 'x');
		const g1 = getAskGeneration();
		closeAskDialog();
		expect(g1).toBeGreaterThan(g0);
		expect(getAskGeneration()).toBeGreaterThan(g1);
	});

	it('promotes a pending draft with its scene number and commits assistant messages', () => {
		openAskDialog('m1', 'x', 2);
		appendAskUserMessage('q1', 3);

		const [session] = getAskSessions();
		expect(session).toMatchObject({
			messageId: 'm1',
			sceneNumber: 3,
			excerpt: 'x',
			thread: [{ role: 'user', content: 'q1' }],
		});
		expect(getAskActiveSessionId()).toBe(session.id);
		expect(getAskPendingDraft()).toBe(null);

		setAskStreaming(true);
		setAskStreamContent('partial');
		commitAskAssistantMessage('a1');
		expect(getAskThread()).toEqual([
			{ role: 'user', content: 'q1' },
			{ role: 'assistant', content: 'a1' },
		]);
		expect(getAskStreamContent()).toBe('');
		expect(getAskStreaming()).toBe(true);
	});

	it('falls back to the draft scene number when the user message has no scene number', () => {
		openAskDialog('m1', 'x', 7);
		appendAskUserMessage('q1', null);
		expect(getAskSessions()[0].sceneNumber).toBe(7);
		expect(getAskDialogSceneNumber()).toBe(7);
	});

	it('discards an unsubmitted draft on close without saving an empty chat', () => {
		const savedId = createSession('m1', 'q1');
		openAskDialog('m2', 'draft excerpt', 2);
		expect(getAskSessions()).toHaveLength(1);

		closeAskDialog();

		expect(getAskDialogOpen()).toBe(false);
		expect(getAskPendingDraft()).toBe(null);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskSessions().map((session) => session.id)).toEqual([savedId]);
	});

	it('preserves sessions and the active saved session across close', () => {
		const savedId = createSession('m1', 'q1');
		openAskDialog('m2', 'discarded');
		expect(openRecentAskDialog(savedId)).toBe(true);

		closeAskDialog();

		expect(getAskSessions().map((session) => session.id)).toEqual([savedId]);
		expect(getAskActiveSessionId()).toBe(savedId);
		expect(getAskDialogMessageId()).toBe('m1');
		expect(getAskThread()).toEqual([{ role: 'user', content: 'q1' }]);
	});

	it('clears error and streaming flags on close', () => {
		createSession('m1', 'q1');
		setAskError('boom');
		setAskStreaming(true);
		setAskStreamContent('partial');

		closeAskDialog();

		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
	});

	it('switches between a saved session and a live pending draft, keeping the draft alive', () => {
		const savedId = createSession('m1', 'q1');
		openAskDialog('m2', 'draft excerpt', 5);
		const draft = getAskPendingDraft();
		const generationBeforeSwitch = getAskGeneration();
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('old error');

		expect(activateAskSession(savedId)).toBe(true);
		expect(getAskActiveSessionId()).toBe(savedId);
		expect(getAskPendingDraft()).toEqual(draft);
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
		expect(getAskGeneration()).toBeGreaterThan(generationBeforeSwitch);

		const generationBeforeDraft = getAskGeneration();
		expect(activateAskDraft()).toBe(true);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toEqual(draft);
		expect(getAskDialogMessageId()).toBe('m2');
		expect(getAskDialogExcerpt()).toBe('draft excerpt');
		expect(getAskGeneration()).toBeGreaterThan(generationBeforeDraft);

		const generationAfterSwitch = getAskGeneration();
		expect(activateAskDraft()).toBe(true);
		expect(getAskGeneration()).toBe(generationAfterSwitch);
		expect(activateAskSession(savedId)).toBe(true);
		const generationOnCurrent = getAskGeneration();
		expect(activateAskSession(savedId)).toBe(true);
		expect(getAskGeneration()).toBe(generationOnCurrent);
		expect(activateAskSession('missing')).toBe(false);
		expect(activateAskDraft()).toBe(true);
		closeAskDialog();
		expect(activateAskDraft()).toBe(false);
	});

	it('reorders sent sessions to the most-recently-messaged position but not viewed ones', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		expect(getAskSessions().map((session) => session.id)).toEqual([secondId, firstId]);

		const generationOnView = getAskGeneration();
		expect(activateAskSession(firstId)).toBe(true);
		expect(getAskSessions().map((session) => session.id)).toEqual([secondId, firstId]);
		expect(getAskGeneration()).toBeGreaterThan(generationOnView);

		appendAskUserMessage('q3');
		expect(getAskSessions().map((session) => session.id)).toEqual([firstId, secondId]);
		expect(getAskThread()).toEqual([
			{ role: 'user', content: 'q1' },
			{ role: 'user', content: 'q3' },
		]);

		const [first] = getAskSessions();
		expect(first.updatedAt).toBeGreaterThanOrEqual(getAskSessions()[1].updatedAt);
	});

	it('backfills a null session scene number without overwriting an existing one', () => {
		const sessionId = createSession('m1', 'q1');
		expect(getAskSessions()[0].sceneNumber).toBe(null);

		appendAskUserMessage('q2', 6);
		expect(getAskSessions()[0].sceneNumber).toBe(6);
		expect(getAskSessions()[0].thread).toHaveLength(2);

		appendAskUserMessage('q3', 9);
		expect(getAskSessions()[0].sceneNumber).toBe(6);
		expect(getAskSessions()[0].id).toBe(sessionId);
	});

	it('removes only the excerpt, keeping the session, thread and draft state intact', () => {
		openAskDialog('m1', 'some passage');
		removeAskExcerpt();
		expect(getAskDialogExcerpt()).toBe('');
		expect(getAskPendingDraft()?.excerpt).toBe('');
		expect(getAskActiveSessionId()).toBe(null);

		appendAskUserMessage('q1');
		removeAskExcerpt();
		expect(getAskDialogExcerpt()).toBe('');
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskDialogMessageId()).toBe('m1');
		expect(getAskThread()).toEqual([{ role: 'user', content: 'q1' }]);
		expect(getAskSessions()[0].excerpt).toBe('');
	});

	it('opens the most recent session from the reopen entry point', () => {
		expect(openRecentAskDialog()).toBe(false);
		expect(getAskDialogOpen()).toBe(false);

		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		closeAskDialog();
		setAskError('stale');
		setAskStreamContent('stale tail');
		setAskStreaming(true);

		expect(openRecentAskDialog()).toBe(true);
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskActiveSessionId()).toBe(secondId);
		expect(getAskPendingDraft()).toBe(null);
		expect(getAskError()).toBe(null);
		expect(getAskStreamContent()).toBe('');
		expect(getAskStreaming()).toBe(false);

		openAskDialog('draft-message', 'draft excerpt');
		expect(openRecentAskDialog(firstId)).toBe(true);
		expect(getAskActiveSessionId()).toBe(firstId);
		expect(getAskPendingDraft()).toBe(null);

		expect(openRecentAskDialog('missing')).toBe(true);
		expect(getAskActiveSessionId()).toBe(firstId);
	});

	it('falls back to the newest session when reopening with an unknown id and no current session', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		closeAskDialog();

		expect(openRecentAskDialog('missing')).toBe(true);
		expect(getAskActiveSessionId()).toBe(secondId);
		expect(getAskSessions().map((session) => session.id)).toEqual([secondId, firstId]);
	});

	it('starts a fresh excerpt-less draft without dropping saved sessions', () => {
		const savedId = createSession('m1', 'q1');
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('boom');
		const generation = getAskGeneration();

		startNewAskDraft('m2', 8);

		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toEqual({ messageId: 'm2', excerpt: '', sceneNumber: 8 });
		expect(getAskDialogMessageId()).toBe('m2');
		expect(getAskDialogExcerpt()).toBe('');
		expect(getAskSessions().map((session) => session.id)).toEqual([savedId]);
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
		expect(getAskGeneration()).toBeGreaterThan(generation);
	});

	it('deletes inactive sessions without disturbing the active stream', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('kept');
		const generation = getAskGeneration();

		deleteAskSession(firstId);

		expect(getAskSessions().map((session) => session.id)).toEqual([secondId]);
		expect(getAskActiveSessionId()).toBe(secondId);
		expect(getAskGeneration()).toBe(generation);
		expect(getAskStreaming()).toBe(true);
		expect(getAskStreamContent()).toBe('partial');
		expect(getAskError()).toBe('kept');

		deleteAskSession('missing');
		expect(getAskGeneration()).toBe(generation);
	});

	it('deleting the active session falls back to the newest remaining session', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		const thirdId = createSession('m3', 'q3');
		activateAskSession(secondId);
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('boom');
		const generation = getAskGeneration();

		deleteAskSession(secondId);

		expect(getAskSessions().map((session) => session.id)).toEqual([thirdId, firstId]);
		expect(getAskActiveSessionId()).toBe(thirdId);
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
		expect(getAskGeneration()).toBeGreaterThan(generation);
	});

	it('deleting the active session falls back to the pending draft, then closes the dialog', () => {
		const savedId = createSession('m1', 'q1');
		openAskDialog('m2', 'draft excerpt');
		activateAskSession(savedId);
		setAskStreaming(true);
		const generation = getAskGeneration();

		deleteAskSession(savedId);

		expect(getAskSessions()).toEqual([]);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toEqual({ messageId: 'm2', excerpt: 'draft excerpt', sceneNumber: null });
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskStreaming()).toBe(false);
		expect(getAskGeneration()).toBeGreaterThan(generation);

		appendAskUserMessage('q2');
		const [onlySession] = getAskSessions();
		const generationBeforeClose = getAskGeneration();
		deleteAskSession(onlySession.id);

		expect(getAskSessions()).toEqual([]);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toBe(null);
		expect(getAskDialogOpen()).toBe(false);
		expect(getAskGeneration()).toBeGreaterThan(generationBeforeClose);
	});

	it('pruneAskSessions is a strict no-op when every saved session and draft is valid', () => {
		createSession('m1', 'q1');
		openAskDialog('m2', 'draft excerpt');
		activateAskSession(getAskSessions()[0].id);
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('kept');
		const sessionsRef = getAskSessions();
		const draftRef = getAskPendingDraft();
		const generation = getAskGeneration();

		pruneAskSessions(new Set(['m1', 'm2', 'extra']));

		expect(getAskSessions()).toBe(sessionsRef);
		expect(getAskPendingDraft()).toBe(draftRef);
		expect(getAskGeneration()).toBe(generation);
		expect(getAskStreaming()).toBe(true);
		expect(getAskStreamContent()).toBe('partial');
		expect(getAskError()).toBe('kept');
		expect(getAskActiveSessionId()).toBe(sessionsRef[0].id);
	});

	it('pruneAskSessions removes dead inactive sessions and drafts without disturbing the active stream', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		openAskDialog('m3', 'dead draft');
		activateAskSession(secondId);
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('kept');
		const generation = getAskGeneration();

		pruneAskSessions(new Set(['m2']));

		expect(getAskSessions().map((session) => session.id)).toEqual([secondId]);
		expect(getAskSessions().some((session) => session.id === firstId)).toBe(false);
		expect(getAskPendingDraft()).toBe(null);
		expect(getAskActiveSessionId()).toBe(secondId);
		expect(getAskGeneration()).toBe(generation);
		expect(getAskStreaming()).toBe(true);
		expect(getAskStreamContent()).toBe('partial');
		expect(getAskError()).toBe('kept');
	});

	it('pruneAskSessions handles an active session removal with the same fallback chain', () => {
		const firstId = createSession('m1', 'q1');
		const secondId = createSession('m2', 'q2');
		openAskDialog('m3', 'draft');
		activateAskSession(secondId);
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('boom');
		const generation = getAskGeneration();

		pruneAskSessions(new Set(['m1', 'm3']));

		expect(getAskSessions().map((session) => session.id)).toEqual([firstId]);
		expect(getAskActiveSessionId()).toBe(firstId);
		expect(getAskPendingDraft()).toEqual({ messageId: 'm3', excerpt: 'draft', sceneNumber: null });
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
		expect(getAskGeneration()).toBeGreaterThan(generation);

		pruneAskSessions(new Set(['m3']));

		expect(getAskSessions()).toEqual([]);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskPendingDraft()).toEqual({ messageId: 'm3', excerpt: 'draft', sceneNumber: null });
		expect(getAskDialogOpen()).toBe(true);

		pruneAskSessions(new Set());

		expect(getAskPendingDraft()).toBe(null);
		expect(getAskDialogOpen()).toBe(false);
		expect(getAskActiveSessionId()).toBe(null);
	});

	it('pruneAskSessions falls back to sessions[0] when an active pendingDraft is pruned', () => {
		const savedId = createSession('m1', 'q1', 'excerpt', 1);
		openAskDialog('m2', 'draft excerpt', 2);
		const generation = getAskGeneration();

		pruneAskSessions(new Set(['m1']));

		expect(getAskPendingDraft()).toBe(null);
		expect(getAskActiveSessionId()).toBe(savedId);
		expect(getAskDialogMessageId()).toBe('m1');
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskGeneration()).toBeGreaterThan(generation);
	});

	it('clearAskSessions resets every field, including the open flag, and bumps the generation', () => {
		createSession('m1', 'q1');
		openAskDialog('m2', 'draft');
		setAskStreaming(true);
		setAskStreamContent('partial');
		setAskError('boom');
		const generation = getAskGeneration();

		clearAskSessions();

		expect(getAskSessions()).toEqual([]);
		expect(getAskPendingDraft()).toBe(null);
		expect(getAskActiveSessionId()).toBe(null);
		expect(getAskDialogOpen()).toBe(false);
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
		expect(getAskThread()).toEqual([]);
		expect(getAskDialogMessageId()).toBe(null);
		expect(getAskDialogExcerpt()).toBe('');
		expect(getAskDialogSceneNumber()).toBe(null);
		expect(getAskGeneration()).toBeGreaterThan(generation);
	});

	it('caps saved sessions at MAX_ASK_SESSIONS, dropping the oldest', () => {
		expect(MAX_ASK_SESSIONS).toBe(20);
		const ids: string[] = [];
		for (let i = 0; i < MAX_ASK_SESSIONS + 3; i++) {
			ids.push(createSession(`m${i}`, `q${i}`));
		}

		const sessions = getAskSessions();
		expect(sessions).toHaveLength(MAX_ASK_SESSIONS);
		expect(sessions.map((session) => session.id)).toEqual(ids.slice(-MAX_ASK_SESSIONS).reverse());
	});
});
