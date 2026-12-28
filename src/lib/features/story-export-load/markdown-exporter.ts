import { getStory } from '#lib/db/stories.ts';
import { getAct, getActsForStory, traceActLineChain, type Act } from '#lib/db/acts.ts';
import { getActLine, getActLinesForAct, getActLinesForStory, getMessagesForLine, type ActLineMeta } from '#lib/db/act-lines.ts';
import type { Message } from '#lib/db/messages.ts';
import { downloadExport, type DownloadExportOptions } from '#lib/db/data-portability.ts';
import { hasTemplateMetadata } from '#lib/ai/template-renderer.ts';
import { resolveLocaleStringsForStory, type LocaleStringLookup } from '#lib/localization/index.ts';
import { canonicalName } from '#lib/fs/story-folders.ts';

const MARKDOWN_DOWNLOAD_OPTIONS: DownloadExportOptions = {
	filterName: 'Markdown',
	extensions: ['md'],
	mimeType: 'text/markdown;charset=utf-8',
};

function formatBlockquote(label: string, text: string): string {
	const lines = text.split(/\r?\n/);
	if (lines.length === 1) return `> **${label}:** ${lines[0]}`;
	return `> **${label}:**\n${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}`;
}

export function formatMessageAsMarkdown(message: Message, lookup: LocaleStringLookup, sceneHeadingLevel = 2): string | null {
	if (message.role === 'user') {
		const trimmed = message.content.trim();
		if (!trimmed) return null;
		return formatBlockquote(lookup('common.labels.player'), trimmed);
	}

	const variables = message.variables;
	if (variables && hasTemplateMetadata(variables)) {
		const parts: string[] = [];
		const title = variables.sceneTitle!.trim();
		const heading = '#'.repeat(sceneHeadingLevel);
		if (message.sceneNumber != null) {
			parts.push(`${heading} ${lookup('common.labels.sceneWithNumber', { sceneNumber: message.sceneNumber })}: ${title}`);
		} else {
			parts.push(`${heading} ${title}`);
		}

		const background = variables.background?.trim();
		if (background) {
			parts.push(formatBlockquote(lookup('common.headers.background'), background));
		}

		const narrativeBody = variables.narrativeBody?.trim();
		if (narrativeBody) {
			parts.push(narrativeBody);
		}

		const cg = variables.cg?.trim();
		if (cg) {
			parts.push(`**[${lookup('common.headers.cg')}:** ${cg} **]**`);
		}

		return parts.join('\n\n');
	}

	const trimmed = message.content.trim();
	if (!trimmed) return null;
	return trimmed;
}

function formatActHeading(act: Act, lookup: LocaleStringLookup): string {
	const actLabel = lookup('common.labels.actWithNumber', { actNumber: act.actNumber });
	const name = act.name.trim();
	return name ? `${actLabel}: ${name}` : actLabel;
}

function formatMessages(messages: Message[], lookup: LocaleStringLookup, sceneHeadingLevel: number): string[] {
	const result: string[] = [];
	for (const message of messages) {
		const formatted = formatMessageAsMarkdown(message, lookup, sceneHeadingLevel);
		if (formatted !== null) result.push(formatted);
	}
	return result;
}

async function buildActSection(act: Act, line: ActLineMeta, lookup: LocaleStringLookup): Promise<string> {
	const parts: string[] = [`## ${formatActHeading(act, lookup)}`];
	const messages = await getMessagesForLine(line.id);
	parts.push(...formatMessages(messages, lookup, 3));

	return parts.join('\n\n');
}

function buildDocument(storyName: string, actSections: string[]): string {
	const heading = `# ${storyName}`;
	if (actSections.length === 0) return `${heading}\n`;
	return `${heading}\n\n${actSections.join('\n\n---\n\n')}\n`;
}

async function downloadMarkdown(content: string, filename: string): Promise<boolean> {
	return await downloadExport(new TextEncoder().encode(content), filename, MARKDOWN_DOWNLOAD_OPTIONS);
}

function safeStoryFilename(storyId: string, storyName: string): string {
	return canonicalName(storyName) || `story-${storyId.slice(0, 8)}`;
}

function safeActFilename(act: Act, lookup: LocaleStringLookup): string {
	return canonicalName(formatActHeading(act, lookup)) || `act-${act.actNumber}`;
}

export async function buildActLineMarkdown(actLineId: string): Promise<{ content: string; filename: string }> {
	const actLine = await getActLine(actLineId);
	if (!actLine) throw new Error('Act line not found');
	const act = await getAct(actLine.actId);
	if (!act) throw new Error('Act not found');
	const story = await getStory(act.storyId);
	if (!story) throw new Error('Story not found');

	const allLines = await getActLinesForAct(act.id);
	const lookup = await resolveLocaleStringsForStory(story.locale, story.id, story.name);
	const section = await buildActSection(act, actLine, lookup);

	const safeStoryName = safeStoryFilename(story.id, story.name);
	const safeActHeading = safeActFilename(act, lookup);
	const safeLineName = canonicalName(actLine.name);
	const filename =
		allLines.length > 1 && safeLineName
			? `${safeStoryName} - ${safeActHeading} - ${safeLineName}.md`
			: `${safeStoryName} - ${safeActHeading}.md`;
	return {
		content: buildDocument(story.name, [section]),
		filename,
	};
}

export async function buildLineageMarkdown(storyId: string, leafActLineId: string): Promise<{ content: string; filename: string }> {
	const story = await getStory(storyId);
	if (!story) throw new Error('Story not found');

	const chain = await traceActLineChain(leafActLineId);
	const acts = await getActsForStory(storyId);
	const lines = await getActLinesForStory(storyId);
	const actById = new Map(acts.map((act) => [act.id, act]));
	const lineById = new Map(lines.map((line) => [line.id, line]));

	const chainEntries: { act: Act; line: ActLineMeta }[] = [];
	const seenActs = new Set<string>();
	for (const entry of chain) {
		const line = lineById.get(entry.actLineId);
		if (!line) continue;
		const act = actById.get(line.actId);
		if (!act || seenActs.has(act.id)) continue;
		seenActs.add(act.id);
		chainEntries.push({ act, line });
	}
	chainEntries.sort((a, b) => a.act.actNumber - b.act.actNumber);

	const lookup = await resolveLocaleStringsForStory(story.locale, story.id, story.name);
	const sections: string[] = [];
	for (const { act, line } of chainEntries) {
		sections.push(await buildActSection(act, line, lookup));
	}

	const safeStoryName = safeStoryFilename(story.id, story.name);
	const leafLine = lineById.get(leafActLineId);
	const safeLeafName = leafLine ? canonicalName(leafLine.name) : '';
	const hasForks = lines.length > chainEntries.length;
	return {
		content: buildDocument(story.name, sections),
		filename: `${safeStoryName}${hasForks && safeLeafName ? ` - ${safeLeafName}` : ''}.md`,
	};
}

export async function exportActLineAsMarkdown(actLineId: string): Promise<boolean> {
	const { content, filename } = await buildActLineMarkdown(actLineId);
	return await downloadMarkdown(content, filename);
}

export async function exportLineageAsMarkdown(storyId: string, leafActLineId: string): Promise<boolean> {
	const { content, filename } = await buildLineageMarkdown(storyId, leafActLineId);
	return await downloadMarkdown(content, filename);
}
