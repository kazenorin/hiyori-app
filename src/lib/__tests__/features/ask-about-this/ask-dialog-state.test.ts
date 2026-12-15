import { beforeEach, describe, expect, it } from 'vitest';
import {
	appendAskUserMessage,
	closeAskDialog,
	commitAskAssistantMessage,
	getAskDialogExcerpt,
	getAskDialogMessageId,
	getAskDialogOpen,
	getAskError,
	getAskGeneration,
	getAskStreamContent,
	getAskStreaming,
	getAskThread,
	openAskDialog,
	removeAskExcerpt,
	setAskError,
	setAskStreamContent,
	setAskStreaming,
} from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';

beforeEach(() => closeAskDialog());

describe('ask dialog state', () => {
	it('opens with message binding and excerpt, resetting the thread', () => {
		openAskDialog('m1', 'first excerpt');
		appendAskUserMessage('q');
		setAskError('stale error');
		setAskStreamContent('stale tail');
		setAskStreaming(true);
		openAskDialog('m2', 'second excerpt');
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskDialogMessageId()).toBe('m2');
		expect(getAskDialogExcerpt()).toBe('second excerpt');
		expect(getAskThread()).toEqual([]);
		expect(getAskError()).toBe(null);
		expect(getAskStreamContent()).toBe('');
		expect(getAskStreaming()).toBe(false);
	});

	it('bumps the generation on open and close so stale streams are detectable', () => {
		const g0 = getAskGeneration();
		openAskDialog('m1', 'x');
		const g1 = getAskGeneration();
		closeAskDialog();
		expect(g1).toBeGreaterThan(g0);
		expect(getAskGeneration()).toBeGreaterThan(g1);
	});

	it('appends user messages and commits assistant messages, clearing stream content', () => {
		openAskDialog('m1', 'x');
		appendAskUserMessage('q1');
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

	it('clears error and streaming flags on close', () => {
		openAskDialog('m1', 'x');
		setAskError('boom');
		setAskStreaming(true);
		setAskStreamContent('partial');
		closeAskDialog();
		expect(getAskStreaming()).toBe(false);
		expect(getAskStreamContent()).toBe('');
		expect(getAskError()).toBe(null);
	});

	it('removes only the excerpt, keeping the session and thread intact', () => {
		openAskDialog('m1', 'some passage');
		appendAskUserMessage('q1');
		removeAskExcerpt();
		expect(getAskDialogExcerpt()).toBe('');
		expect(getAskDialogOpen()).toBe(true);
		expect(getAskDialogMessageId()).toBe('m1');
		expect(getAskThread()).toEqual([{ role: 'user', content: 'q1' }]);
	});
});
