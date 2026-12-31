import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const promptMocks = vi.hoisted(() => {
	const MAIN = 'MAIN SYSTEM\n\n{{generalInstructions}}';
	const GENERAL = 'LOADED GENERAL';
	const NAMING = 'NAMING RULES';
	const ROLE = 'ROLE PROMPT\n\n{{originalSceneHeader}}\n\n{{characterNamingRules}}';
	const FULL_TASK = 'FULL TASK\n\n{{openingActionRule}}\n\n{{narrativeBodyHeader}}';
	const QUOTED_TASK = 'QUOTED TASK\n\n### {{quotedPassageHeader}}\n\n{{quotedPassage}}\n\n{{openingActionRule}}';
	return {
		MAIN,
		GENERAL,
		NAMING,
		ROLE,
		FULL_TASK,
		QUOTED_TASK,
		role: {
			loadByStory: vi.fn(async () => ROLE),
			loadDefault: vi.fn(async () => ROLE),
		},
		fullTask: {
			loadByStory: vi.fn(async () => FULL_TASK),
			loadDefault: vi.fn(async () => FULL_TASK),
		},
		quotedTask: {
			loadByStory: vi.fn(async () => QUOTED_TASK),
			loadDefault: vi.fn(async () => QUOTED_TASK),
		},
		mainChat: {
			loadByStory: vi.fn(async () => MAIN),
			loadDefault: vi.fn(async () => MAIN),
		},
		general: {
			loadByStory: vi.fn(async () => GENERAL),
			loadDefault: vi.fn(async () => GENERAL),
		},
		naming: {
			loadByStory: vi.fn(async () => NAMING),
			loadDefault: vi.fn(async () => NAMING),
		},
	};
});

