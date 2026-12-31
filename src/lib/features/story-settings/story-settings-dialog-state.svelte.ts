export type StorySettingsSectionId = 'prompts';

export const DEFAULT_STORY_SETTINGS_SECTION: StorySettingsSectionId = 'prompts';

export type StorySettingsPendingLeaveAction =
	{ type: 'close' } | { type: 'section'; section: StorySettingsSectionId } | { type: 'custom'; onConfirm: () => void };

let isOpen = $state(false);
let storyId = $state<string | null>(null);
let activeSection = $state<StorySettingsSectionId>(DEFAULT_STORY_SETTINGS_SECTION);
let hasUnsavedChanges = $state(false);
let pendingLeaveAction = $state<StorySettingsPendingLeaveAction | null>(null);

export function openStorySettingsDialog(targetStoryId: string, section: StorySettingsSectionId = DEFAULT_STORY_SETTINGS_SECTION): void {
	isOpen = true;
	storyId = targetStoryId;
	activeSection = section;
	hasUnsavedChanges = false;
	pendingLeaveAction = null;
}

export function closeStorySettingsDialog(): void {
	isOpen = false;
	storyId = null;
	hasUnsavedChanges = false;
	pendingLeaveAction = null;
}

export function isStorySettingsDialogOpen(): boolean {
	return isOpen;
}

export function getStorySettingsStoryId(): string | null {
	return storyId;
}

export function getActiveStorySettingsSection(): StorySettingsSectionId {
	return activeSection;
}

export function setActiveStorySettingsSection(section: StorySettingsSectionId): void {
	activeSection = section;
}

export function getStorySettingsHasUnsavedChanges(): boolean {
	return hasUnsavedChanges;
}

export function setStorySettingsHasUnsavedChanges(dirty: boolean): void {
	hasUnsavedChanges = dirty;
}

export function getStorySettingsPendingLeaveAction(): StorySettingsPendingLeaveAction | null {
	return pendingLeaveAction;
}

export function requestCloseStorySettingsDialog(): void {
	if (!hasUnsavedChanges) {
		closeStorySettingsDialog();
		return;
	}
	pendingLeaveAction = { type: 'close' };
}

export function requestActiveStorySettingsSection(section: StorySettingsSectionId): void {
	if (section === activeSection) return;
	if (!hasUnsavedChanges) {
		activeSection = section;
		return;
	}
	pendingLeaveAction = { type: 'section', section };
}

export function requestStorySettingsDiscardChanges(onConfirm: () => void): void {
	if (!hasUnsavedChanges) {
		onConfirm();
		return;
	}
	pendingLeaveAction = { type: 'custom', onConfirm };
}

export function confirmStorySettingsPendingLeave(): void {
	const action = pendingLeaveAction;
	pendingLeaveAction = null;
	hasUnsavedChanges = false;
	if (!action) return;
	switch (action.type) {
		case 'close':
			isOpen = false;
			storyId = null;
			break;
		case 'section':
			activeSection = action.section;
			break;
		case 'custom':
			action.onConfirm();
			break;
	}
}

export function cancelStorySettingsPendingLeave(): void {
	pendingLeaveAction = null;
}
