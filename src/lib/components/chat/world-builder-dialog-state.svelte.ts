export type WorldBuilderDialogSelection = 'phase' | 'requirements';

let isOpen = $state(false);
let messageId = $state<string | null>(null);
let selection = $state<WorldBuilderDialogSelection>('phase');

export function openWorldBuilderDialog(id: string, nextSelection: WorldBuilderDialogSelection): void {
	messageId = id;
	selection = nextSelection;
	isOpen = true;
}

export function closeWorldBuilderDialog(): void {
	isOpen = false;
}

export function getWorldBuilderDialogOpen(): boolean {
	return isOpen;
}

export function getWorldBuilderDialogMessageId(): string | null {
	return messageId;
}

export function getWorldBuilderDialogSelection(): WorldBuilderDialogSelection {
	return selection;
}

export function setWorldBuilderDialogSelection(next: WorldBuilderDialogSelection): void {
	selection = next;
}
