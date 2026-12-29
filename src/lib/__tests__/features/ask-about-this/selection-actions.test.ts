import { describe, expect, it, vi } from 'vitest';

const openAskDialog = vi.fn();
vi.mock('#lib/features/ask-about-this/ask-dialog-state.svelte.ts', () => ({ openAskDialog: (...a: unknown[]) => openAskDialog(...a) }));

import { getSelectionActions } from '#lib/features/ask-about-this/selection-actions.ts';

describe('selection action registry', () => {
	it('exposes askAboutThis which opens the dialog and closes the menu', () => {
		const [action] = getSelectionActions();
		expect(action.id).toBe('askAboutThis');
		const close = vi.fn();
		action.run({ messageId: 'm1', excerpt: 'text', close });
		expect(close).toHaveBeenCalledOnce();
		expect(openAskDialog).toHaveBeenCalledWith('m1', 'text');
	});

	it('always includes askAboutThis and omits relive without an eligible narrative selection', () => {
		expect(getSelectionActions().map((action) => action.id)).toEqual(['askAboutThis']);
		expect(getSelectionActions({ isLatestEligibleScene: true }).map((action) => action.id)).toEqual(['askAboutThis']);
		expect(getSelectionActions({ section: 'narrative' }).map((action) => action.id)).toEqual(['askAboutThis']);
		expect(getSelectionActions({ isLatestEligibleScene: true, section: 'background' }).map((action) => action.id)).toEqual([
			'askAboutThis',
		]);
		expect(getSelectionActions({ isLatestEligibleScene: true, section: 'cg' }).map((action) => action.id)).toEqual(['askAboutThis']);
	});

	it('includes relive only for the latest eligible scene narrative selection', () => {
		const actions = getSelectionActions({ isLatestEligibleScene: true, section: 'narrative' });
		expect(actions.map((action) => action.id)).toEqual(['askAboutThis', 'relive']);
		const relive = actions[1];
		expect(relive.labelKey).toBe('chat.relive.action');
		expect(relive.icon).toBe('history');

		const close = vi.fn();
		const onRelive = vi.fn();
		relive.run({ messageId: 'm1', excerpt: 'quoted passage', close, isLatestEligibleScene: true, section: 'narrative', onRelive });
		expect(close).toHaveBeenCalledOnce();
		expect(onRelive).toHaveBeenCalledWith('quoted passage');
		expect(close.mock.invocationCallOrder[0]).toBeLessThan(onRelive.mock.invocationCallOrder[0]);
	});
});