vi.mock('#lib/fs/prompts.ts', () => ({
	reliveRolePromptLoader: promptMocks.role,
	reliveFullSceneTaskPromptLoader: promptMocks.fullTask,
	reliveQuotedPassageTaskPromptLoader: promptMocks.quotedTask,
	mainChatSystemPromptLoader: promptMocks.mainChat,
	generalInstructionsLoader: promptMocks.general,
	characterNamingRulesLoader: promptMocks.naming,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import {
	buildOriginalSceneSection,
	buildReliveInitialMessages,
	buildReliveTurnDirectorNoteMessage,
	composeRelivePrompt,
	resolveRelivePromptHeaders,
} from '#lib/features/relive/relive-context.ts';
import { resolveSharedSystemPrompt } from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import enRolePrompt from '../../../fs/en/prompts/relive/relive-role-prompt.md?raw';
import zhRolePrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-role-prompt.md?raw';
import enFullSceneTaskPrompt from '../../../fs/en/prompts/relive/relive-full-scene-task-prompt.md?raw';
import zhFullSceneTaskPrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-full-scene-task-prompt.md?raw';
import enQuotedPassageTaskPrompt from '../../../fs/en/prompts/relive/relive-quoted-passage-task-prompt.md?raw';
import zhQuotedPassageTaskPrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-quoted-passage-task-prompt.md?raw';
import enCompilePrompt from '../../../fs/en/prompts/relive/relive-compile-prompt.md?raw';
import zhCompilePrompt from '../../../fs/zh-Hant-HK/prompts/relive/relive-compile-prompt.md?raw';
import enNamingRules from '../../../fs/en/prompts/character/character-naming-rules.md?raw';
import zhNamingRules from '../../../fs/zh-Hant-HK/prompts/character/character-naming-rules.md?raw';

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
			'{{quotedPassageHeader}}',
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
		expect(out).toContain(ls('relive.headers.quotedPassage'));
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

describe('composeRelivePrompt', () => {
	const ROLE = 'ROLE\n\n{{originalSceneHeader}}\n\n{{characterNamingRules}}\n\n';
	const TASK = '\n#### {{quotedPassageHeader}}\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBEGIN RELIVE.';

	it('combines trimmed role and task templates and resolves headers plus formatted quoted passage', () => {
		const out = composeRelivePrompt(ROLE, TASK, {
			quotedPassage: 'Sera did not draw her blade.\nEven so, the room went quiet.',
		});
		expect(out).toContain(ls('relive.headers.originalScene'));
		expect(out).toContain(`#### ${ls('relive.headers.quotedPassage')}`);
		expect(out).toContain('> Sera did not draw her blade.\n> Even so, the room went quiet.');
		expect(out).not.toMatch(/\{\{[^}]*\}\}/);
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
	});

	it('treats a whitespace-only quoted passage as absent', () => {
		const out = composeRelivePrompt('ROLE', '# Task\n\n{{openingActionRule}}\n\n{{quotedPassage}}', {
			quotedPassage: '  \n ',
			hasPriorPlayerAction: true,
		});
		expect(out).not.toContain('> ');
		expect(out).toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(out).not.toContain('{{');
	});

	it('collapses three or more consecutive newlines', () => {
		const out = composeRelivePrompt('A\n\n\n\nB', '\n\n\nC\n\n\n\nD', { quotedPassage: 'Passage.' });
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
		expect(out).toContain('A\n\nB');
		expect(out).toContain('C\n\nD');
	});

	it('preserves dollar replacement patterns in prose and quoted passages', () => {
		const passage = "Costs $$5, $&, $`, $' here";
		const out = composeRelivePrompt('Intro $& $1 $$.\n\n{{originalSceneHeader}}\n\n{{quotedPassage}}', '', {
			quotedPassage: passage,
		});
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
				const out = composeRelivePrompt('# Role', '# Task\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBegin.', {
					quotedPassage: null,
					hasPriorPlayerAction: true,
				});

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
		const out = composeRelivePrompt('ROLE', '# Task\n\n{{quotedPassage}}\n\n{{openingActionRule}}\n\nBegin.', {
			quotedPassage: null,
			hasPriorPlayerAction: false,
		});

		expect(out).toBe('ROLE\n\n# Task\n\nBegin.');
		expect(out).not.toContain('{{openingActionRule}}');
		expect(out).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
	});

	it('never injects the opening action rule when a quoted passage is provided, even with a prior player action', () => {
		const out = composeRelivePrompt('ROLE', '# Task\n\n{{openingActionRule}}\n\n{{quotedPassage}}', {
			quotedPassage: 'Quoted line.',
			hasPriorPlayerAction: true,
		});

		expect(out).not.toContain('{{openingActionRule}}');
		expect(out).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(out).not.toContain(`### ${ls('common.headers.playerResponse')}`);
		expect(out).toContain('> Quoted line.');
		expect(out).not.toMatch(/(?:\r?\n){3,}/);
	});

	it('does not resolve placeholders or dollar patterns inside the quoted passage', () => {
		const passage = 'Literal {{scenesHeader}} and $& $1 $$.';
		const out = composeRelivePrompt('ROLE', '# Task\n\n{{openingActionRule}}\n\n{{quotedPassage}}', {
			quotedPassage: passage,
			hasPriorPlayerAction: false,
		});

		expect(out).toContain(`> ${passage}`);
		expect(out).toContain('Literal {{scenesHeader}} and $& $1 $$.');
		expect(out).not.toContain('{{openingActionRule}}');
		expect(out).not.toContain('{{quotedPassage}}');
	});

	it('substitutes character naming rules before resolving headers', () => {
		const out = composeRelivePrompt('### Character Naming\n\n{{characterNamingRules}}\n\n{{cgHeader}}', '# Task', {
			quotedPassage: null,
			hasPriorPlayerAction: false,
			characterNamingRules: 'Use `## {{characterProfilesHeader}}` or `# {{actSummaryHeader}}`.',
		});

		expect(out).not.toMatch(/\{\{[^}]*\}\}/);
		expect(out).toContain(`## ${ls('common.headers.characterProfiles')}`);
		expect(out).toContain(`# ${ls('common.headers.actSummary')}`);
		expect(out).toContain(ls('common.headers.cg'));
	});

	it('preserves literal dollar sequences in character naming rules', () => {
		const out = composeRelivePrompt('{{characterNamingRules}}', '# Task', {
			quotedPassage: null,
			hasPriorPlayerAction: false,
			characterNamingRules: 'Costs $& $1 $$ here.',
		});
		expect(out).toBe('Costs $& $1 $$ here.\n\n# Task');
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
		expect(promptMocks.quotedTask.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.fullTask.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.mainChat.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.general.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.naming.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		const roleMessage = result.messages.at(-1)?.content;
		expect(roleMessage).toContain(promptMocks.NAMING);
		expect(roleMessage).toContain('QUOTED TASK');
		expect(roleMessage).toContain(`### ${ls('relive.headers.quotedPassage')}`);
		expect(roleMessage).toContain('> Quoted line.');
		expect(roleMessage).not.toContain('{{');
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
		expect(promptMocks.fullTask.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.quotedTask.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.mainChat.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.general.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.naming.loadByStory).toHaveBeenCalledWith('s1', 'Story');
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
		expect(promptMocks.fullTask.loadDefault).toHaveBeenCalled();
		expect(promptMocks.quotedTask.loadDefault).not.toHaveBeenCalled();
		expect(promptMocks.mainChat.loadDefault).toHaveBeenCalled();
		expect(promptMocks.general.loadDefault).toHaveBeenCalled();
		expect(promptMocks.naming.loadDefault).toHaveBeenCalled();
		expect(result.systemPrompt).toBe(`MAIN SYSTEM\n\n${promptMocks.GENERAL}`);
	});

	it('honors a character naming rules override without loading the prompt', async () => {
		const result = await buildReliveInitialMessages({
			storyId: 's1',
			storyName: 'Story',
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			characterNamingRules: 'OVERRIDE NAMING',
		});

		expect(promptMocks.naming.loadByStory).not.toHaveBeenCalled();
		expect(promptMocks.naming.loadDefault).not.toHaveBeenCalled();
		expect(result.messages.at(-1)?.content).toContain('OVERRIDE NAMING');
	});

	it('appends scene director notes as the trailing user message when non-empty', async () => {
		const notes = '1. Keep Sera guarded.\n2. Mention the rain.';
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			mainChatSystemPrompt: 'MAIN {{generalInstructions}}',
			generalInstructions: '',
			directorNotes: notes,
		});

		expect(result.messages).toHaveLength(4);
		const last = result.messages.at(-1);
		expect(last?.role).toBe('user');
		expect(last?.content).toBe(`## ${ls('common.headers.directorNotes')}\n\n${ls('common.descriptions.directorNotes')}\n\n${notes}`);
	});

	it('omits scene director notes when empty, whitespace-only, or undefined', async () => {
		for (const directorNotes of [undefined, '', '   \n ']) {
			const result = await buildReliveInitialMessages({
				message: makeMessage(),
				worldContent: WORLD,
				previousActSummaries: [],
				mainChatSystemPrompt: 'MAIN {{generalInstructions}}',
				generalInstructions: '',
				directorNotes,
			});
			expect(result.messages).toHaveLength(3);
			expect(
				result.messages.some(
					(message) => typeof message.content === 'string' && message.content.includes(ls('common.headers.directorNotes'))
				)
			).toBe(false);
		}
	});

	it('builds the ephemeral turn director note message per locale and preserves dollar sequences', async () => {
		expect(buildReliveTurnDirectorNoteMessage('')).toBe('');
		expect(buildReliveTurnDirectorNoteMessage('   \n\t ')).toBe('');

		for (const locale of ['en', 'zh-Hant-HK'] as const) {
			await loadLocaleStrings(locale);
			try {
				const out = buildReliveTurnDirectorNoteMessage('  Make it rain $& $1 $$ now  ');
				expect(out).toBe(
					`## ${ls('common.headers.directorNotes')}\n\n${ls('relive.descriptions.turnDirectorNote')}\n\nMake it rain $& $1 $$ now`
				);
			} finally {
				await loadLocaleStrings('en');
			}
		}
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

	it('forwards hasPriorPlayerAction to the full-scene task prompt', async () => {
		promptMocks.fullTask.loadDefault.mockResolvedValueOnce('FULL TASK\n\n{{openingActionRule}}');
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
			hasPriorPlayerAction: true,
		});

		const roleMessage = result.messages.at(-1)?.content;
		expect(typeof roleMessage).toBe('string');
		expect(roleMessage as string).toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(roleMessage as string).toContain(`### ${ls('common.headers.playerResponse')}`);
		expect(roleMessage as string).not.toContain('{{openingActionRule}}');
	});

	it.each([undefined, null, '', '   \n '])('uses the full-scene task prompt when quotedPassage is %s', async (quotedPassage) => {
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			quotedPassage,
			worldContent: WORLD,
			previousActSummaries: [],
		});

		expect(promptMocks.fullTask.loadDefault).toHaveBeenCalledTimes(1);
		expect(promptMocks.quotedTask.loadDefault).not.toHaveBeenCalled();
		expect(promptMocks.quotedTask.loadByStory).not.toHaveBeenCalled();
		const roleMessage = result.messages.at(-1)?.content as string;
		expect(roleMessage).toContain('FULL TASK');
		expect(roleMessage).not.toContain('QUOTED TASK');
		expect(roleMessage).not.toContain('{{');
	});

	it('uses the quoted-passage task prompt, preserves quoted text verbatim, and never injects the opening action rule', async () => {
		const passage = 'Quoted $& $1 $$ {{scenesHeader}} prose.';
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			quotedPassage: passage,
			worldContent: WORLD,
			previousActSummaries: [],
			hasPriorPlayerAction: true,
		});

		expect(promptMocks.quotedTask.loadDefault).toHaveBeenCalledTimes(1);
		expect(promptMocks.fullTask.loadDefault).not.toHaveBeenCalled();
		expect(promptMocks.fullTask.loadByStory).not.toHaveBeenCalled();
		const roleMessage = result.messages.at(-1)?.content as string;
		expect(roleMessage).toContain('QUOTED TASK');
		expect(roleMessage).not.toContain('FULL TASK');
		expect(roleMessage).toContain(`### ${ls('relive.headers.quotedPassage')}`);
		expect(roleMessage).toContain(`> ${passage}`);
		expect(roleMessage).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
		expect(roleMessage).not.toContain(`### ${ls('common.headers.playerResponse')}`);
		expect(roleMessage).not.toContain('{{quotedPassage}}');
		expect(roleMessage).not.toContain('{{quotedPassageHeader}}');
		expect(roleMessage).not.toContain('{{openingActionRule}}');
		expect(roleMessage).not.toContain('{{characterNamingRules}}');
		expect(roleMessage).not.toContain('{{originalSceneHeader}}');
		expect(roleMessage).not.toMatch(/(?:\r?\n){3,}/);
	});
});

