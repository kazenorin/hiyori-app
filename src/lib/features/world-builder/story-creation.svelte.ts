import {
	getActiveActLineId,
	getActiveAct,
	createStoryFromWorldBuilder,
	setActPlotGenerationPhase,
	getActiveStory,
} from '#lib/stores/stories.svelte.ts';
import { settings } from '#lib/stores/settings.svelte.ts';
import {
	getStoryName,
	setStoryName,
	getStoryLocale,
	setStoryLocale,
	getWorldContent as getWorldBuilderContent,
	getReadyToCreate,
	enterActPlotInterviewMode,
	removeLastInterviewAssistantMessage,
	exitWorldBuilderMode,
	getMessages as getWorldBuilderMessages,
	requestStart,
	getSelectedTemplateId,
	getRequirementsBlock,
	waitForRequirementsOperations,
	type NewActInterviewContext,
} from '#lib/features/world-builder/world-builder.svelte.ts';
import { formatRequirementsBlockFromLines } from '#lib/definitions/requirements.ts';
import { loadActLineMessages, sendInitialNarration } from '#lib/ai/chat.svelte.ts';
import { resolveStoryFolder } from '#lib/fs/story-folders.ts';
import { updateWorldCard, ensureWorldFile } from '#lib/ai/world-generator/index.ts';
import {
	ensureActPlot,
	backupActPlot,
	restoreActPlotBackup,
	type ActPlotBackupResult,
} from '#lib/ai/act-plot/index.ts';
import { getActLine, getPrecedingActSummary, getPremisesMessages, getMessagesForLine, getEndingType } from '#lib/db/act-lines.ts';
import { getAct, getActByActLineId } from '#lib/db/acts.ts';
import { ensureActCard } from '#lib/features/act-card-generator/index.ts';
import { generateTurnOfEvents } from '#lib/features/turn-of-events-generator/index.ts';
import { updateMessageFields, type Message } from '#lib/db/messages.ts';
import { type GameDataRegenerationContext, regenerateGameData } from '#lib/ai/game-data-regenerator.ts';
import { emptyVariables, type NarrativeVariables } from '#lib/ai/narrative-types.ts';
import { log } from '#lib/logging/logger.ts';
import { t } from '#lib/i18n/index.ts';
import type { Story } from '#lib/db/stories.ts';

let isCreatingStory = $state(false);
let createStoryError = $state<string | null>(null);
let storyCreated = $state(false);

export function getIsCreatingStory(): boolean {
	return isCreatingStory;
}

export function getCreateStoryError(): string | null {
	return createStoryError;
}

export function setError(error: string | null): void {
	createStoryError = error;
}

export function cancelCreateStoryOptions(): void {
	createStoryError = null;
	storyCreated = false;
}

/**
 * Start button handler: validates the user-typed name, persists it to the
 * world-builder module, runs the silent compile turn, then on success the
 * two-option panel becomes available (gated by `getReadyToCreate()`).
 * On failure, surfaces the error from the world-builder module.
 */
export async function handleStartFromWorldBuilder(name: string, locale: string): Promise<void> {
	const trimmed = name.trim();
	if (!trimmed) return;
	setStoryName(trimmed);
	setStoryLocale(locale);
	await requestStart();
	if (!getReadyToCreate() && !createStoryError) {
		createStoryError = t('errors.failedToCreateStory');
	}
}

async function ensureStoryCreated(): Promise<boolean> {
	await waitForRequirementsOperations();
	const name = getStoryName();
	const worldContent = getWorldBuilderContent();
	if (!name || !worldContent) return false;

	if (!storyCreated) {
		const requirementsBlock = formatRequirementsBlockFromLines(getRequirementsBlock());
		await createStoryFromWorldBuilder(
			name,
			worldContent,
			getStoryLocale() || settings.locale || 'en',
			getSelectedTemplateId(),
			requirementsBlock
		);
		storyCreated = true;
	}
	return true;
}

function getActLineAndStory(): { actLineId: string; story: Story } | null {
	const actLineId = getActiveActLineId();
	const story = getActiveStory();

	if (!actLineId || !story) {
		createStoryError = t('errors.storyCreationFailed');
		return null;
	}
	return { actLineId, story };
}

