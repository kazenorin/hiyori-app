import type { AskThreadEntry } from './ask-context.ts';

export type { AskThreadEntry };

let isOpen = $state(false);
let generation = $state(0);
let messageId = $state<string | null>(null);
let excerpt = $state('');
let thread = $state<AskThreadEntry[]>([]);
let isStreaming = $state(false);
let streamContent = $state('');
let error = $state<string | null>(null);

export function openAskDialog(id: string, selectedExcerpt: string): void {
	generation++;
	messageId = id;
	excerpt = selectedExcerpt;
	thread = [];
	isStreaming = false;
	streamContent = '';
	error = null;
	isOpen = true;
}

export function closeAskDialog(): void {
	generation++;
	isOpen = false;
	isStreaming = false;
	streamContent = '';
	error = null;
}

export function getAskDialogOpen(): boolean {
	return isOpen;
}

export function getAskDialogMessageId(): string | null {
	return messageId;
}

export function getAskDialogExcerpt(): string {
	return excerpt;
}

export function removeAskExcerpt(): void {
	excerpt = '';
}

export function getAskThread(): AskThreadEntry[] {
	return thread;
}

export function getAskStreaming(): boolean {
	return isStreaming;
}

export function getAskStreamContent(): string {
	return streamContent;
}

export function getAskError(): string | null {
	return error;
}

export function getAskGeneration(): number {
	return generation;
}

export function appendAskUserMessage(content: string): void {
	thread = [...thread, { role: 'user', content }];
}

export function setAskStreamContent(content: string): void {
	streamContent = content;
}

export function commitAskAssistantMessage(content: string): void {
	thread = [...thread, { role: 'assistant', content }];
	streamContent = '';
}

export function setAskStreaming(value: boolean): void {
	isStreaming = value;
}

export function setAskError(value: string | null): void {
	error = value;
}
