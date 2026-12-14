import { beforeEach, describe, expect, it } from 'vitest';
import {
	closeWorldBuilderDialog,
	getWorldBuilderDialogMessageId,
	getWorldBuilderDialogOpen,
	getWorldBuilderDialogSelection,
	openWorldBuilderDialog,
	setWorldBuilderDialogSelection,
} from '#lib/components/chat/world-builder-dialog-state.svelte.ts';

beforeEach(() => closeWorldBuilderDialog());

describe('world-builder dialog state', () => {
	it('opens with a bound message and phase selection', () => {
		openWorldBuilderDialog('message-1', 'phase');
		expect(getWorldBuilderDialogOpen()).toBe(true);
		expect(getWorldBuilderDialogMessageId()).toBe('message-1');
		expect(getWorldBuilderDialogSelection()).toBe('phase');
	});

	it('switches selection without rebinding the message', () => {
		openWorldBuilderDialog('message-1', 'phase');
		setWorldBuilderDialogSelection('requirements');
		expect(getWorldBuilderDialogMessageId()).toBe('message-1');
		expect(getWorldBuilderDialogSelection()).toBe('requirements');
	});

	it('closes cleanly', () => {
		openWorldBuilderDialog('message-1', 'requirements');
		closeWorldBuilderDialog();
		expect(getWorldBuilderDialogOpen()).toBe(false);
	});
});
