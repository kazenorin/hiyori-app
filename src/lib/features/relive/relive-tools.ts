import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { ls } from '#lib/localization/index.ts';
import { buildAskTools } from '#lib/ai/tools/tools.ts';
import { createEvaluateRiskTool } from '#lib/ai/tools/evaluate-risk.ts';
import { getStory } from '#lib/db/stories.ts';
import { buildSuggestCharacterNameTools } from '#lib/ai/tools/suggest-character-name.ts';

export interface ReliveToolDeps {
	storyId: string;
	actLine: { id: string; actId: string };
	currentSceneNumber?: number | null;
}

export interface BuildReliveActiveToolsOptions {
	allowFinish?: boolean;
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

function buildPresentTurnInputSchema() {
	return z.object({
		narrativeSegment: presentTurnSchema.shape.narrativeSegment.describe(ls('relive.tools.presentTurn.parameters.narrativeSegment')),
		choices: presentTurnSchema.shape.choices.describe(ls('relive.tools.presentTurn.parameters.choices')),
	});
}

function buildFinishReliveInputSchema() {
	return z.object({
		endingSegment: finishReliveSchema.shape.endingSegment.describe(ls('relive.tools.finishRelive.parameters.endingSegment')),
		outcome: finishReliveSchema.shape.outcome.describe(ls('relive.tools.finishRelive.parameters.outcome')),
	});
}

function buildSubmitCompiledSceneInputSchema() {
	return z.object({
		narrativeBody: submitCompiledSceneSchema.shape.narrativeBody.describe(ls('relive.tools.submitCompiledScene.parameters.narrativeBody')),
		cg: submitCompiledSceneSchema.shape.cg.describe(ls('relive.tools.submitCompiledScene.parameters.cg')),
	});
}

function prepareAskTools(askTools: ToolSet, currentSceneNumber: number | null | undefined): ToolSet {
	const tools = { ...askTools };
	if (currentSceneNumber != null && currentSceneNumber <= 1) {
		delete tools['read-scene'];
	}
	return tools;
}

export async function buildReliveActiveTools(deps: ReliveToolDeps, options?: BuildReliveActiveToolsOptions): Promise<ToolSet> {
	const [askToolsRaw, story] = await Promise.all([buildAskTools(deps.storyId, deps.actLine), getStory(deps.storyId)]);
	const askTools = prepareAskTools(askToolsRaw ?? {}, deps.currentSceneNumber);

	const tools: ToolSet = {
		...askTools,
		...(story ? buildSuggestCharacterNameTools({ story }) : {}),
		'evaluate-risk': createEvaluateRiskTool(),
		present_turn: tool({
			description: ls('relive.tools.presentTurn.description'),
			inputSchema: buildPresentTurnInputSchema(),
		}),
	};
	if (options?.allowFinish !== false) {
		tools.finish_relive = tool({
			description: ls('relive.tools.finishRelive.description'),
			inputSchema: buildFinishReliveInputSchema(),
		});
	}
	return tools;
}

export async function buildReliveCompileTools(deps: ReliveToolDeps): Promise<ToolSet> {
	const askTools = prepareAskTools((await buildAskTools(deps.storyId, deps.actLine)) ?? {}, deps.currentSceneNumber);

	return {
		...askTools,
		submit_compiled_scene: tool({
			description: ls('relive.tools.submitCompiledScene.description'),
			inputSchema: buildSubmitCompiledSceneInputSchema(),
		}),
	};
}
