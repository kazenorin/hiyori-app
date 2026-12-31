export type SectionId =
	| 'general'
	| 'catalogProviders'
	| 'providers'
	| 'roles'
	| 'narrative'
	| 'prompts'
	| 'characterNames'
	| 'tts'
	| 'cloudSync'
	| 'memory'
	| 'data'
	| 'developer';

// The catalog-backed AI Providers section is the landing section: it's the most
// important setting (nothing works without a provider), even though General lists first.
export const DEFAULT_SECTION: SectionId = 'catalogProviders';

export type PendingLeaveAction = { type: 'close' } | { type: 'section'; section: SectionId } | { type: 'custom'; onConfirm: () => void };

let isOpen = $state(false);
let activeSection = $state<SectionId>(DEFAULT_SECTION);
let hasUnsavedChanges = $state(false);
let pendingLeaveAction = $state<PendingLeaveAction | null>(null);

export function openSettingsDialog(section?: SectionId): void {
	if (section) activeSection = section;
	hasUnsavedChanges = false;
	pendingLeaveAction = null;
	isOpen = true;
}

export function closeSettingsDialog(): void {
	isOpen = false;
	hasUnsavedChanges = false;
	pendingLeaveAction = null;
}

export function isSettingsDialogOpen(): boolean {
	return isOpen;
}

export function getActiveSection(): SectionId {
	return activeSection;
}

export function setActiveSection(section: SectionId): void {
	activeSection = section;
}

export function getHasUnsavedChanges(): boolean {
	return hasUnsavedChanges;
}

export function setHasUnsavedChanges(dirty: boolean): void {
	hasUnsavedChanges = dirty;
}

export function getPendingLeaveAction(): PendingLeaveAction | null {
	return pendingLeaveAction;
}

export function requestCloseSettingsDialog(): void {
	if (!hasUnsavedChanges) {
		closeSettingsDialog();
		return;
	}
	pendingLeaveAction = { type: 'close' };
}

export function requestActiveSection(section: SectionId): void {
	if (section === activeSection) return;
	if (!hasUnsavedChanges) {
		activeSection = section;
		return;
	}
	pendingLeaveAction = { type: 'section', section };
}

export function requestDiscardChanges(onConfirm: () => void): void {
	if (!hasUnsavedChanges) {
		onConfirm();
		return;
	}
	pendingLeaveAction = { type: 'custom', onConfirm };
}

export function confirmPendingLeave(): void {
	const action = pendingLeaveAction;
	pendingLeaveAction = null;
	hasUnsavedChanges = false;
	if (!action) return;
	switch (action.type) {
		case 'close':
			isOpen = false;
			break;
		case 'section':
			activeSection = action.section;
			break;
		case 'custom':
			action.onConfirm();
			break;
	}
}

export function cancelPendingLeave(): void {
	pendingLeaveAction = null;
}
