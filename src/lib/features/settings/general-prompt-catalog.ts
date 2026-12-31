import type { IconName } from '#lib/ui/icons.ts';
import {
	ALL_CURATED_PROMPT_PATHS,
	MODE_PROMPT_GROUPS,
	PRIMARY_PROMPTS,
	type ModePromptGroupId,
	type ModePromptVariant,
	type ModePromptVariantMode,
	type PrimaryPromptId,
} from '#lib/features/story-settings/story-prompt-catalog.ts';

export { MODE_PROMPT_GROUPS, PRIMARY_PROMPTS };
export type { ModePromptVariant, ModePromptVariantMode };

type WorldBuilderGeneralPromptId = 'worldFacilitator' | 'genreDiscovery';
type WorldBuilderTemplatePromptId =
	'worldTemplateHighFantasy' | 'worldTemplateModernSliceOfLife' | 'worldTemplateSciFi' | 'worldTemplateUrbanFantasy';
type ActPlotGeneralPromptId = 'actPlotInterview' | 'actPlotDesignerRole';
type ActPlotModeGroupId = 'actPlotGeneration';
export type GeneralModePromptGroupId = ModePromptGroupId | ActPlotModeGroupId;
export type GeneralPromptEntryId =
	| PrimaryPromptId
	| ModePromptGroupId
	| WorldBuilderGeneralPromptId
	| WorldBuilderTemplatePromptId
	| ActPlotGeneralPromptId
	| ActPlotModeGroupId;

export interface GeneralPromptEntry {
	readonly id: GeneralPromptEntryId;
	readonly relativePath: string;
	readonly titleKey: string;
	readonly descriptionKey: string;
	readonly icon: IconName;
}

export interface GeneralModePromptGroup {
	readonly id: GeneralModePromptGroupId;
	readonly titleKey: string;
	readonly descriptionKey: string;
	readonly icon: IconName;
	readonly modeKind: 'plot' | 'reviewer';
	readonly variants: readonly ModePromptVariant[];
}

export const WORLD_BUILDER_GENERAL_PROMPTS = [
	{
		id: 'worldFacilitator',
		relativePath: 'world/world-builder-system-prompt.md',
		titleKey: 'settings.prompts.items.worldFacilitator.title',
		descriptionKey: 'settings.prompts.items.worldFacilitator.description',
		icon: 'compass',
	},
	{
		id: 'genreDiscovery',
		relativePath: 'world/world-pre-template-discovery.md',
		titleKey: 'settings.prompts.items.genreDiscovery.title',
		descriptionKey: 'settings.prompts.items.genreDiscovery.description',
		icon: 'sparkles',
	},
] as const satisfies readonly GeneralPromptEntry[];

export const WORLD_BUILDER_TEMPLATE_PROMPTS = [
	{
		id: 'worldTemplateHighFantasy',
		relativePath: 'world/world-template-high-fantasy.md',
		titleKey: 'settings.prompts.items.worldTemplateHighFantasy.title',
		descriptionKey: 'settings.prompts.items.worldTemplateHighFantasy.description',
		icon: 'book',
	},
	{
		id: 'worldTemplateModernSliceOfLife',
		relativePath: 'world/world-template-modern-slice-of-life.md',
		titleKey: 'settings.prompts.items.worldTemplateModernSliceOfLife.title',
		descriptionKey: 'settings.prompts.items.worldTemplateModernSliceOfLife.description',
		icon: 'users',
	},
	{
		id: 'worldTemplateSciFi',
		relativePath: 'world/world-template-sci-fi.md',
		titleKey: 'settings.prompts.items.worldTemplateSciFi.title',
		descriptionKey: 'settings.prompts.items.worldTemplateSciFi.description',
		icon: 'bolt',
	},
	{
		id: 'worldTemplateUrbanFantasy',
		relativePath: 'world/world-template-urban-fantasy.md',
		titleKey: 'settings.prompts.items.worldTemplateUrbanFantasy.title',
		descriptionKey: 'settings.prompts.items.worldTemplateUrbanFantasy.description',
		icon: 'layout-template',
	},
] as const satisfies readonly GeneralPromptEntry[];

export const ACT_PLOT_GENERAL_PROMPTS = [
	{
		id: 'actPlotInterview',
		relativePath: 'act/act-plot-interview-system-prompt.md',
		titleKey: 'settings.prompts.items.actPlotInterview.title',
		descriptionKey: 'settings.prompts.items.actPlotInterview.description',
		icon: 'message-square-more',
	},
	{
		id: 'actPlotDesignerRole',
		relativePath: 'act/act-plot-system-prompt.md',
		titleKey: 'settings.prompts.items.actPlotDesignerRole.title',
		descriptionKey: 'settings.prompts.items.actPlotDesignerRole.description',
		icon: 'document',
	},
] as const satisfies readonly GeneralPromptEntry[];

export const ACT_PLOT_MODE_GROUPS = [
	{
		id: 'actPlotGeneration',
		titleKey: 'settings.prompts.groups.actPlotGeneration.title',
		descriptionKey: 'settings.prompts.groups.actPlotGeneration.description',
		icon: 'fork',
		modeKind: 'plot',
		variants: [
			{
				mode: 'guidance',
				labelKey: 'storySettings.prompts.modes.guidance',
				relativePath: 'act/guidance-act-plot-generation-prompt.md',
			},
			{
				mode: 'phaseEvent',
				labelKey: 'storySettings.prompts.modes.phaseEvent',
				relativePath: 'act/phase-event-act-plot-generation-prompt.md',
			},
		],
	},
] as const satisfies readonly GeneralModePromptGroup[];

export const ALL_GENERAL_MODE_GROUPS: readonly GeneralModePromptGroup[] = [...MODE_PROMPT_GROUPS, ...ACT_PLOT_MODE_GROUPS];

export const ALL_GENERAL_CURATED_PROMPT_PATHS: readonly string[] = [
	...ALL_CURATED_PROMPT_PATHS,
	...WORLD_BUILDER_GENERAL_PROMPTS.map((prompt) => prompt.relativePath),
	...WORLD_BUILDER_TEMPLATE_PROMPTS.map((prompt) => prompt.relativePath),
	...ACT_PLOT_GENERAL_PROMPTS.map((prompt) => prompt.relativePath),
	...ACT_PLOT_MODE_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath)),
];