describe('shipped relive prompts resolve cleanly across locales', () => {
	const shippedPrompts = [
		{
			locale: 'en',
			roleTemplate: enRolePrompt,
			fullTaskTemplate: enFullSceneTaskPrompt,
			quotedTaskTemplate: enQuotedPassageTaskPrompt,
			namingRules: enNamingRules,
		},
		{
			locale: 'zh-Hant-HK',
			roleTemplate: zhRolePrompt,
			fullTaskTemplate: zhFullSceneTaskPrompt,
			quotedTaskTemplate: zhQuotedPassageTaskPrompt,
			namingRules: zhNamingRules,
		},
	];
	const shippedCompilePrompts = [
		{ locale: 'en', template: enCompilePrompt },
		{ locale: 'zh-Hant-HK', template: zhCompilePrompt },
	];

	it.each(shippedPrompts)('$locale relive-role-prompt.md is a shared role preamble with no task content', ({ roleTemplate }) => {
		const lines = roleTemplate.split('\n');
		expect(lines).not.toContain('# Task');
		expect(lines).not.toContain('# 任務');
		expect(roleTemplate).not.toContain('{{openingActionRule}}');
		expect(roleTemplate).not.toContain('{{quotedPassage}}');
		expect(roleTemplate).not.toContain('{{playerResponseHeader}}');
	});

	it.each(shippedPrompts)(
		'$locale relive-full-scene-task-prompt.md resolves cleanly with and without a prior player action',
		async ({ locale, roleTemplate, fullTaskTemplate, namingRules }) => {
			await loadLocaleStrings(locale);
			const openingAction = resolveRelivePromptHeaders(ls('relive.descriptions.openingAction'));
			for (const hasPriorPlayerAction of [false, true]) {
				const out = composeRelivePrompt(roleTemplate, fullTaskTemplate, {
					quotedPassage: null,
					hasPriorPlayerAction,
					characterNamingRules: namingRules,
				});

				expect(out).not.toMatch(/\{\{[^}]*\}\}/);
				expect(out).not.toContain('{{');
				expect(out).toContain(ls('relive.headers.originalScene'));
				expect(out).toContain(ls('common.headers.directorNotes'));
				expect(out).toContain(ls('common.headers.narrativeBody'));
				expect(out).toContain(ls('common.headers.cg'));
				expect(out).not.toContain('common.headers.');
				expect(out).not.toMatch(/(?:\r?\n){3,}/);
				expect(out).toContain(locale === 'en' ? 'proactive or aggressive' : '主動或強硬');
				expect(out).toContain('evaluate-risk');
				expect(out).toContain('suggest-character-name');
				expect(out).not.toContain('introduce-character');
				expect(out).not.toMatch(/light novel|trope|shuffle|random/i);
				expect(out).not.toContain(ls('relive.headers.quotedPassage'));
				expect(out).not.toContain(locale === 'en' ? 'quoted passage' : '引用段落');
				if (hasPriorPlayerAction) {
					expect(out).toContain(openingAction);
					expect(out).toContain(`### ${ls('common.headers.playerResponse')}`);
				} else {
					expect(out).not.toContain(openingAction);
					expect(out).not.toContain(locale === 'en' ? 'committed opening action' : '開場行動');
					expect(out).not.toContain(locale === 'en' ? 'specified below' : '下方指定');
				}
			}
		}
	);

	it.each(shippedPrompts)(
		'$locale relive-quoted-passage-task-prompt.md resolves cleanly anchored to the nearest protagonist decision point',
		async ({ locale, roleTemplate, quotedTaskTemplate, namingRules }) => {
			await loadLocaleStrings(locale);
			const passage = 'Quoted $& $1 $$ prose.';
			const out = composeRelivePrompt(roleTemplate, quotedTaskTemplate, {
				quotedPassage: passage,
				hasPriorPlayerAction: true,
				characterNamingRules: namingRules,
			});

			expect(out).not.toMatch(/\{\{[^}]*\}\}/);
			expect(out).not.toContain('{{');
			expect(out).toContain(`### ${ls('relive.headers.quotedPassage')}`);
			expect(out).toContain(`> ${passage}`);
			expect(out).toContain(ls('relive.headers.originalScene'));
			expect(out).not.toContain(`### ${ls('common.headers.playerResponse')}`);
			expect(out).not.toContain(resolveRelivePromptHeaders(ls('relive.descriptions.openingAction')));
			expect(out).toContain(locale === 'en' ? 'nearest protagonist decision point' : '最近的主角決定點');
			expect(out).toContain(locale === 'en' ? 'Preserve Earlier Text' : '保留先前原文');
			expect(out).toContain(locale === 'en' ? 'setting reference' : '場景背景參考');
			expect(out).toContain(locale === 'en' ? 'no later decision remains' : '已無主角決定');
			expect(out).not.toContain('common.headers.');
			expect(out).not.toMatch(/(?:\r?\n){3,}/);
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
			expect(out).toContain(ls('common.headers.directorNotes'));
			expect(out).toContain(ls('common.headers.narrativeBody'));
			expect(out).toContain(ls('common.headers.cg'));
			expect(out).toContain(ls('common.headers.worldContent'));
			expect(out).not.toContain('common.headers.');
		}
	);
});
