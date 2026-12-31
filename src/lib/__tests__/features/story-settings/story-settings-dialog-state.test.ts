import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
	openStorySettingsDialog,
	closeStorySettingsDialog,
	isStorySettingsDialogOpen,
	getStorySettingsStoryId,
	getStorySettingsReturnToSettings,
	getActiveStorySettingsSection,
	setActiveStorySettingsSection,
	getStorySettingsHasUnsavedChanges,
	setStorySettingsHasUnsavedChanges,
	getStorySettingsPendingLeaveAction,
	requestCloseStorySettingsDialog,
	requestActiveStorySettingsSection,
	requestStorySettingsDiscardChanges,
	confirmStorySettingsPendingLeave,
	cancelStorySettingsPendingLeave,
	DEFAULT_STORY_SETTINGS_SECTION,
	type StorySettingsSectionId,
} from '#lib/features/story-settings/story-settings-dialog-state.svelte.ts';

describe('story-settings-dialog-state', () => {
	beforeEach(() => {
		closeStorySettingsDialog();
		setActiveStorySettingsSection(DEFAULT_STORY_SETTINGS_SECTION);
	});

	it('starts closed with no story id and the default section', () => {
		expect(isStorySettingsDialogOpen()).toBe(false);
		expect(getStorySettingsStoryId()).toBeNull();
		expect(getActiveStorySettingsSection()).toBe('prompts');
	});

	it('opens for a story on the default prompts section', () => {
		openStorySettingsDialog('story-1');
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-1');
		expect(getActiveStorySettingsSection()).toBe('prompts');
	});

	it('opens for a story on a specific section when requested', () => {
		openStorySettingsDialog('story-2', 'prompts');
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-2');
		expect(getActiveStorySettingsSection()).toBe('prompts');
	});

	it('getStorySettingsReturnToSettings defaults to false', () => {
		expect(getStorySettingsReturnToSettings()).toBe(false);
	});

	it('openStorySettingsDialog sets returnToSettings when requested', () => {
		openStorySettingsDialog('story-1', 'prompts', { returnToSettings: true });
		expect(getStorySettingsReturnToSettings()).toBe(true);
	});

	it('re-opening without options resets returnToSettings to false', () => {
		openStorySettingsDialog('story-1', 'prompts', { returnToSettings: true });
		openStorySettingsDialog('story-2');
		expect(getStorySettingsReturnToSettings()).toBe(false);
	});

	it('closeStorySettingsDialog resets returnToSettings to false', () => {
		openStorySettingsDialog('story-1', 'prompts', { returnToSettings: true });
		closeStorySettingsDialog();
		expect(getStorySettingsReturnToSettings()).toBe(false);
	});

	it('confirmStorySettingsPendingLeave resets returnToSettings to false on confirmed close', () => {
		openStorySettingsDialog('story-1', 'prompts', { returnToSettings: true });
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		confirmStorySettingsPendingLeave();
		expect(getStorySettingsReturnToSettings()).toBe(false);
	});

	it('openStorySettingsDialog resets stale dirty and pending state', () => {
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		openStorySettingsDialog('story-2');
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-2');
		expect(getActiveStorySettingsSection()).toBe('prompts');
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('closeStorySettingsDialog clears open, story id, dirty, and pending state', () => {
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		closeStorySettingsDialog();
		expect(isStorySettingsDialogOpen()).toBe(false);
		expect(getStorySettingsStoryId()).toBeNull();
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('tracks unsaved changes and resets them on close and open', () => {
		openStorySettingsDialog('story-1');
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		setStorySettingsHasUnsavedChanges(true);
		expect(getStorySettingsHasUnsavedChanges()).toBe(true);
		closeStorySettingsDialog();
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		setStorySettingsHasUnsavedChanges(true);
		openStorySettingsDialog('story-1');
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
	});

	it('requestCloseStorySettingsDialog closes immediately and clears story id when clean', () => {
		openStorySettingsDialog('story-1');
		requestCloseStorySettingsDialog();
		expect(isStorySettingsDialogOpen()).toBe(false);
		expect(getStorySettingsStoryId()).toBeNull();
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('requestCloseStorySettingsDialog defers closing while dirty', () => {
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-1');
		expect(getStorySettingsHasUnsavedChanges()).toBe(true);
		expect(getStorySettingsPendingLeaveAction()).toEqual({ type: 'close' });
	});

	it('requestActiveStorySettingsSection ignores the already-active section even while dirty', () => {
		openStorySettingsDialog('story-1', 'prompts');
		setStorySettingsHasUnsavedChanges(true);
		requestActiveStorySettingsSection('prompts');
		expect(getActiveStorySettingsSection()).toBe('prompts');
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('requestStorySettingsDiscardChanges runs the callback immediately when clean', () => {
		const onConfirm = vi.fn();
		openStorySettingsDialog('story-1');
		requestStorySettingsDiscardChanges(onConfirm);
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('requestStorySettingsDiscardChanges defers the callback while dirty', () => {
		const onConfirm = vi.fn();
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestStorySettingsDiscardChanges(onConfirm);
		expect(onConfirm).not.toHaveBeenCalled();
		expect(getStorySettingsPendingLeaveAction()).toEqual({ type: 'custom', onConfirm });
	});

	it('cancelStorySettingsPendingLeave preserves dirty, open, story id, and section state', () => {
		openStorySettingsDialog('story-1', 'prompts');
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		cancelStorySettingsPendingLeave();
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
		expect(getStorySettingsHasUnsavedChanges()).toBe(true);
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-1');
		expect(getActiveStorySettingsSection()).toBe('prompts');
	});

	it('confirmStorySettingsPendingLeave closes the dialog, clears story id, resets dirty, and clears pending', () => {
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestCloseStorySettingsDialog();
		confirmStorySettingsPendingLeave();
		expect(isStorySettingsDialogOpen()).toBe(false);
		expect(getStorySettingsStoryId()).toBeNull();
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('confirmStorySettingsPendingLeave applies the deferred section and resets dirty', () => {
		const nextSection = 'future-section' as StorySettingsSectionId;
		openStorySettingsDialog('story-1', 'prompts');
		setStorySettingsHasUnsavedChanges(true);
		requestActiveStorySettingsSection(nextSection);
		expect(getActiveStorySettingsSection()).toBe('prompts');
		expect(getStorySettingsPendingLeaveAction()).toEqual({ type: 'section', section: nextSection });
		confirmStorySettingsPendingLeave();
		expect(isStorySettingsDialogOpen()).toBe(true);
		expect(getStorySettingsStoryId()).toBe('story-1');
		expect(getActiveStorySettingsSection()).toBe(nextSection);
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});

	it('confirmStorySettingsPendingLeave runs the deferred callback and resets dirty first', () => {
		const onConfirm = vi.fn(() => {
			expect(getStorySettingsHasUnsavedChanges()).toBe(false);
			expect(getStorySettingsPendingLeaveAction()).toBeNull();
		});
		openStorySettingsDialog('story-1');
		setStorySettingsHasUnsavedChanges(true);
		requestStorySettingsDiscardChanges(onConfirm);
		confirmStorySettingsPendingLeave();
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(getStorySettingsHasUnsavedChanges()).toBe(false);
		expect(getStorySettingsPendingLeaveAction()).toBeNull();
	});
});
