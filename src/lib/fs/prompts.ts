import { LocalizedPromptFile, registerDefaults, SUPPORTED_LOCALES } from './prompt-loader';
import type { SupportedLocale } from './prompt-loader';
import { registerBundledContent } from './config-manifest';

const promptDefaults: Record<SupportedLocale, Record<string, string>> = {
	en: import.meta.glob('./en/prompts/**/*.md', {
		eager: true,
		query: '?raw',
		import: 'default' as const,
	}) as Record<string, string>,
	'zh-Hant-HK': import.meta.glob('./zh-Hant-HK/prompts/**/*.md', {
		eager: true,
		query: '?raw',
		import: 'default' as const,
	}) as Record<string, string>,
};

for (const locale of SUPPORTED_LOCALES) {
	for (const [globKey, content] of Object.entries(promptDefaults[locale])) {
		const normalizedKey = globKey.replace(/^\.\//, '');
		const relFromPrompts = normalizedKey.replace(/^.*?prompts\//, '');
		const configPath = `${locale}/prompt-templates/${relFromPrompts}`;
		registerBundledContent(configPath, content);
	}
}

export interface PromptLoader {
	loadByStory: (storyId: string, storyName: string) => Promise<string>;
	loadDefault: () => Promise<string>;
}

function createLoader(path: string): PromptLoader {
	const file = new LocalizedPromptFile(promptDefaults, path);
	const loader: PromptLoader = {
		loadByStory: (storyId, storyName) => file.loadForStory(storyId, storyName),
		loadDefault: () => file.load(),
	};
	registerDefaults([file]);
	return loader;
}

// === Writer pipeline ===

export const writerOutputTemplateLoader = createLoader('writer/writer-output-template.md');
export const writerRoleLoader = createLoader('writer/writer-role.md');
export const guidanceWriterExtractionPromptLoader = createLoader('writer/guidance-writer-extraction-prompt.md');
export const phaseEventWriterExtractionPromptLoader = createLoader('writer/phase-event-writer-extraction-prompt.md');
export const epilogueWriterExtractionPromptLoader = createLoader('writer/epilogue-writer-extraction-prompt.md');
export const reliveReconciliationPromptLoader = createLoader('writer/relive-reconciliation-prompt.md');

// === Review pipeline ===

export const reviewerExtractionPromptLoader = createLoader('reviewer/reviewer-prompt.md');
export const quickReviewerExtractionPromptLoader = createLoader('reviewer/quick-reviewer-prompt.md');

// === Editor pipeline ===

export const editorExtractionPromptLoader = createLoader('editor/editor-prompt.md');

// === Plot planner ===

export const guidancePlotPlannerExtractionPromptLoader = createLoader('plot-planner/guidance-plot-planner-prompt.md');
export const phaseEventPlotPlannerExtractionPromptLoader = createLoader('plot-planner/phase-event-plot-planner-prompt.md');

// === Game master ===

export const guidanceGameMasterExtractionPromptLoader = createLoader('game-master/guidance-game-master-extraction-prompt.md');
export const phaseEventGameMasterExtractionPromptLoader = createLoader('game-master/phase-event-game-master-extraction-prompt.md');

// === Summarizer ===

export const summarizerPromptLoader = createLoader('summarizer/summarizer-prompt.md');
export const summarizerIncrementalPromptLoader = createLoader('summarizer/summarizer-incremental-prompt.md');
export const characterProfileCompressorPromptLoader = createLoader('summarizer/character-profile-compressor.md');

// === General instructions ===

export const generalInstructionsLoader = createLoader('general-instructions.md');
export const mainChatSystemPromptLoader = createLoader('main-chat-system-prompt.md');

// === World builder ===

export const worldPreTemplateDiscoveryLoader = createLoader('world/world-pre-template-discovery.md');
export const highFantasyTemplateLoader = createLoader('world/world-template-high-fantasy.md');
export const modernSliceOfLifeTemplateLoader = createLoader('world/world-template-modern-slice-of-life.md');
export const sciFiTemplateLoader = createLoader('world/world-template-sci-fi.md');
export const urbanFantasyTemplateLoader = createLoader('world/world-template-urban-fantasy.md');
export const worldBuilderSystemPromptLoader = createLoader('world/world-builder-system-prompt.md');

// === Ask about this ===

export const askSystemPromptLoader = createLoader('ask/ask-system-prompt.md');
export const askContextTemplateLoader = createLoader('ask/ask-context-template.md');

// === Scene relive ===

export const reliveRolePromptLoader = createLoader('relive/relive-role-prompt.md');
export const reliveFullSceneTaskPromptLoader = createLoader('relive/relive-full-scene-task-prompt.md');
export const reliveQuotedPassageTaskPromptLoader = createLoader('relive/relive-quoted-passage-task-prompt.md');
export const reliveCompilePromptLoader = createLoader('relive/relive-compile-prompt.md');

// === Act plot ===

export const guidanceActPlotTemplateLoader = createLoader('act/guidance-act-plot-template.md');
export const phaseEventActPlotTemplateLoader = createLoader('act/phase-event-act-plot-template.md');
export const guidanceActPlotGenerationPromptLoader = createLoader('act/guidance-act-plot-generation-prompt.md');
export const phaseEventActPlotGenerationPromptLoader = createLoader('act/phase-event-act-plot-generation-prompt.md');
export const actPlotSystemPromptLoader = createLoader('act/act-plot-system-prompt.md');
export const actPlotInterviewSystemPromptLoader = createLoader('act/act-plot-interview-system-prompt.md');
export const guidanceActPlotReviewerPromptLoader = createLoader('act/guidance-act-plot-reviewer-prompt.md');
export const phaseEventActPlotReviewerPromptLoader = createLoader('act/phase-event-act-plot-reviewer-prompt.md');
export const actPlotEditorPromptLoader = createLoader('act/act-plot-editor-prompt.md');
export const actPlotInterviewTurnOfEventsPromptLoader = createLoader('act/act-plot-interview-turn-of-events-prompt.md');
export const interviewSummaryPromptLoader = createLoader('act/interview-summary-prompt.md');
export const actCardTemplateLoader = createLoader('act/act-card-template.md');

// === Character cards ===

export const characterCardTemplateLoader = createLoader('character/character-card-template.md');
export const characterNamingRulesLoader = createLoader('character/character-naming-rules.md');
export const suggestCharacterNamePromptLoader = createLoader('character/suggest-character-name-prompt.md');
export const seedProfilesFromCardsPromptLoader = createLoader('character/seed-profiles-from-cards.md');

// === Memory extraction ===

export const memoryExtractionSystemPromptLoader = createLoader('memories/memory-extraction-system-prompt.md');
export const memoryExtractionPromptLoader = createLoader('memories/memory-extraction-prompt.md');
