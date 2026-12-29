import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const promptMocks = vi.hoisted(() => ({
	system: {
		loadByStory: vi.fn(async () => 'SYSTEM PROMPT'),
		loadDefault: vi.fn(async () => 'SYSTEM PROMPT'),
	},
	context: {
		loadByStory: vi.fn(async () => '{{sceneContext}}{{quotedPassage}}\n\nBEGIN'),
		loadDefault: vi.fn(async () => '{{sceneContext}}{{quotedPassage}}\n\nBEGIN'),
	},
	general: {
		loadByStory: vi.fn(async () => 'LOADED GENERAL'),
		loadDefault: vi.fn(async () => 'LOADED GENERAL'),
	},
}));

vi.mock('#lib/fs/prompts.ts', () => ({
	reliveSystemPromptLoader: promptMocks.system,
	reliveContextTemplateLoader: promptMocks.context,
	generalInstructionsLoader: promptMocks.general,
}));

import { buildReliveInitialMessages, fillReliveContext } from '#lib/features/relive/relive-context.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import enTemplate from '../../../fs/en/prompts/relive/relive-context-template.md?raw';
import zhTemplate from '../../../fs/zh-Hant-HK/prompts/relive/relive-context-template.md?raw';

const TEMPLATE = '{{sceneContext}}{{quotedPassage}}\n\nBEGIN RELIVE.';
const WORLD = 'The city runs on captured starlight.';
const GENERAL = 'Write with restraint and sensory clarity.';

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

function fill(
	overrides: Partial<UIMessage> = {},
	options: {
		quotedPassage?: string;
		worldContent?: string;
		generalInstructions?: string;
		previousActSummaries?: { actNumber: number; summary: string }[];
	} = {}
): string {
	return fillReliveContext(TEMPLATE, {
		message: makeMessage(overrides),
		quotedPassage: options.quotedPassage ?? '',
		worldContent: options.worldContent ?? WORLD,
		previousActSummaries: options.previousActSummaries ?? [],
		generalInstructions: options.generalInstructions ?? GENERAL,
	});
}