export async function handleCreateStoryImmediate(actNumber: number = 1): Promise<void> {
	isCreatingStory = true;
	createStoryError = null;

	const storyCreatedResult = await ensureStoryCreated();
	const worldContent = getWorldBuilderContent();
	const refs = getActLineAndStory();

	if (!storyCreatedResult || !worldContent || !refs) {
		createStoryError = t('errors.missingRequiredContents');
		isCreatingStory = false;
		return;
	}

	const actLine = await getActLine(refs.actLineId);
	if (!actLine) {
		createStoryError = t('errors.storyCreationFailed');
		return;
	}

	try {
		await ensureActPlot({
			worldContent,
			story: refs.story,
			actNumber,
			actLine,
			isResumeGame: false,
			onPhaseChange: setActPlotGenerationPhase,
			onGenerationComplete: () => setActPlotGenerationPhase(null),
		});
	} catch (err) {
		createStoryError = err instanceof Error ? err.message : t('errors.failedToCreateStory');
	} finally {
		setActPlotGenerationPhase(null);
		isCreatingStory = false;
	}

	exitWorldBuilderMode();
	await sendInitialNarration(refs.actLineId).then(() => log.debug('story-creation', 'initial narration sent'));
}

export async function handleCreateActPlotInterview(): Promise<void> {
	isCreatingStory = true;
	createStoryError = null;

	try {
		if (!(await ensureStoryCreated())) return;

		const refs = getActLineAndStory();
		if (!refs) {
			isCreatingStory = false;
			return;
		}

		const worldContent = getWorldBuilderContent();
		if (!worldContent) {
			createStoryError = t('errors.worldContentNotAvailable');
			isCreatingStory = false;
			return;
		}
		await enterActPlotInterviewMode({
			actLineId: refs.actLineId,
			worldContent,
			story: refs.story,
		});
	} catch (err) {
		createStoryError = err instanceof Error ? err.message : t('errors.failedToStartInterview');
	} finally {
		isCreatingStory = false;
	}
}

async function loadActCardContentForPrecedingLine(refs: { actLineId: string; story: Story }): Promise<string> {
	const actLine = await getActLine(refs.actLineId);
	if (!actLine) return '';
	const newAct = await getAct(actLine.actId);
	if (!newAct?.continuesFromActLineId) {
		return (await getPrecedingActSummary(refs.actLineId)) ?? '';
	}
	const precedingActLineId = newAct.continuesFromActLineId;
	const precedingActLine = await getActLine(precedingActLineId);
	if (!precedingActLine) {
		return (await getPrecedingActSummary(refs.actLineId)) ?? '';
	}
	const precedingAct = await getAct(precedingActLine.actId);
	const precedingActNumber = precedingAct?.actNumber ?? 1;
	const result = await ensureActCard({
		storyId: refs.story.id,
		storyName: refs.story.name,
		actLineId: precedingActLineId,
		actLine: precedingActLine,
		actNumber: precedingActNumber,
	});
	return result.content;
}

