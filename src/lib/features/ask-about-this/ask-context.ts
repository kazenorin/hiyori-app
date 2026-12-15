import type { MessageBase } from '#lib/db/messages.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import { ls } from '#lib/localization/index.ts';
import { actWithNumberLabel } from '#lib/definitions/common-labels.ts';

export interface AskThreadEntry {
	role: 'user' | 'assistant';
	content: string;
}

export interface AskContextParams {
	excerpt: string;
	message: UIMessage;
	worldContent: string;
	previousActSummaries: { actNumber: number; summary: string }[];
}

function sceneLabelLine(message: UIMessage): string | null {
	if (message.sceneNumber == null) return null;
	const label = ls('common.labels.sceneWithNumber', { sceneNumber: message.sceneNumber });
	const title = message.variables?.sceneTitle;
	return title ? `${label} — ${title}` : label;
}

function buildStorySoFar(entries: { actNumber: number; summary: string }[]): string {
	return entries
		.filter((entry) => entry.summary.trim().length > 0)
		.map((entry) => `**${actWithNumberLabel(entry.actNumber)}:** ${entry.summary}`)
		.join('\n\n');
}

function buildSceneContext(params: AskContextParams): string {
	const sections: string[] = [];
	const label = sceneLabelLine(params.message);
	if (label) sections.push(label);
	// Same narrative rule as the chat transcript: the parsed body wins over the raw content.
	const narrative = params.message.variables?.narrativeBody?.trim() || params.message.content;
	if (narrative) sections.push(narrative);
	if (params.message.actSummary) sections.push(`### ${ls('common.headers.actSummary')}\n\n${params.message.actSummary}`);
	const storySoFar = buildStorySoFar(params.previousActSummaries);
	if (storySoFar) sections.push(`### ${ls('common.headers.storySoFar')}\n\n${storySoFar}`);
	const world = params.worldContent.trim();
	if (world) sections.push(`### ${ls('common.headers.worldContent')}\n\n${world}`);
	if (sections.length === 0) return '';
	return `## ${ls('ask.headers.sceneContext')}\n\n${sections.join('\n\n')}`;
}

function buildExcerptBlock(excerpt: string): string {
	const text = excerpt.trim();
	if (!text) return '';
	const blockquote = text
		.split('\n')
		.map((line) => `> ${line}`)
		.join('\n');
	return `\n\n${ls('ask.headers.quotedExcerpt')}\n\n${blockquote}`;
}

export function fillAskContext(template: string, params: AskContextParams): string {
	// Function replacements: a `$` sequence in the context is prose, not a replace substitution pattern.
	return template
		.replace('{{excerpt}}', () => buildExcerptBlock(params.excerpt))
		.replace('{{sceneContext}}', () => buildSceneContext(params));
}

export function buildAskHistory(hiddenContext: string, thread: AskThreadEntry[]): MessageBase[] {
	return [{ role: 'user', content: hiddenContext }, ...thread.map((entry) => ({ role: entry.role, content: entry.content }))];
}
