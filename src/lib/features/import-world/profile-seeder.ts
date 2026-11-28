import { getStory } from '#lib/db/stories.ts';
import { getAct } from '#lib/db/acts.ts';
import type { ActLineMeta } from '#lib/db/act-lines.ts';
import type { ActLineContext } from '#lib/ai/pipeline/types.ts';
import { buildIntroduceCharacterTools } from '#lib/ai/tools/introduce-character.ts';
import { streamWithRetry, type RetryConfig } from '#lib/ai/chat-stream.ts';
import { getMinorTaskAgentProviderConfig, getMainProviderConfig } from '#lib/stores/settings.svelte.ts';
import { seedProfilesFromCardsPromptLoader } from '#lib/fs/prompts.ts';
import {
	importWorldSeedingProfile,
	importWorldSeedingProfileFailed,
	importWorldSeedingProfilesSkipped,
} from '#lib/definitions/feature-prompts.ts';
import { log } from '#lib/logging/logger.ts';

export interface SeedProfilesParams {
	storyId: string;
	storyName: string;
	actLine: ActLineMeta;
	actNumber: number;
	currentScene: number;
	characterCards: { name: string; content: string }[];
	retryConfig: RetryConfig;
	onProgress: (message: string) => void;
}

export async function seedCharacterProfiles(params: SeedProfilesParams): Promise<void> {
	if (params.characterCards.length === 0) return;

	const providerConfig = getMinorTaskAgentProviderConfig() ?? getMainProviderConfig();
	if (!providerConfig) {
		await log.warn('import-world', 'No provider configured; skipping character profile seeding');
		params.onProgress(importWorldSeedingProfilesSkipped());
		return;
	}

	const story = await getStory(params.storyId);
	const act = await getAct(params.actLine.actId);
	if (!story || !act) {
		params.onProgress(importWorldSeedingProfilesSkipped());
		return;
	}

	const actLineContext: ActLineContext = {
		...params.actLine,
		currentActPhase: null,
		actPhaseBoundaries: [],
		lastPlotGeneration: null,
		actNumber: params.actNumber,
		currentActPhaseLengthEstimate: null,
		currentScene: params.currentScene,
	};

	const tools = buildIntroduceCharacterTools({ story, actLine: actLineContext, act });
	const systemPrompt = await seedProfilesFromCardsPromptLoader.loadByStory(params.storyId, params.storyName);

	for (const card of params.characterCards) {
		params.onProgress(importWorldSeedingProfile(card.name));
		try {
			await streamWithRetry(systemPrompt, [{ role: 'user', content: `## ${card.name}\n\n${card.content}` }], {
				retryConfig: params.retryConfig,
				providerConfig,
				tools,
				allowEmptyText: true,
				onProgress: () => {},
				onError: () => {},
			});
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			await log.warn('import-world', `Character profile seeding failed for ${card.name}: ${detail}`);
			params.onProgress(importWorldSeedingProfileFailed(card.name));
		}
	}
}
