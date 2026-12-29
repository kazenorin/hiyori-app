import { streamChatResponse } from '#lib/ai/chat-stream.ts';
import { askContextTemplateLoader, askSystemPromptLoader } from '#lib/fs/prompts.ts';
import { getGameMasterProviderConfig } from '#lib/stores/settings.svelte.ts';
import { getActiveActLine, getActiveStory } from '#lib/stores/stories.svelte.ts';
import { buildAskTools } from '#lib/ai/tools/tools.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/ensure-world-file.ts';
import { traceActLineChain } from '#lib/db/acts.ts';
import { getActShortSummary } from '#lib/db/act-lines.ts';
import { isAbortError } from '#lib/utils/async.ts';
import { log } from '#lib/logging/logger.ts';
import { t } from '#lib/i18n/index.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { ToolSet } from 'ai';
import { buildAskHistory, fillAskContext } from './ask-context.ts';
import {
	appendAskUserMessage,
	commitAskAssistantMessage,
	getAskGeneration,
	getAskThread,
	setAskError,
	setAskStreamContent,
	setAskStreaming,
} from './ask-dialog-state.svelte.ts';

let abortController: AbortController | null = null;

export function abortAskStream(): void {
	abortController?.abort();
	abortController = null;
	setAskStreaming(false);
}

export async function sendAskQuestion(params: { message: UIMessage; excerpt: string; question: string; resend?: boolean }): Promise<void> {
	const { message, excerpt, question, resend } = params;
	const generation = getAskGeneration();
	const providerConfig = getGameMasterProviderConfig();
	if (!resend) appendAskUserMessage(question, message.sceneNumber);
	if (!providerConfig) {
		setAskError(t('chat.ask.error'));
		return;
	}

	setAskError(null);
	setAskStreaming(true);
	setAskStreamContent('');

	abortController?.abort();
	const controller = new AbortController();
	abortController = controller;

	const stale = () => generation !== getAskGeneration();
	try {
		const story = getActiveStory();
		const [systemPrompt, contextTemplate] = await Promise.all([
			story ? askSystemPromptLoader.loadByStory(story.id, story.name) : askSystemPromptLoader.loadDefault(),
			story ? askContextTemplateLoader.loadByStory(story.id, story.name) : askContextTemplateLoader.loadDefault(),
		]);
		if (stale()) return;

		let worldContent = '';
		if (story) {
			try {
				worldContent = await ensureWorldFile(story.id, story.name, controller.signal);
			} catch (err) {
				// World generation can fail for ordinary reasons (no provider, empty history); the answer must not die with it.
				if (err instanceof Error && isAbortError(err)) throw err;
				await log.warn('ask', `World document unavailable, answering without it: ${err}`);
			}
		}

		const actLine = getActiveActLine();
		const previousActSummaries: { actNumber: number; summary: string }[] = [];
		if (story && actLine) {
			try {
				const chain = await traceActLineChain(actLine.id);
				for (const ancestor of chain.slice(0, -1)) {
					const summary = await getActShortSummary(ancestor.actLineId);
					if (summary) previousActSummaries.push({ actNumber: ancestor.actNumber, summary });
				}
			} catch (err) {
				// Lineage lookups share the world document's rule: the answer degrades, it does not die.
				if (err instanceof Error && isAbortError(err)) throw err;
				await log.warn('ask', `Previous act summaries unavailable, answering without them: ${err}`);
			}
		}

		let tools: ToolSet | undefined;
		if (story && actLine) {
			try {
				tools = await buildAskTools(story.id, { id: actLine.id, actId: actLine.actId });
			} catch (err) {
				await log.warn('ask', `Tool building failed, answering without tools: ${err}`);
			}
		}
		if (stale()) return;

		const hiddenContext = fillAskContext(contextTemplate, { excerpt, message, worldContent, previousActSummaries });
		const accumulator = await streamChatResponse(
			systemPrompt,
			buildAskHistory(hiddenContext, getAskThread()),
			controller.signal,
			(state) => {
				if (!stale()) setAskStreamContent(state.content);
			},
			() => {},
			providerConfig,
			tools,
			[]
		);
		await accumulator.resultMetadata;
		if (abortController !== controller || stale()) return;
		const content = accumulator.state.content.trim();
		if (content) commitAskAssistantMessage(content);
	} catch (err) {
		if (abortController !== controller) return;
		if ((err instanceof Error && isAbortError(err)) || stale()) return;
		setAskError(t('chat.ask.error'));
	} finally {
		if (abortController === controller) {
			if (!stale()) setAskStreaming(false);
			abortController = null;
		}
	}
}
