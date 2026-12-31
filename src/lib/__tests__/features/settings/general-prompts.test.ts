import { describe, it, expect } from 'vitest';
import '#lib/fs/prompts.ts';
import { getBundledContent, loadManifest } from '#lib/fs/config-manifest.ts';
import { MODE_PROMPT_GROUPS, PRIMARY_PROMPTS } from '#lib/features/story-settings/story-prompt-catalog.ts';
import {
	ACT_PLOT_GENERAL_PROMPTS,
	ACT_PLOT_MODE_GROUPS,
	ALL_GENERAL_CURATED_PROMPT_PATHS,
	ALL_GENERAL_MODE_GROUPS,
	WORLD_BUILDER_GENERAL_PROMPTS,
	WORLD_BUILDER_TEMPLATE_PROMPTS,
} from '#lib/features/settings/general-prompt-catalog.ts';

const EXPECTED_PRIMARY_PATHS = ['main-chat-system-prompt.md', 'general-instructions.md', 'writer/writer-role.md'];

const EXPECTED_MODE_PATHS = [
	'plot-planner/guidance-plot-planner-prompt.md',
	'plot-planner/phase-event-plot-planner-prompt.md',
	'game-master/guidance-game-master-extraction-prompt.md',
	'game-master/phase-event-game-master-extraction-prompt.md',
	'reviewer/quick-reviewer-prompt.md',
	'reviewer/reviewer-prompt.md',
];

const EXPECTED_WORLD_BUILDER_PATHS = ['world/world-builder-system-prompt.md', 'world/world-pre-template-discovery.md'];

const EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS = [
	'world/world-template-high-fantasy.md',
	'world/world-template-modern-slice-of-life.md',
	'world/world-template-sci-fi.md',
	'world/world-template-urban-fantasy.md',
];

const EXPECTED_ACT_PLOT_GENERAL_PATHS = ['act/act-plot-interview-system-prompt.md', 'act/act-plot-system-prompt.md'];

const EXPECTED_ACT_PLOT_MODE_PATHS = ['act/guidance-act-plot-generation-prompt.md', 'act/phase-event-act-plot-generation-prompt.md'];

const EXPECTED_GENERAL_CURATED_PATHS = [
	...EXPECTED_PRIMARY_PATHS,
	...EXPECTED_MODE_PATHS,
	...EXPECTED_WORLD_BUILDER_PATHS,
	...EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS,
	...EXPECTED_ACT_PLOT_GENERAL_PATHS,
	...EXPECTED_ACT_PLOT_MODE_PATHS,
];

describe('general-prompt-catalog', () => {
	it('exposes all nineteen curated prompt paths in tier order without duplicates', () => {
		expect(ALL_GENERAL_CURATED_PROMPT_PATHS).toEqual(EXPECTED_GENERAL_CURATED_PATHS);
		expect(ALL_GENERAL_CURATED_PROMPT_PATHS).toHaveLength(19);
		expect(new Set(ALL_GENERAL_CURATED_PROMPT_PATHS).size).toBe(19);
	});

	it('lists exact paths across all four tiers', () => {
		expect(PRIMARY_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_PRIMARY_PATHS);
		expect(MODE_PROMPT_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath))).toEqual(EXPECTED_MODE_PATHS);
		expect(WORLD_BUILDER_GENERAL_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_WORLD_BUILDER_PATHS);
		expect(WORLD_BUILDER_TEMPLATE_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_WORLD_BUILDER_TEMPLATE_PATHS);
		expect(ACT_PLOT_GENERAL_PROMPTS.map((prompt) => prompt.relativePath)).toEqual(EXPECTED_ACT_PLOT_GENERAL_PATHS);
		expect(ACT_PLOT_MODE_GROUPS.flatMap((group) => group.variants.map((variant) => variant.relativePath))).toEqual(
			EXPECTED_ACT_PLOT_MODE_PATHS
		);
		expect(ACT_PLOT_MODE_GROUPS).toHaveLength(1);
		expect(ACT_PLOT_MODE_GROUPS[0].id).toBe('actPlotGeneration');
		expect(ACT_PLOT_MODE_GROUPS[0].modeKind).toBe('plot');
		expect(ALL_GENERAL_MODE_GROUPS.map((group) => group.id)).toEqual([...MODE_PROMPT_GROUPS.map((group) => group.id), 'actPlotGeneration']);
	});

	it('has manifest entries with hashes and bundled content for every curated path in both locales', () => {
		const manifest = loadManifest();
		for (const locale of ['en', 'zh-Hant-HK']) {
			for (const relativePath of ALL_GENERAL_CURATED_PROMPT_PATHS) {
				const configPath = `${locale}/prompt-templates/${relativePath}`;
				const entry = manifest.get(configPath);
				expect(entry, `manifest entry for ${configPath}`).toBeDefined();
				expect(entry!.hash, `hash for ${configPath}`).not.toBeNull();
				const bundled = getBundledContent(configPath);
				expect(typeof bundled, `bundled content type for ${configPath}`).toBe('string');
				expect(bundled!.length, `bundled content length for ${configPath}`).toBeGreaterThan(0);
			}
		}
	});
});
