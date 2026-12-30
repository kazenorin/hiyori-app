import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const promptMocks = vi.hoisted(() => {
	const MAIN = 'MAIN SYSTEM\n\n{{generalInstructions}}';
	const GENERAL = 'LOADED GENERAL';
	const ROLE = 'ROLE PROMPT\n\n{{originalSceneHeader}}\n\n{{quotedPassage}}';
	return {
		MAIN,
		GENERAL,
		ROLE,
		role: {
			loadByStory: vi.fn(async () => ROLE),
			loadDefault: vi.fn(async () => ROLE),
		},
		mainChat: {
			loadByStory: vi.fn(async () => MAIN),
			loadDefault: vi.fn(async () => MAIN),
		},
		general: {
			loadByStory: vi.fn(async () => GENERAL),
			loadDefault: vi.fn(async () => GENERAL),
		},
	};
});

vi.mock('#lib/fs/prompts.ts', () => ({
	reliveRolePromptLoader: promptMocks.role,
	mainChatSystemPromptLoader: promptMocks.mainChat,
	generalInstructionsLoader: promptMocks.general,
}));

import {
	buildOriginalSceneSection,
	buildReliveInitialMessages,
	fillReliveRolePrompt,
	resolveRelivePromptHeaders,
} from '#lib/features/relive/relive-context.ts';
import { resolveSharedSystemPrompt } from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import enRolePrompt from '../../../fs/en/prompts/relive/relive-role-prompt.md?raw';
import zhRolePrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-role-prompt.md?raw';
import enCompilePrompt from '../../../fs/en/prompts/relive/relive-compile-prompt.md?raw';
import zhCompilePrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-compile-prompt.md?raw';

const WORLD = 'The city runs on captured starlight.';

function makeMessage(overrides: Partial<UIMessage> = {}): UIMessage {
	return {
		id: 'm1',
		role: 'assistant',
		content: 'Raw content body',
		sceneNumber: 7,
		variables: {
			sceneTitle: 'The Lantern Gallery',
			background: 'Fog presses against the gallery windows.',
			narrativeBody: 'Sera steps into the gallery.',
			cg: 'Low angle on Sera in the doorway.',
			turnOfEvents: null,
			gameData: null,
		} as UIMessage['variables'],
		...overrides,
	};
}

beforeAll(async () => {
	await loadLocaleStrings('en');
});

