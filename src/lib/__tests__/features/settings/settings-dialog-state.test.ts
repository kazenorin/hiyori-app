import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
	openSettingsDialog,
	closeSettingsDialog,
	isSettingsDialogOpen,
	getActiveSection,
	setActiveSection,
	getHasUnsavedChanges,
	setHasUnsavedChanges,
	getPendingLeaveAction,
	requestCloseSettingsDialog,
	requestActiveSection,
	requestDiscardChanges,
	confirmPendingLeave,
	cancelPendingLeave,
	DEFAULT_SECTION,
} from '#lib/features/settings/settings-dialog-state.svelte.ts';

describe('settings-dialog-state', () => {
	beforeEach(() => {
		closeSettingsDialog();
		setActiveSection(DEFAULT_SECTION);
	});

	it('starts closed', () => {
		expect(isSettingsDialogOpen()).toBe(false);
	});

	it('opens on the catalog AI Providers landing section by default', () => {
		openSettingsDialog();
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('catalogProviders');
	});

	it('opens a specific section when requested', () => {
		openSettingsDialog('tts');
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('tts');
	});

	it('supports the prompts section and defers leaving it while dirty', () => {
		openSettingsDialog('prompts');
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('prompts');

		setHasUnsavedChanges(true);
		requestActiveSection('narrative');
		expect(getActiveSection()).toBe('prompts');
		expect(getHasUnsavedChanges()).toBe(true);
		expect(getPendingLeaveAction()).toEqual({ type: 'section', section: 'narrative' });

		confirmPendingLeave();
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('narrative');
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('remembers the last-visited section across close/reopen', () => {
		openSettingsDialog();
		setActiveSection('data');
		closeSettingsDialog();
		openSettingsDialog();
		expect(getActiveSection()).toBe('data');
	});

	it('closes without resetting the active section', () => {
		openSettingsDialog('cloudSync');
		closeSettingsDialog();
		expect(isSettingsDialogOpen()).toBe(false);
		expect(getActiveSection()).toBe('cloudSync');
	});

	it('tracks unsaved changes and resets them on close and open', () => {
		openSettingsDialog();
		expect(getHasUnsavedChanges()).toBe(false);
		setHasUnsavedChanges(true);
		expect(getHasUnsavedChanges()).toBe(true);
		closeSettingsDialog();
		expect(getHasUnsavedChanges()).toBe(false);
		setHasUnsavedChanges(true);
		openSettingsDialog();
		expect(getHasUnsavedChanges()).toBe(false);
	});

	it('requestCloseSettingsDialog closes immediately when clean', () => {
		openSettingsDialog();
		requestCloseSettingsDialog();
		expect(isSettingsDialogOpen()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('requestCloseSettingsDialog defers closing while dirty', () => {
		openSettingsDialog();
		setHasUnsavedChanges(true);
		requestCloseSettingsDialog();
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getHasUnsavedChanges()).toBe(true);
		expect(getPendingLeaveAction()).toEqual({ type: 'close' });
	});

	it('requestActiveSection switches immediately when clean', () => {
		openSettingsDialog();
		requestActiveSection('tts');
		expect(getActiveSection()).toBe('tts');
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('requestActiveSection ignores the already-active section even while dirty', () => {
		openSettingsDialog('roles');
		setHasUnsavedChanges(true);
		requestActiveSection('roles');
		expect(getActiveSection()).toBe('roles');
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('requestActiveSection defers switching to another section while dirty', () => {
		openSettingsDialog('roles');
		setHasUnsavedChanges(true);
		requestActiveSection('tts');
		expect(getActiveSection()).toBe('roles');
		expect(getHasUnsavedChanges()).toBe(true);
		expect(getPendingLeaveAction()).toEqual({ type: 'section', section: 'tts' });
	});

	it('requestDiscardChanges runs the callback immediately when clean', () => {
		const onConfirm = vi.fn();
		openSettingsDialog();
		requestDiscardChanges(onConfirm);
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('requestDiscardChanges defers the callback while dirty', () => {
		const onConfirm = vi.fn();
		openSettingsDialog();
		setHasUnsavedChanges(true);
		requestDiscardChanges(onConfirm);
		expect(onConfirm).not.toHaveBeenCalled();
		expect(getPendingLeaveAction()).toEqual({ type: 'custom', onConfirm });
	});

	it('cancelPendingLeave preserves dirty, open, and section state', () => {
		openSettingsDialog('roles');
		setHasUnsavedChanges(true);
		requestActiveSection('tts');
		cancelPendingLeave();
		expect(getPendingLeaveAction()).toBeNull();
		expect(getHasUnsavedChanges()).toBe(true);
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('roles');
	});

	it('confirmPendingLeave closes the dialog, resets dirty, and clears pending', () => {
		openSettingsDialog();
		setHasUnsavedChanges(true);
		requestCloseSettingsDialog();
		confirmPendingLeave();
		expect(isSettingsDialogOpen()).toBe(false);
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('confirmPendingLeave applies the deferred section and resets dirty', () => {
		openSettingsDialog('roles');
		setHasUnsavedChanges(true);
		requestActiveSection('tts');
		confirmPendingLeave();
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('tts');
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('confirmPendingLeave runs the deferred callback and resets dirty first', () => {
		const onConfirm = vi.fn(() => {
			expect(getHasUnsavedChanges()).toBe(false);
			expect(getPendingLeaveAction()).toBeNull();
		});
		openSettingsDialog();
		setHasUnsavedChanges(true);
		requestDiscardChanges(onConfirm);
		confirmPendingLeave();
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('openSettingsDialog resets stale dirty and pending state', () => {
		openSettingsDialog('roles');
		setHasUnsavedChanges(true);
		requestActiveSection('tts');
		openSettingsDialog('data');
		expect(isSettingsDialogOpen()).toBe(true);
		expect(getActiveSection()).toBe('data');
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});

	it('closeSettingsDialog resets stale dirty and pending state', () => {
		openSettingsDialog();
		setHasUnsavedChanges(true);
		requestCloseSettingsDialog();
		closeSettingsDialog();
		expect(isSettingsDialogOpen()).toBe(false);
		expect(getHasUnsavedChanges()).toBe(false);
		expect(getPendingLeaveAction()).toBeNull();
	});
});
