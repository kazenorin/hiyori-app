import type { ModelMessage } from 'ai';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import { ls } from '#lib/localization/index.ts';
import { actWithNumberLabel, sceneWithNumberLabel } from '#lib/definitions/common-labels.ts';
import { generalInstructionsLoader, reliveContextTemplateLoader, reliveSystemPromptLoader, type PromptLoader } from '#lib/fs/prompts.ts';

export interface RelivePreviousActSummary {
	actNumber: number;
	summary: string;
}

export interface ReliveContextParams {
	message: UIMessage;
	quotedPassage?: string | null;
	worldContent: string;
	previousActSummaries: readonly RelivePreviousActSummary[];
	generalInstructions?: string | null;
}

export interface BuildReliveInitialMessagesParams extends ReliveContextParams {
	storyId?: string;
	storyName?: string;
}

export interface ReliveInitialMessages {
	systemPrompt: string;
	messages: ModelMessage[];
}

function buildSection(header: string, body: string): string {
	const text = body.trim();
	if (!text) return '';
	return `### ${header}\n\n${text}`;
}

function buildStorySoFar(entries: readonly RelivePreviousActSummary[]): string {
	return entries
		.filter((entry) => entry.summary.trim().length > 0)
		.map((entry) => `**${actWithNumberLabel(entry.actNumber)}:** ${entry.summary.trim()}`)
		.join('\n\n');
}

function buildSceneContext(params: ReliveContextParams): string {
	const sections: string[] = [];

	if (params.message.sceneNumber != null) {
		sections.push(sceneWithNumberLabel(params.message.sceneNumber));
	}

	const title = params.message.variables?.sceneTitle?.trim();
	if (title) sections.push(buildSection(ls('common.headers.sceneTitle'), title));

	const background = params.message.variables?.background?.trim();
	if (background) sections.push(buildSection(ls('common.headers.background'), background));

	// Same narrative rule as the chat transcript: the parsed body wins over the raw content.
	const narrative = params.message.variables?.narrativeBody?.trim() || params.message.content.trim();
	if (narrative) sections.push(buildSection(ls('common.headers.narrativeBody'), narrative));

	const cg = params.message.variables?.cg?.trim();
	if (cg) sections.push(buildSection(ls('common.headers.cg'), cg));

	const actSummary = params.message.actSummary?.trim();
	if (actSummary) sections.push(buildSection(ls('common.headers.actSummary'), actSummary));

	const storySoFar = buildStorySoFar(params.previousActSummaries);
	if (storySoFar) sections.push(buildSection(ls('common.headers.storySoFar'), storySoFar));

	const generalInstructions = params.generalInstructions?.trim();
	if (generalInstructions) {
		sections.push(buildSection(ls('relive.headers.generalInstructions'), generalInstructions));
	}

	const world = params.worldContent.trim();
	if (world) sections.push(buildSection(ls('common.headers.worldContent'), world));

	if (sections.length === 0) return '';
	return `## ${ls('relive.headers.sceneContext')}\n\n${sections.join('\n\n')}`;
}

function buildQuotedPassageBlock(quotedPassage: string | null | undefined): string {
	const text = quotedPassage?.trim() ?? '';
	if (!text) return '';
	const blockquote = text
		.split('\n')
		.map((line) => `> ${line}`)
		.join('\n');
	return `\n\n### ${ls('relive.headers.quotedPassage')}\n\n${blockquote}\n\n${ls('relive.descriptions.quotedPassage')}`;
}

export function fillReliveContext(template: string, params: ReliveContextParams): string {
	// Function replacements: a `$` sequence in the context is prose, not a replace substitution pattern.
	return template
		.replaceAll('{{sceneContext}}', () => buildSceneContext(params))
		.replaceAll('{{quotedPassage}}', () => buildQuotedPassageBlock(params.quotedPassage));
}

async function loadPrompt(loader: PromptLoader, storyId?: string, storyName?: string): Promise<string> {
	return storyId && storyName ? loader.loadByStory(storyId, storyName) : loader.loadDefault();
}

export async function buildReliveInitialMessages(params: BuildReliveInitialMessagesParams): Promise<ReliveInitialMessages> {
	const [systemPrompt, contextTemplate, generalInstructions] = await Promise.all([
		loadPrompt(reliveSystemPromptLoader, params.storyId, params.storyName),
		loadPrompt(reliveContextTemplateLoader, params.storyId, params.storyName),
		params.generalInstructions !== undefined
			? Promise.resolve(params.generalInstructions)
			: loadPrompt(generalInstructionsLoader, params.storyId, params.storyName),
	]);

	const content = fillReliveContext(contextTemplate, {
		message: params.message,
		quotedPassage: params.quotedPassage,
		worldContent: params.worldContent,
		previousActSummaries: params.previousActSummaries,
		generalInstructions,
	});

	return {
		systemPrompt,
		messages: [{ role: 'user', content }],
	};
}