afterAll(async () => {
	await loadLocaleStrings('en');
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe('resolveRelivePromptHeaders', () => {
	it('resolves every main-context header plus CG and the original-scene header', () => {
		const template = [
			'{{originalSceneHeader}}',
			'{{worldContentHeader}}',
			'{{storySoFarHeader}}',
			'{{actPlotHeader}}',
			'{{actSummaryHeader}}',
			'{{scenesHeader}}',
			'{{characterProfilesHeader}}',
			'{{sceneTitleHeader}}',
			'{{backgroundHeader}}',
			'{{narrativeBodyHeader}}',
			'{{cgHeader}}',
		].join('\n');

		const out = resolveRelivePromptHeaders(template);

		expect(out).not.toMatch(/\{\{[^}]*\}\}/);
		expect(out).toContain(ls('relive.headers.originalScene'));
		expect(out).toContain(ls('common.headers.worldContent'));
		expect(out).toContain(ls('common.headers.storySoFar'));
		expect(out).toContain(ls('common.headers.actPlot'));
		expect(out).toContain(ls('common.headers.actSummary'));
		expect(out).toContain(ls('common.headers.scenes'));
		expect(out).toContain(ls('common.headers.characterProfiles'));
		expect(out).toContain(ls('common.headers.sceneTitle'));
		expect(out).toContain(ls('common.headers.background'));
		expect(out).toContain(ls('common.headers.narrativeBody'));
		expect(out).toContain(ls('common.headers.cg'));
	});

	it('preserves dollar sequences in prose', () => {
		const out = resolveRelivePromptHeaders('Price $& $1 $$ {{cgHeader}}');
		expect(out).toBe(`Price $& $1 $$ ${ls('common.headers.cg')}`);
	});
});

describe('buildOriginalSceneSection', () => {
	it('orders scene number, title, background, CG, and narrative body dead-last', () => {
		const out = buildOriginalSceneSection(makeMessage());
		expect(out).toBe(
			`## ${ls('relive.headers.originalScene')}\n\n` +
				`${ls('common.labels.sceneWithNumber', { sceneNumber: 7 })}\n\n` +
				`### ${ls('common.headers.sceneTitle')}\n\nThe Lantern Gallery\n\n` +
				`### ${ls('common.headers.background')}\n\nFog presses against the gallery windows.\n\n` +
				`### ${ls('common.headers.cg')}\n\nLow angle on Sera in the doorway.\n\n` +
				`### ${ls('common.headers.narrativeBody')}\n\nSera steps into the gallery.`
		);
		expect(out).not.toContain('Raw content body');
	});

	it('falls back to raw content when the narrative body is empty', () => {
		const variables = { ...makeMessage().variables, narrativeBody: '   ' } as UIMessage['variables'];
		const out = buildOriginalSceneSection(makeMessage({ variables, content: 'Fallback body' }));
		expect(out).toContain('Fallback body');
		expect(out.endsWith(`### ${ls('common.headers.narrativeBody')}\n\nFallback body`)).toBe(true);
	});

	it('omits empty sections and returns an empty string when everything is empty', () => {
		const variables = {
			sceneTitle: null,
			background: '  ',
			narrativeBody: 'Only body.',
			cg: '',
			turnOfEvents: null,
			gameData: null,
		} as UIMessage['variables'];
		const out = buildOriginalSceneSection(makeMessage({ sceneNumber: 0, content: '', variables }));
		expect(out).toBe(`## ${ls('relive.headers.originalScene')}\n\n### ${ls('common.headers.narrativeBody')}\n\nOnly body.`);
		expect(out).not.toContain(ls('common.headers.sceneTitle'));
		expect(out).not.toContain(ls('common.headers.background'));
		expect(out).not.toContain(ls('common.headers.cg'));
		expect(out).not.toContain(ls('common.labels.sceneWithNumber', { sceneNumber: 0 }));

		expect(buildOriginalSceneSection(makeMessage({ sceneNumber: undefined, content: '', variables: undefined }))).toBe('');
	});
});

describe('fillReliveRolePrompt', () => {
	const TEMPLATE = '{{originalSceneHeader}} {{quotedPassage}}\n\nBEGIN RELIVE.';

	it('resolves headers and formats the quoted passage directive', () => {
		const out = fillReliveRolePrompt(TEMPLATE, 'Sera did not draw her blade.\nEven so, the room went quiet.');
		expect(out).toContain(ls('relive.headers.originalScene'));
		expect(out).toContain(ls('relive.headers.quotedPassage'));
		expect(out).toContain('> Sera did not draw her blade.\n> Even so, the room went quiet.');
		expect(out).toContain(ls('relive.descriptions.quotedPassage'));
		expect(out).not.toMatch(/\{\{[^}]*\}\}/);
	});

	it('treats a whitespace-only quoted passage as absent', () => {
		const out = fillReliveRolePrompt(TEMPLATE, '  \n ');
		expect(out).not.toContain(ls('relive.headers.quotedPassage'));
		expect(out).not.toContain(ls('relive.descriptions.quotedPassage'));
	});

	it('collapses three or more consecutive newlines', () => {
		const out = fillReliveRolePrompt('A\n\n\n\nB\n\n\n\n\nC', 'Passage.');
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
		expect(out).toContain('A\n\nB\n\nC');
	});

	it('preserves dollar replacement patterns in prose and quoted passages', () => {
		const passage = "Costs $$5, $&, $`, $' here";
		const out = fillReliveRolePrompt('Intro $& $1 $$.\n\n{{originalSceneHeader}}\n\n{{quotedPassage}}', passage);
		expect(out).toContain('Intro $& $1 $$.');
		expect(out).toContain(`> ${passage}`);
		expect(out).not.toContain('{{originalSceneHeader}}');
		expect(out).not.toContain('{{quotedPassage}}');
	});

	it.each(['en', 'zh-Hant-HK'] as const)(
		'injects the resolved opening action rule when a prior player action exists (%s)',
		async (locale) => {
			await loadLocaleStrings(locale);
			try {
				const template = '# Task\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBegin.';
				const out = fillReliveRolePrompt(template, null, true);

				expect(out).not.toMatch(/\{\{[^}]*\}\}/);
				expect(out).not.toContain('{{openingActionRule}}');
				expect(out).toContain(`### ${ls('common.headers.playerResponse')}`);
				expect(out).toContain(`# ${ls('common.headers.scenes')}`);
				expect(out).toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
				if (locale === 'en') {
					expect(out).toContain('Player Response');
					expect(out).toContain('Scenes');
				}
				expect(out).not.toMatch(/(?:\r?\n){3,}/);
			} finally {
				await loadLocaleStrings('en');
			}
		}
	);

	it('omits the opening action rule for Scene 1 without blank-line gaps or leftovers', () => {
		const template = '# Task\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBegin.';
		const out = fillReliveRolePrompt(template, null, false);

		expect(out).toBe('# Task\n\nBegin.');
		expect(out).not.toContain('{{openingActionRule}}');
		expect(out).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
	});

	it('omits the opening action rule when a quoted passage is provided', () => {
		const template = '# Task\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBegin.';
		const out = fillReliveRolePrompt(template, 'Quoted line.', true);

		expect(out).not.toContain('{{openingActionRule}}');
		expect(out).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(out).toContain('> Quoted line.');
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
	});

	it('does not resolve placeholders or dollar patterns inside the quoted passage', () => {
		const passage = 'Literal {{scenesHeader}} and $& $1 $$.';
		const out = fillReliveRolePrompt('{{openingActionRule}}\n\n{{quotedPassage}}', passage, false);

		expect(out).toContain(`> ${passage}`);
		expect(out).toContain('Literal {{scenesHeader}} and $& $1 $$.');
		expect(out).not.toContain('{{openingActionRule}}');
	});
});

