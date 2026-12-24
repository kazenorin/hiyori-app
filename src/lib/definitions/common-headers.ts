import { ls } from '#lib/localization/index.ts';

export const sceneTitleHeader = () => ls('common.headers.sceneTitle');
export const backgroundHeader = () => ls('common.headers.background');
export const narrativeBodyHeader = () => ls('common.headers.narrativeBody');
export const cgHeader = () => ls('common.headers.cg');
export const worldContentHeader = () => ls('common.headers.worldContent');
export const actPlotHeader = () => ls('common.headers.actPlot');
export const actSummaryHeader = () => ls('common.headers.actSummary');
export const currentSceneHeader = () => ls('common.headers.currentScene');
export const interviewTranscriptHeader = () => ls('common.headers.interviewTranscript');
export const playerPreferencesHeader = () => ls('common.headers.playerPreferences');
export const playerResponseHeader = () => ls('common.headers.playerResponse');
export const writerOutputTemplateHeader = () => ls('common.headers.writerOutputTemplate');
export const writerOutputHeader = () => ls('common.headers.writerOutput');
export const reviewerOutputHeader = () => ls('common.headers.reviewerOutput');
export const reviewerFeedbackHeader = () => ls('common.headers.reviewerFeedback');
export const editorOutputHeader = () => ls('common.headers.editorOutput');
export const gameMasterOutputHeader = () => ls('common.headers.gameMasterOutput');
export const previousActSummaryHeader = () => ls('common.headers.previousActSummary');
export const actSummaryForScenesHeader = (summarizedScenes: number | string) =>
	ls('common.headers.actSummaryForScenes', { summarizedScenes });
export const previousNarrativeBodyHeader = (completedScenes: number | string) =>
	ls('common.headers.previousNarrativeBody', { completedScenes });
export const activePlotThreadsHeader = () => ls('common.headers.activePlotThreads');
export const decisionContextHeader = () => ls('common.headers.decisionContext');
export const decisionsHeader = () => ls('common.headers.decisions');
export const turnOfEventsHeader = () => ls('common.headers.turnOfEvents');
export const summaryHeader = () => ls('common.headers.summary');
export const templateHeader = () => ls('common.headers.template');
export const directorNotesHeader = () => ls('common.headers.directorNotes');
export const otherDirectorNotesHeader = () => ls('common.headers.otherDirectorNotes');
export const actPhasesHeader = () => ls('common.headers.actPhases');
export const storySoFarHeader = () => ls('common.headers.storySoFar');
export const characterProfilesHeader = () => ls('common.headers.characterProfiles');
export const currentCharacterProfilesHeader = () => ls('common.headers.currentCharacterProfiles');
export const actInformationHeader = () => ls('common.headers.actInformation');
export const charactersHeader = () => ls('common.headers.characters');
export const characterHeader = () => ls('common.headers.character');
export const actDescriptionHeader = () => ls('common.headers.actDescription');
export const targetWordCountPerSceneHeader = () => ls('common.headers.targetWordCountPerScene');
export const requirementsHeader = () => ls('common.headers.requirements');
export const scenesHeader = () => ls('common.headers.scenes');
export const upcomingScenePlotHeader = () => ls('common.headers.upcomingScenePlot');

const STATIC_HEADER_PLACEHOLDERS: Record<string, () => string> = {
	worldContentHeader,
	storySoFarHeader,
	actPlotHeader,
	actSummaryHeader,
	characterProfilesHeader,
	playerResponseHeader,
	sceneTitleHeader,
	backgroundHeader,
	narrativeBodyHeader,
	turnOfEventsHeader,
	scenesHeader,
	upcomingScenePlotHeader,
	editorOutputHeader,
	writerOutputHeader,
	reviewerOutputHeader,
	directorNotesHeader,
};

/** Resolve parameterless main-context header placeholders in a prompt or locale string. */
export function resolveCommonHeaderPlaceholders(text: string): string {
	return Object.entries(STATIC_HEADER_PLACEHOLDERS).reduce(
		(resolved, [placeholder, getHeader]) => resolved.replaceAll(`{{${placeholder}}}`, getHeader()),
		text
	);
}

/** Resolve a locale-string prompt that references main-context headers. */
export function lsWithHeaderPlaceholders(key: string, params?: Record<string, string | number>): string {
	return resolveCommonHeaderPlaceholders(ls(key, params));
}

export function sectionFormat(text: string, headerLevel: number = 2): string {
	return `${'#'.repeat(headerLevel)} ${text}\n\n`;
}