export async function handleStartGameAfterInterview(
	isGameResumeMode: boolean,
	updateWorld: boolean = false,
	useDetailedContext: boolean = false
): Promise<void> {
	const refs = getActLineAndStory();
	if (!refs) return;
	const resolvedActNumber = getActiveAct()?.actNumber ?? 1;
	createStoryError = null;
	const actLine = await getActLine(refs.actLineId);
	if (!actLine) {
		createStoryError = t('errors.storyCreationFailed');
		return;
	}

	isCreatingStory = true;
	try {
		await removeLastInterviewAssistantMessage();

		let worldContent = getWorldBuilderContent();
		if (worldContent) {
			if (updateWorld) {
				const folderName = await resolveStoryFolder(refs.story.id, refs.story.name);
				const actSummary = useDetailedContext
					? await loadActCardContentForPrecedingLine(refs)
					: await getPrecedingActSummary(refs.actLineId);
				const transcript = await getPremisesMessages(refs.actLineId);
				const transcriptMessages = transcript
					.filter((m) => m.role === 'user' || m.role === 'assistant')
					.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

				worldContent = await updateWorldCard({
					folderName,
					currentWorldContent: worldContent,
					actSummary: actSummary ?? '',
					interviewTranscript: transcriptMessages,
				});
			}

			let forkedMessage: Message | undefined = undefined;
			if (isGameResumeMode) {
				forkedMessage = await enrichForkedMessageWithTurnOfEvents(refs.actLineId, refs.story.id, refs.story.name);
			}

			const actPlotContent = await ensureActPlot({
				worldContent: worldContent ?? undefined,
				story: refs.story,
				actNumber: resolvedActNumber,
				actLine,
				isResumeGame: isGameResumeMode,
				useDetailedContext,
				onPhaseChange: setActPlotGenerationPhase,
				onGenerationComplete: () => setActPlotGenerationPhase(null),
			});

			if (forkedMessage) {
				const narrativeVariables = forkedMessage.variables ?? emptyVariables();
				try {
					await regenerateGameDataForForkedMessage(forkedMessage.id, narrativeVariables, {
						story: refs.story,
						actLine,
						actNumber: resolvedActNumber,
						worldContent: worldContent ?? '',
						actPlot: actPlotContent,
						sceneNumber: forkedMessage.sceneNumber ?? 1,
						editorOutput: forkedMessage.content,
					});
				} catch (err) {
					await log.error(
						'story-creation',
						'Failed to regenerate game data for the forked scene; dropping the cloned game data so it can be retried on load',
						err
					);
					// Drop the cloned game data so the load-time metadata backfill can regenerate it with the full context.
					await updateMessageFields(forkedMessage.id, {
						variables: JSON.stringify({ ...narrativeVariables, gameData: null }),
					});
				}
			}

			exitWorldBuilderMode();

			if (isGameResumeMode) {
				await loadActLineMessages(refs.actLineId);
			} else {
				sendInitialNarration(refs.actLineId).then(() => log.debug('story-creation', 'initial narration sent'));
			}
		} else {
			createStoryError = t('errors.worldContentNotAvailable');
		}
	} catch (err) {
		createStoryError = err instanceof Error ? err.message : t('errors.failedToStartGame');
	} finally {
		setActPlotGenerationPhase(null);
		isCreatingStory = false;
	}
}

async function enrichForkedMessageWithTurnOfEvents(actLineId: string, storyId: string, storyName: string): Promise<Message | undefined> {
	const lineMessages = await getMessagesForLine(actLineId);
	const lastAssistant = lineMessages.findLast((m) => m.role === 'assistant');
	if (!lastAssistant || !lastAssistant.variables?.narrativeBody) return undefined;

	const interviewMessages = getWorldBuilderMessages();
	if (interviewMessages.length === 0) return undefined;

	const turnOfEventsText = await generateTurnOfEvents({
		storyId,
		storyName,
		actSummary: lastAssistant.actSummary ?? '',
		narrativeBody: lastAssistant.variables.narrativeBody,
		sceneNumber: lastAssistant.sceneNumber ?? 1,
		sceneTitle: lastAssistant.variables.sceneTitle ?? '',
		interviewMessages: interviewMessages.filter((m) => m.role === 'user' || m.role === 'assistant'),
	});

	const enrichedVariables: NarrativeVariables = {
		...lastAssistant.variables,
		turnOfEvents: turnOfEventsText,
	};

	await updateMessageFields(lastAssistant.id, {
		variables: JSON.stringify(enrichedVariables),
	});
	return {
		...lastAssistant,
		variables: enrichedVariables,
	};
}

async function regenerateGameDataForForkedMessage(
	messageId: string,
	narrativeVariables: NarrativeVariables,
	ctx: GameDataRegenerationContext
): Promise<void> {
	const regeneratedGameData = await regenerateGameData(ctx);
	if (regeneratedGameData) {
		const updatedVariables: NarrativeVariables = {
			...narrativeVariables,
			gameData: regeneratedGameData,
		};
		await updateMessageFields(messageId, {
			variables: JSON.stringify(updatedVariables),
		});
	}
}