describe('buildReliveInitialMessages', () => {
	it('loads all prompts by story and composes the system prompt via resolveSharedSystemPrompt', async () => {
		const result = await buildReliveInitialMessages({
			storyId: 's1',
			storyName: 'Story',
			message: makeMessage(),
			quotedPassage: 'Quoted line.',
			worldContent: WORLD,
			previousActSummaries: [],
		});

		expect(promptMocks.role.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.mainChat.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.general.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(result.systemPrompt).toBe(
			resolveSharedSystemPrompt({
				mainChatSystemPrompt: promptMocks.MAIN,
				generalInstructions: promptMocks.GENERAL,
			})
		);
		expect(result.systemPrompt).toBe(`MAIN SYSTEM\n\n${promptMocks.GENERAL}`);
	});

	it('honors system-prompt overrides without loading the overridden prompts', async () => {
		const result = await buildReliveInitialMessages({
			storyId: 's1',
			storyName: 'Story',
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			mainChatSystemPrompt: 'OVERRIDE {{generalInstructions}}',
			generalInstructions: 'OVERRIDE GENERAL',
		});

		expect(promptMocks.role.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.mainChat.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.general.loadByStory).not.toHaveBeenCalled();
		expect(result.systemPrompt).toBe(
			resolveSharedSystemPrompt({
				mainChatSystemPrompt: 'OVERRIDE {{generalInstructions}}',
				generalInstructions: 'OVERRIDE GENERAL',
			})
		);
		expect(result.systemPrompt).toBe('OVERRIDE OVERRIDE GENERAL');
	});

	it('falls back to default prompt loaders when no story is supplied', async () => {
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
		});

		expect(promptMocks.role.loadDefault).toHaveBeenCalled();
		expect(promptMocks.mainChat.loadDefault).toHaveBeenCalled();
		expect(promptMocks.general.loadDefault).toHaveBeenCalled();
		expect(result.systemPrompt).toBe(`MAIN SYSTEM\n\n${promptMocks.GENERAL}`);
	});

	it('assembles Tiers 0–2, the original scene, and the role prompt in exact order without the upcoming scene plot', async () => {
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			quotedPassage: 'A quoted line.',
			worldContent: WORLD,
			actPlot: 'ACT PLOT MARKER',
			previousActSummaries: [{ actNumber: 1, summary: 'Prior act summary.' }],
			summarizationPoint: 4,
			actSummaryAtSP: '## Scene Summaries\n\n- Scene 1: Old summary.',
			scenesSections: ['## Scene 5\n\n### Narrative Body\n\nPrior scene body.'],
			characterProfiles: [`## ${ls('common.headers.characterProfiles')}\n\n### Sera\n- Aliases: [Sera]`],
			plotMode: 'phaseEvent',
			mainChatSystemPrompt: 'OVERRIDE {{generalInstructions}}',
			generalInstructions: 'GENERAL OVERRIDE',
		});

		const contents = result.messages.map((message) => (typeof message.content === 'string' ? message.content : ''));
		const expectedMarkers = [
			`# ${ls('common.headers.worldContent')}`,
			`# ${ls('common.headers.storySoFar')}`,
			`# ${ls('common.headers.actPlot')}`,
			`# ${ls('common.headers.actSummary')}`,
			`# ${ls('common.headers.scenes')}`,
			`## ${ls('common.headers.characterProfiles')}`,
			`## ${ls('relive.headers.originalScene')}`,
			'ROLE PROMPT',
		];

		expect(contents).toHaveLength(expectedMarkers.length);
		expect(result.messages.every((message) => message.role === 'user')).toBe(true);

		const joined = contents.join('\n\n');
		const indexes = expectedMarkers.map((marker) => joined.indexOf(marker));
		for (const index of indexes) expect(index).toBeGreaterThanOrEqual(0);
		expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);

		const originalSceneMessage = contents[contents.length - 2];
		expect(originalSceneMessage.startsWith(`## ${ls('relive.headers.originalScene')}`)).toBe(true);
		const subsectionMarkers = [
			ls('common.headers.sceneTitle'),
			ls('common.headers.background'),
			ls('common.headers.cg'),
			ls('common.headers.narrativeBody'),
		].map((header) => originalSceneMessage.lastIndexOf(`### ${header}`));
		for (const index of subsectionMarkers) expect(index).toBeGreaterThanOrEqual(0);
		expect([...subsectionMarkers].sort((a, b) => a - b)).toEqual(subsectionMarkers);
		expect(originalSceneMessage.indexOf(`### ${ls('common.headers.narrativeBody')}`)).toBe(originalSceneMessage.lastIndexOf('### '));
		expect(originalSceneMessage).toContain('The Lantern Gallery');
		expect(originalSceneMessage).toContain('Sera steps into the gallery.');
		expect(originalSceneMessage).not.toContain('Raw content body');

		const roleMessage = contents[contents.length - 1];
		expect(roleMessage).toContain('ROLE PROMPT');
		expect(roleMessage).toContain(ls('relive.headers.originalScene'));
		expect(roleMessage).toContain('> A quoted line.');
		expect(roleMessage).not.toMatch(/\{\{[^}]*\}\}/);

		expect(joined).not.toContain(`# ${ls('common.headers.upcomingScenePlot')}`);
		expect(joined).not.toContain('Upcoming Scene Plot');
	});

	it('omits optional tiers when their input is empty', async () => {
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			mainChatSystemPrompt: 'MAIN {{generalInstructions}}',
			generalInstructions: '',
		});

		const contents = result.messages.map((message) => (typeof message.content === 'string' ? message.content : ''));
		expect(contents).toHaveLength(3);
		expect(contents[0]).toContain(`# ${ls('common.headers.worldContent')}`);
		expect(contents[1].startsWith(`## ${ls('relive.headers.originalScene')}`)).toBe(true);
		expect(contents[2]).toContain('ROLE PROMPT');
		const joined = contents.join('\n');
		expect(joined).not.toContain(`# ${ls('common.headers.actPlot')}`);
		expect(joined).not.toContain(`# ${ls('common.headers.actSummary')}`);
		expect(joined).not.toContain(`# ${ls('common.headers.scenes')}`);
		expect(joined).not.toContain(`## ${ls('common.headers.characterProfiles')}`);
		expect(joined).not.toContain(`# ${ls('common.headers.upcomingScenePlot')}`);
	});

	it('forwards hasPriorPlayerAction to the role prompt', async () => {
		promptMocks.role.loadDefault.mockResolvedValueOnce('ROLE PROMPT\n\n{{openingActionRule}}');
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			hasPriorPlayerAction: true,
		});

		const roleMessage = result.messages.at(-1)?.content;
		expect(typeof roleMessage).toBe('string');
		expect(roleMessage as string).toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
	});
});

