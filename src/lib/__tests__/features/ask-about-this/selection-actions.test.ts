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
});
