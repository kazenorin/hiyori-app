import type { IconName } from '#lib/ui/icons.ts';

export type PrimaryPromptId = 'systemPrompt' | 'generalInstructions' | 'writerRole';
export type ModePromptGroupId = 'plotPlanner' | 'gameMaster' | 'reviewer';
export type PromptEntryId = PrimaryPromptId | ModePromptGroupId;
export type ReviewerPromptMode = 'quick' | 'detailed';
export type PlotPromptMode = 'guidance' | 'phaseEvent';
export type ModePromptVariantMode = PlotPromptMode | ReviewerPromptMode;

export interface PrimaryPromptEntry {
	readonly id: PrimaryPromptId;
	readonly relativePath: string;
	readonly titleKey: string;
	readonly descriptionKey: string;
	readonly icon: IconName;
}

export interface ModePromptVariant {
	readonly mode: ModePromptVariantMode;
	readonly labelKey: string;
	readonly relativePath: string;
}

export interface ModePromptGroup {
	readonly id: ModePromptGroupId;
	readonly titleKey: string;
	readonly descriptionKey: string;
	readonly icon: IconName;
	readonly modeKind: 'plot' | 'reviewer';
	readonly variants: readonly ModePromptVariant[];
}

export const PRIMARY_PROMPTS = [
	{
		id: 'systemPrompt',
		relativePath: 'main-chat-system-prompt.md',
		titleKey: 'storySettings.prompts.items.systemPrompt.title',
		descriptionKey: 'storySettings.prompts.items.systemPrompt.description',
		icon: 'sliders-horizontal',
	},
	{
		id: 'generalInstructions',
		relativePath: 'general-instructions.md',
		titleKey: 'storySettings.prompts.items.generalInstructions.title',
		descriptionKey: 'storySettings.prompts.items.generalInstructions.description',
		icon: 'book-open-text',
	},
	{
		id: 'writerRole',
		relativePath: 'writer/writer-role.md',
		titleKey: 'storySettings.prompts.items.writerRole.title',
		descriptionKey: 'storySettings.prompts.items.writerRole.description',
		icon: 'pen-line',
	},
] as const satisfies readonly PrimaryPromptEntry[];

export const MODE_PROMPT_GROUPS = [
	{
		id: 'plotPlanner',
		titleKey: 'storySettings.prompts.groups.plotPlanner.title',
		descriptionKey: 'storySettings.prompts.groups.plotPlanner.description',
		icon: 'map',
		modeKind: 'plot',
		variants: [
			{
				mode: 'guidance',
				labelKey: 'storySettings.prompts.modes.guidance',
				relativePath: 'plot-planner/guidance-plot-planner-prompt.md',
			},
			{
				mode: 'phaseEvent',
				labelKey: 'storySettings.prompts.modes.phaseEvent',
				relativePath: 'plot-planner/phase-event-plot-planner-prompt.md',
			},
		],
	},
	{
		id: 'gameMaster',
		titleKey: 'storySettings.prompts.groups.gameMaster.title',
		descriptionKey: 'storySettings.prompts.groups.gameMaster.description',
		icon: 'dice-5',
		modeKind: 'plot',
		variants: [
			{
				mode: 'guidance',
				labelKey: 'storySettings.prompts.modes.guidance',
				relativePath: 'game-master/guidance-game-master-extraction-prompt.md',
			},
			{
				mode: 'phaseEvent',
				labelKey: 'storySettings.prompts.modes.phaseEvent',
				relativePath: 'game-master/phase-event-game-master-extraction-prompt.md',
			},
		],
	},
	{
		id: 'reviewer',
		titleKey: 'storySettings.prompts.groups.reviewer.title',
		descriptionKey: 'storySettings.prompts.groups.reviewer.description',
		icon: 'eye',
		modeKind: 'reviewer',
		variants: [
			{
				mode: 'quick',
				labelKey: 'storySettings.prompts.modes.quickReview',
				relativePath: 'reviewer/quick-reviewer-prompt.md',
			},
			{
				mode: 'detailed',
				labelKey: 'storySettings.prompts.modes.standardReview',
				relativePath: 'reviewer/reviewer-prompt.md',
			},
		],
	},
] as const satisfies readonly ModePromptGroup[];

export const ALL_CURATED_PROMPT_PATHS: readonly string[] = [
	...PRIMARY_PROMPTS.map((prompt) => prompt.relativePath),
	...MODE_PROMPT_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath)),
];