describe('shipped relive prompts resolve cleanly across locales', () => {
	const shippedRolePrompts = [
		{ locale: 'en', template: enRolePrompt },
		{ locale: 'zh-Hant-HK', template: zhRolePrompt },
	];
	const shippedCompilePrompts = [
		{ locale: 'en', template: enCompilePrompt },
		{ locale: 'zh-Hant-HK', template: zhCompilePrompt },
	];

	it.each(shippedRolePrompts)(
		'$locale relive-role-prompt.md resolves every placeholder and preserves $ prose',
		async ({ locale, template }) => {
			await loadLocaleStrings(locale);
			const passage = 'Quoted $& $1 $$ prose.';
			const out = fillReliveRolePrompt(template, passage);

			expect(out).not.toMatch(/\{\{[^}]*\}\}/);
			expect(out).not.toContain('{{');
			expect(out).toContain(`> ${passage}`);
			expect(out).toContain(ls('relive.headers.originalScene'));
			expect(out).toContain(ls('common.headers.narrativeBody'));
			expect(out).toContain(ls('common.headers.cg'));
			expect(out).not.toContain('common.headers.');
			expect(out).not.toMatch(/(?:\r?\n){3,}/);
			expect(out).toContain(locale === 'en' ? 'proactive or aggressive' : '主動或強硬');
			expect(out).toContain('evaluate-risk');
			expect(out).not.toMatch(/light novel|trope|shuffle|random/i);

			const openingOut = fillReliveRolePrompt(template, null, true);
			expect(openingOut).not.toMatch(/\{\{[^}]*\}\}/);
			expect(openingOut).not.toContain('{{');
			expect(openingOut).toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		}
	);

	it.each(shippedCompilePrompts)(
		'$locale relive-compile-prompt.md resolves every placeholder and preserves $ prose',
		async ({ locale, template }) => {
			await loadLocaleStrings(locale);
			const out = resolveRelivePromptHeaders(`${template}\n\nKeep literal $& $1 $$ prose.`);

			expect(out).not.toMatch(/\{\{[^}]*\}\}/);
			expect(out).not.toContain('{{');
			expect(out).toContain('Keep literal $& $1 $$ prose.');
			expect(out).toContain(ls('relive.headers.originalScene'));
			expect(out).toContain(ls('common.headers.narrativeBody'));
			expect(out).toContain(ls('common.headers.cg'));
			expect(out).toContain(ls('common.headers.worldContent'));
			expect(out).not.toContain('common.headers.');
		}
	);
});
