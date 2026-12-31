import type { Component } from 'svelte';
import { FileText } from '@lucide/svelte';
import type { Story } from '#lib/db/stories.ts';
import type { StorySettingsSectionId } from './story-settings-dialog-state.svelte.ts';
import PromptsSection from './sections/PromptsSection.svelte';

export interface StorySettingsSection {
	id: StorySettingsSectionId;
	labelKey: string;
	descriptionKey?: string;
	icon: Component;
	component: Component<{ story: Story }>;
	visible?: (story: Story) => boolean;
}

export const STORY_SETTINGS_SECTIONS: StorySettingsSection[] = [
	{
		id: 'prompts',
		labelKey: 'storySettings.section.prompts',
		descriptionKey: 'storySettings.prompts.description',
		icon: FileText,
		component: PromptsSection,
	},
];

export function getVisibleStorySettingsSections(story: Story): StorySettingsSection[] {
	return STORY_SETTINGS_SECTIONS.filter((s) => !s.visible || s.visible(story));
}