beforeAll(async () => {
	await loadLocaleStrings('en');
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe('fillReliveContext', () => {
	it('renders the scene context header, scene number, and title', () => {
		const out = fill();
		expect(out).toContain(ls('relive.headers.sceneContext'));
		expect(out).toContain(ls('common.labels.sceneWithNumber', { sceneNumber: 7 }));
		expect(out).toContain('7');
		expect(out).toContain(ls('common.headers.sceneTitle'));
		expect(out).toContain('The Lantern Gallery');
	});

	it('includes background, parsed narrative body, and CG; prefers narrative body over raw content', () => {
		const out = fill();
		expect(out).toContain(ls('common.headers.background'));
		expect(out).toContain('Fog presses against the gallery windows.');
		expect(out).toContain(ls('common.headers.narrativeBody'));
		expect(out).toContain('Sera steps into the gallery.');
		expect(out).not.toContain('Raw content body');
		expect(out).toContain(ls('common.headers.cg'));
		expect(out).toContain('Low angle on Sera in the doorway.');
	});

	it('falls back to raw content when the narrative body is empty', () => {
		const variables = { ...makeMessage().variables, narrativeBody: '   ' } as UIMessage['variables'];
		const out = fill({ variables, content: 'Fallback body' });
		expect(out).toContain('Fallback body');
	});

	it('includes act summary, Story So Far, general instructions, and world content under localized headers', () => {
		const out = fill(
			{ actSummary: 'Act 2 summary.' },
			{
				previousActSummaries: [
					{ actNumber: 1, summary: 'The gate fell.' },
					{ actNumber: 2, summary: 'The city burned.' },
				],
			}
		);
		expect(out).toContain(ls('common.headers.actSummary'));
		expect(out).toContain('Act 2 summary.');
		expect(out).toContain(ls('common.headers.storySoFar'));
		expect(out).toContain('Act 1');
		expect(out).toContain('The gate fell.');
		expect(out).toContain('The city burned.');
		expect(out.indexOf('The gate fell.')).toBeLessThan(out.indexOf('The city burned.'));
		expect(out).toContain(ls('relive.headers.generalInstructions'));
		expect(out).toContain(GENERAL);
		expect(out).toContain(ls('common.headers.worldContent'));
		expect(out).toContain(WORLD);
	});

	it('orders sections: title, background, narrative body, CG, act summary, Story So Far, general instructions, world', () => {
		const out = fill({ actSummary: 'Act 2 summary.' }, { previousActSummaries: [{ actNumber: 1, summary: 'The gate fell.' }] });
		const markers = [
			ls('common.headers.sceneTitle'),
			ls('common.headers.background'),
			ls('common.headers.narrativeBody'),
			ls('common.headers.cg'),
			ls('common.headers.actSummary'),
			ls('common.headers.storySoFar'),
			ls('relive.headers.generalInstructions'),
			ls('common.headers.worldContent'),
		];
		const indexes = markers.map((marker) => out.indexOf(marker));
		for (const index of indexes) expect(index).toBeGreaterThanOrEqual(0);
		expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
	});

	it('never includes the scene plot', () => {
		const out = fill({ scenePlot: 'PLOTMARKER Sera enters the gallery.' });
		expect(out).not.toContain('PLOTMARKER');
	});

	it('omits empty optional sections', () => {
		const variables = {
			sceneTitle: null,
			background: '  ',
			narrativeBody: 'Only body.',
			cg: '',
			turnOfEvents: null,
			gameData: null,
		} as UIMessage['variables'];
		const out = fillReliveContext(TEMPLATE, {
			message: makeMessage({ variables, sceneNumber: undefined as unknown as number, content: '' }),
			quotedPassage: '',
			worldContent: '',
			previousActSummaries: [],
			generalInstructions: '',
		});
		expect(out).toContain(ls('common.headers.narrativeBody'));
		expect(out).not.toContain(ls('common.headers.sceneTitle'));
		expect(out).not.toContain(ls('common.headers.background'));
		expect(out).not.toContain(ls('common.headers.cg'));
		expect(out).not.toContain(ls('common.headers.actSummary'));
		expect(out).not.toContain(ls('common.headers.storySoFar'));
		expect(out).not.toContain(ls('relive.headers.generalInstructions'));
		expect(out).not.toContain(ls('common.headers.worldContent'));
	});

	it('omits the scene context section when nothing is available', () => {
		const out = fillReliveContext(TEMPLATE, {
			message: makeMessage({ sceneNumber: undefined as unknown as number, content: '', variables: undefined }),
			worldContent: '',
			previousActSummaries: [],
			generalInstructions: '',
		});
		expect(out).not.toContain(ls('relive.headers.sceneContext'));
		expect(out.trimEnd().endsWith('BEGIN RELIVE.')).toBe(true);
	});

	it('formats the quoted passage directive with a header, blockquote, and instructions', () => {
		const out = fill({}, { quotedPassage: 'Sera did not draw her blade.\nEven so, the room went quiet.' });
		expect(out).toContain(ls('relive.headers.quotedPassage'));
		expect(out).toContain('> Sera did not draw her blade.\n> Even so, the room went quiet.');
		expect(out).toContain(ls('relive.descriptions.quotedPassage'));
	});

	it('treats a whitespace-only quoted passage as absent', () => {
		const out = fill({}, { quotedPassage: '  \n ' });
		expect(out).not.toContain(ls('relive.headers.quotedPassage'));
		expect(out).not.toContain(ls('relive.descriptions.quotedPassage'));
	});

	it('preserves replacement patterns in prose without substituting them', () => {
		const out = fillReliveContext(TEMPLATE, {
			message: makeMessage({ actSummary: "Costs $$5, $&, $`, $' here" }),
			quotedPassage: "Quoted $& and $'",
			worldContent: "World prices: $& and $'",
			previousActSummaries: [],
			generalInstructions: 'General $` text',
		});
		expect(out).toContain("Costs $$5, $&, $`, $' here");
		expect(out).toContain("> Quoted $& and $'");
		expect(out).toContain("World prices: $& and $'");
		expect(out).toContain('General $` text');
		expect(out).not.toContain('{{sceneContext}}');
		expect(out).not.toContain('{{quotedPassage}}');
	});
});

describe('shipped relive context templates match the fill contract', () => {
	const shipped = [
		{ name: 'en', template: enTemplate },
		{ name: 'zh-Hant-HK', template: zhTemplate },
	];

	it.each(shipped)('$name declares each placeholder exactly once', ({ template }) => {
		expect(template.split('{{sceneContext}}').length - 1).toBe(1);
		expect(template.split('{{quotedPassage}}').length - 1).toBe(1);
	});

	it.each(shipped)('$name fills scene context, general instructions, and quoted passage', ({ template }) => {
		const out = fillReliveContext(template, {
			message: makeMessage({ actSummary: 'Act summary.' }),
			quotedPassage: 'A quoted line.',
			worldContent: 'World doc.',
			previousActSummaries: [{ actNumber: 1, summary: 'Prior act.' }],
			generalInstructions: 'General doc.',
		});
		expect(out).not.toContain('{{');
		expect(out).toContain('The Lantern Gallery');
		expect(out).toContain('Fog presses against the gallery windows.');
		expect(out).toContain('Sera steps into the gallery.');
		expect(out).toContain('Low angle on Sera in the doorway.');
		expect(out).toContain('Act summary.');
		expect(out).toContain('Prior act.');
		expect(out).toContain('General doc.');
		expect(out).toContain('World doc.');
		expect(out).toContain('> A quoted line.');
	});

	it.each(shipped)('$name drops the quoted passage header when no passage is provided', ({ template }) => {
		const out = fillReliveContext(template, {
			message: makeMessage(),
			quotedPassage: '',
			worldContent: '',
			previousActSummaries: [],
			generalInstructions: '',
		});
		expect(out).not.toContain('{{');
		expect(out).not.toContain(ls('relive.headers.quotedPassage'));
	});
});

describe('buildReliveInitialMessages', () => {
	it('loads prompt templates by story and returns the system prompt plus a hidden user context message', async () => {
		const result = await buildReliveInitialMessages({
			storyId: 's1',
			storyName: 'Story',
			message: makeMessage(),
			quotedPassage: 'Quoted line.',
			worldContent: WORLD,
			previousActSummaries: [],
			generalInstructions: GENERAL,
		});

		expect(promptMocks.system.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(promptMocks.context.loadByStory).toHaveBeenCalledWith('s1', 'Story');
		expect(result.systemPrompt).toBe('SYSTEM PROMPT');
		expect(result.messages).toHaveLength(1);
		expect(result.messages[0].role).toBe('user');
		const content = typeof result.messages[0].content === 'string' ? result.messages[0].content : '';
		expect(content).toContain('The Lantern Gallery');
		expect(content).toContain('> Quoted line.');
		expect(content).toContain(GENERAL);
		expect(content).toContain(WORLD);
	});

	it('falls back to default prompt loaders and loads general instructions when not provided', async () => {
		const result = await buildReliveInitialMessages({
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [],
		});

		expect(promptMocks.system.loadDefault).toHaveBeenCalled();
		expect(promptMocks.context.loadDefault).toHaveBeenCalled();
		expect(promptMocks.general.loadDefault).toHaveBeenCalled();
		const content = typeof result.messages[0].content === 'string' ? result.messages[0].content : '';
		expect(content).toContain('LOADED GENERAL');
	});
});
