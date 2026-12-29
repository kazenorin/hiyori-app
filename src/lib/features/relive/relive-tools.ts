import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { ls } from '#lib/localization/index.ts';
import { buildAskTools } from '#lib/ai/tools/tools.ts';

export interface ReliveToolDeps {
	storyId: string;
	actLine: { id: string; actId: string };
}

export const presentTurnSchema = z.object({
	narrativeSegment: z.string().min(1),
	// Array + length instead of z.tuple: tuples emit `prefixItems`, which some OpenAI-compatible providers reject.
	choices: z.array(z.string().min(1)).length(4),
});

export const finishReliveSchema = z.object({
	endingSegment: z.string().min(1),
	outcome: z.enum(['original_ending', 'diverged']),
});

export const submitCompiledSceneSchema = z.object({
	narrativeBody: z.string().min(1),
	cg: z.string(),
});

export type PresentTurnInput = z.infer<typeof presentTurnSchema>;
export type FinishReliveInput = z.infer<typeof finishReliveSchema>;
export type SubmitCompiledSceneInput = z.infer<typeof submitCompiledSceneSchema>;

export async function buildReliveActiveTools(deps: ReliveToolDeps): Promise<ToolSet> {
	const askTools = (await buildAskTools(deps.storyId, deps.actLine)) ?? {};

	return {
		...askTools,
		present_turn: tool({
			description: ls('relive.tools.presentTurn.description'),
			inputSchema: presentTurnSchema,
		}),
		finish_relive: tool({
			description: ls('relive.tools.finishRelive.description'),
			inputSchema: finishReliveSchema,
		}),
	};
}

export async function buildReliveCompileTools(deps: ReliveToolDeps): Promise<ToolSet> {
	const askTools = (await buildAskTools(deps.storyId, deps.actLine)) ?? {};

	return {
		...askTools,
		submit_compiled_scene: tool({
			description: ls('relive.tools.submitCompiledScene.description'),
			inputSchema: submitCompiledSceneSchema,
		}),
	};
}