/**
 * Reconstruct `NewActInterviewContext` for an Act 2+ act line from persisted DB state.
 * Walks back to the parent act line via `acts.continues_from_act_line_id`, reads the
 * recorded ending event on the *parent* line, and the preceding act summary.
 * Returns `null` (fail-loud) when the parent line or ending event is missing —
 * entering a next-act interview without these would mislead the LLM.
 */
async function reconstructNewActContext(actLineId: string): Promise<NewActInterviewContext | null> {
	const newAct = await getActByActLineId(actLineId);
	const parentActLineId = newAct?.continuesFromActLineId ?? null;
	if (!parentActLineId) return null;
	const endingType = await getEndingType(parentActLineId);
	if (!endingType) return null;
	const actSummary = (await getPrecedingActSummary(actLineId)) ?? '';
	return { endingType, actSummary };
}

/**
 * "Start Game" handler invoked from the empty-chat state (no messages, World Builder
 * not active). Loads the world doc from disk, ensures the act-plot file exists
 * (generating if missing), then kicks off the first narration. Works uniformly for
 * Act 1 (world doc only) and Act 2+ (uses premises + preceding summary if available).
 */
export async function handleStartGameFromEmptyChat(actLineId: string): Promise<void> {
	const refs = getActLineAndStory();
	if (!refs) return;
	const actNumber = getActiveAct()?.actNumber ?? 1;
	const actLine = await getActLine(actLineId);
	if (!actLine) {
		createStoryError = t('errors.storyCreationFailed');
		return;
	}
	isCreatingStory = true;
	createStoryError = null;
	try {
		const worldContent = await ensureWorldFile(refs.story.id, refs.story.name);
		await ensureActPlot({
			worldContent,
			story: refs.story,
			actNumber,
			actLine,
			isResumeGame: false,
			onPhaseChange: setActPlotGenerationPhase,
			onGenerationComplete: () => setActPlotGenerationPhase(null),
		});
		await sendInitialNarration(actLineId).then(() => log.debug('story-creation', 'initial narration sent from empty chat'));
	} catch (err) {
		createStoryError = err instanceof Error ? err.message : t('errors.failedToStartGame');
	} finally {
		setActPlotGenerationPhase(null);
		isCreatingStory = false;
	}
}

/**
 * "Discuss about the plot" handler invoked from the empty-chat state.
 * If `act-plot.md` already exists for the act line, backs it up to a timestamped
 * filename first (and restores the backup if entering the interview fails).
 * Enters the act-plot interview mode with `resumeFromPremises: true` — any
 * previously persisted `act_line_premises` transcript is loaded as the visible
 * history (no fresh opening); if no premises exist, a fresh opening is streamed.
 * For Act 2+ act lines, faithfully reconstructs `NewActInterviewContext` (ending type
 * + preceding act summary) from persisted state. Fail-loud if reconstruction fails
 * (cannot safely proceed without prior-act context).
 */
export async function handleDiscussPlotFromEmptyChat(actLineId: string): Promise<void> {
	if (isCreatingStory) return;
	const refs = getActLineAndStory();
	if (!refs) return;

	isCreatingStory = true;
	createStoryError = null;
	let backup: ActPlotBackupResult | null = null;
	let enteringInterview = false;

	try {
		const actNumber = getActiveAct()?.actNumber ?? 1;
		const actLine = await getActLine(actLineId);
		if (!actLine) {
			createStoryError = t('errors.storyCreationFailed');
			return;
		}

		const newActContext = actNumber > 1 ? await reconstructNewActContext(actLineId) : undefined;
		if (actNumber > 1 && !newActContext) {
			createStoryError = t('errors.failedToResumeNextActInterview');
			return;
		}

		const worldContent = await ensureWorldFile(refs.story.id, refs.story.name);
		backup = await backupActPlot(refs.story, actLine, actNumber);

		enteringInterview = true;
		await enterActPlotInterviewMode({
			actLineId,
			worldContent,
			story: refs.story,
			newActContext: newActContext ?? undefined,
			resumeFromPremises: true,
		});
	} catch (err) {
		if (backup) await restoreActPlotBackup(backup);
		if (enteringInterview) exitWorldBuilderMode();
		createStoryError = err instanceof Error ? err.message : t('errors.failedToStartInterview');
	} finally {
		isCreatingStory = false;
	}
}
