import type { ModelMessage } from 'ai';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';
import type { PipelineContext } from '#lib/ai/pipeline/types.ts';
import { buildPhaseMessages } from '#lib/ai/pipeline/message-builder.ts';
import { resolveSharedSystemPrompt } from '#lib/definitions/pipeline-prompts.ts';
import { cgHeader, directorNotesHeader, resolveCommonHeaderPlaceholders, sectionFormat } from '#lib/definitions/common-headers.ts';
import { ls } from '#lib/localization/index.ts';
import { sceneWithNumberLabel } from '#lib/definitions/common-labels.ts';
import {
	characterNamingRulesLoader,
	generalInstructionsLoader,
	mainChatSystemPromptLoader,
	reliveRolePromptLoader,
	type PromptLoader,
} from '#lib/fs/prompts.ts';

export interface RelivePreviousActSummary {
	actNumber: number;
	summary: string;
}

export interface BuildReliveInitialMessagesParams {
	storyId?: string;
	storyName?: string;
	message: UIMessage;
	quotedPassage?: string | null;
	worldContent: string;
	actPlot?: string;
	previousActSummaries: readonly RelivePreviousActSummary[];
	summarizationPoint?: number;
	actSummaryAtSP?: string;
	scenesSections?: string[];
	characterProfiles?: string[];
	plotMode?: PlotMode;
	mainChatSystemPrompt?: string | null;
	generalInstructions?: string | null;
	hasPriorPlayerAction?: boolean;
	characterNamingRules?: string | null;
	directorNotes?: string;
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

export function resolveRelivePromptHeaders(text: string): string {
	return resolveCommonHeaderPlaceholders(text)
		.replaceAll('{{cgHeader}}', () => cgHeader())
		.replaceAll('{{originalSceneHeader}}', () => ls('relive.headers.originalScene'));
}

export function buildOriginalSceneSection(message: UIMessage): string {
	const sections: string[] = [];

	if (message.sceneNumber != null && message.sceneNumber > 0) {
		sections.push(sceneWithNumberLabel(message.sceneNumber));
	}

	const title = message.variables?.sceneTitle?.trim();
	if (title) sections.push(buildSection(ls('common.headers.sceneTitle'), title));

	const background = message.variables?.background?.trim();
	if (background) sections.push(buildSection(ls('common.headers.background'), background));

	const cg = message.variables?.cg?.trim();
	if (cg) sections.push(buildSection(ls('common.headers.cg'), cg));

	// Same narrative rule as the chat transcript: the parsed body wins over the raw content.
	const narrative = message.variables?.narrativeBody?.trim() || message.content.trim();
	if (narrative) sections.push(buildSection(ls('common.headers.narrativeBody'), narrative));

	if (sections.length === 0) return '';
	return `## ${ls('relive.headers.originalScene')}\n\n${sections.join('\n\n')}`;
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

export function fillReliveRolePrompt(
	template: string,
	quotedPassage?: string | null,
	hasPriorPlayerAction = false,
	characterNamingRules = ''
): string {
	const openingActionRule =
		hasPriorPlayerAction && !quotedPassage?.trim() ? resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')) : '';

	// Character naming rules may contain header placeholders, so substitute them before header resolution.
	// Function replacements: a `$` sequence in the quoted passage is prose, not a replace substitution pattern.
	return resolveRelivePromptHeaders(template.replaceAll('{{characterNamingRules}}', () => characterNamingRules.trim()))
		.replaceAll('{{openingActionRule}}', () => openingActionRule)
		.replaceAll('{{quotedPassage}}', () => buildQuotedPassageBlock(quotedPassage))
		.replace(/(?:\r?\n){3,}/g, '\n\n');
}

export function buildReliveTurnDirectorNoteMessage(note: string): string {
	const trimmed = note.trim();
	if (!trimmed) return '';
	return `${sectionFormat(directorNotesHeader())}${ls('relive.descriptions.turnDirectorNote')}\n\n${trimmed}`;
}

async function loadPrompt(loader: PromptLoader, storyId?: string, storyName?: string): Promise<string> {
	return storyId && storyName ? loader.loadByStory(storyId, storyName) : loader.loadDefault();
}

export async function buildReliveInitialMessages(params: BuildReliveInitialMessagesParams): Promise<ReliveInitialMessages> {
	const [mainChatSystemPrompt, generalInstructions, roleTemplate, characterNamingRules] = await Promise.all([
		params.mainChatSystemPrompt !== undefined
			? Promise.resolve(params.mainChatSystemPrompt ?? '')
			: loadPrompt(mainChatSystemPromptLoader, params.storyId, params.storyName),
		params.generalInstructions !== undefined
			? Promise.resolve(params.generalInstructions ?? '')
			: loadPrompt(generalInstructionsLoader, params.storyId, params.storyName),
		loadPrompt(reliveRolePromptLoader, params.storyId, params.storyName),
		params.characterNamingRules !== undefined
			? Promise.resolve(params.characterNamingRules ?? '')
			: loadPrompt(characterNamingRulesLoader, params.storyId, params.storyName),
	]);

	const systemPrompt = resolveSharedSystemPrompt({
		mainChatSystemPrompt,
		generalInstructions: generalInstructions ?? '',
	});

	const originalScene = buildOriginalSceneSection(params.message);
	const rolePrompt = fillReliveRolePrompt(roleTemplate, params.quotedPassage, params.hasPriorPlayerAction, characterNamingRules);
	const pipelineContext: PipelineContext = {
		worldContent: params.worldContent,
		actPlot: params.actPlot ?? '',
		previousActSummaries: [...params.previousActSummaries],
		summarizationPoint: params.summarizationPoint ?? 0,
		characterProfiles: params.characterProfiles ?? [],
		actSummaryAtSP: params.actSummaryAtSP ?? '',
		scenesSections: params.scenesSections ?? [],
		upcomingScenePlot: undefined,
		plotMode: params.plotMode ?? 'guidance',
		phaseEventStates: undefined,
	};

	const messages: ModelMessage[] = buildPhaseMessages(
		pipelineContext,
		originalScene ? [originalScene] : [],
		rolePrompt,
		params.directorNotes ?? ''
	).map((message) => ({ role: message.role, content: message.content }));

	return { systemPrompt, messages };
}
