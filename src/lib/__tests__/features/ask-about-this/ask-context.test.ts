import { describe, expect, it } from 'vitest';
import { buildAskHistory, fillAskContext } from '#lib/features/ask-about-this/ask-context.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import enTemplate from '../../../fs/en/prompts/ask/ask-context-template.md?raw';
import zhTemplate from '../../../fs/zh-Hant-HK/prompts/ask/ask-context-template.md?raw';

const TEMPLATE = '{{sceneContext}}{{excerpt}}\n\nAnswer from this context only.';
const WORLD = 'The city runs on captured starlight.';

function makeMessage(overrides: Partial<UIMessage> = {}): UIMessage {
	return {
		id: 'm1',
		role: 'assistant',
		content: 'Raw content body',
		sceneNumber: 7,
		variables: { sceneTitle: 'The Lantern Gallery', narrativeBody: 'Sera steps into the gallery.' } as UIMessage['variables'],
		...overrides,
	};
}

function fill(message: UIMessage, excerpt = '', worldContent = WORLD): string {
	return fillAskContext(TEMPLATE, { excerpt, message, worldContent, previousActSummaries: [] });
}

describe('fillAskContext', () => {
	it('renders the localized scene context header above the scene label', () => {
		const out = fill(makeMessage());
		expect(out).toContain('ask.headers.sceneContext');
		expect(out).toContain('common.labels.sceneWithNumber');
		expect(out).toContain('The Lantern Gallery');
	});

	it('embeds the full narrative body rather than the raw content', () => {
		const out = fill(makeMessage());
		expect(out).toContain('Sera steps into the gallery.');
		expect(out).not.toContain('Raw content body');
	});

	it('falls back to the raw content when the narrative body is empty', () => {
		const variables = { sceneTitle: null, narrativeBody: '   ' } as UIMessage['variables'];
		const out = fill(makeMessage({ variables, content: 'Fallback body' }));
		expect(out).toContain('Fallback body');
	});

	it('includes the act summary and the world document under localized headers', () => {
		const out = fill(makeMessage({ actSummary: 'Act 2 summary.' }));
		expect(out).toContain('common.headers.actSummary');
		expect(out).toContain('Act 2 summary.');
		expect(out).toContain('common.headers.worldContent');
		expect(out).toContain(WORLD);
	});

	it('renders prior-act summaries under the Story So Far header', () => {
		const out = fillAskContext(TEMPLATE, {
			excerpt: '',
			message: makeMessage(),
			worldContent: WORLD,
			previousActSummaries: [
				{ actNumber: 1, summary: 'The gate fell.' },
				{ actNumber: 2, summary: 'The city burned.' },
			],
		});
		expect(out).toContain('common.headers.storySoFar');
		expect(out).toContain('common.labels.actWithNumber');
		expect(out).toContain('The gate fell.');
		expect(out).toContain('The city burned.');
		expect(out.indexOf('The gate fell.')).toBeLessThan(out.indexOf('The city burned.'));
	});

	it('omits the Story So Far section when there are no prior acts', () => {
		const out = fill(makeMessage());
		expect(out).not.toContain('common.headers.storySoFar');
	});

	it('orders the sections: Act Summary, Story So Far, World Content', () => {
		const out = fillAskContext(TEMPLATE, {
			excerpt: '',
			message: makeMessage({ actSummary: 'Act 2 summary.' }),
			worldContent: WORLD,
			previousActSummaries: [{ actNumber: 1, summary: 'The gate fell.' }],
		});
		const actIndex = out.indexOf('common.headers.actSummary');
		const storySoFarIndex = out.indexOf('common.headers.storySoFar');
		const worldIndex = out.indexOf('common.headers.worldContent');
		expect(actIndex).toBeGreaterThanOrEqual(0);
		expect(actIndex).toBeLessThan(storySoFarIndex);
		expect(storySoFarIndex).toBeLessThan(worldIndex);
	});

	it('never includes the scene plot', () => {
		const out = fill(makeMessage({ scenePlot: 'PLOTMARKER Sera enters the gallery.' }));
		expect(out).not.toContain('PLOTMARKER');
	});

	it('omits the world section when the world document is empty', () => {
		const out = fill(makeMessage(), '', '');
		expect(out).not.toContain('common.headers.worldContent');
		expect(out).toContain('ask.headers.sceneContext');
	});

	it('omits the scene context section entirely when nothing is available', () => {
		const out = fill(makeMessage({ sceneNumber: undefined as unknown as number, content: '', variables: undefined }), '', '');
		expect(out).not.toContain('ask.headers.sceneContext');
		expect(out.trimEnd().endsWith('Answer from this context only.')).toBe(true);
	});

	it('renders the localized excerpt header and blockquotes every line', () => {
		const out = fill(makeMessage(), 'Sera did not draw her blade.\nEven so, the room went quiet.');
		expect(out).toContain('ask.headers.quotedExcerpt');
		expect(out).toContain('> Sera did not draw her blade.\n> Even so, the room went quiet.');
	});

	it('leaves the template intact when the excerpt is empty', () => {
		const out = fill(makeMessage(), '');
		expect(out).not.toContain('ask.headers.quotedExcerpt');
		expect(out).not.toContain('> ');
		expect(out.trimEnd().endsWith('Answer from this context only.')).toBe(true);
		expect(out).not.toContain('{{excerpt}}');
		expect(out).not.toContain('{{sceneContext}}');
	});

	it('treats a whitespace-only excerpt as no excerpt', () => {
		const out = fill(makeMessage(), '  \n ');
		expect(out).not.toContain('ask.headers.quotedExcerpt');
		expect(out).not.toContain('{{excerpt}}');
	});

	it('embeds replacement patterns in the context without substituting them', () => {
		const out = fillAskContext(TEMPLATE, {
			excerpt: "costs $$5, $&, $`, $' here",
			message: makeMessage(),
			worldContent: "World prices: $& and $'",
			previousActSummaries: [],
		});
		expect(out).toContain("> costs $$5, $&, $`, $' here");
		expect(out).toContain("World prices: $& and $'");
		expect(out).toContain('Answer from this context only.');
		expect(out).not.toContain('{{excerpt}}');
		expect(out).not.toContain('{{sceneContext}}');
	});
});

describe('shipped templates match the fill contract', () => {
	const shipped = [
		{ name: 'en', template: enTemplate },
		{ name: 'zh-Hant-HK', template: zhTemplate },
	];

	it.each(shipped)('$name declares each placeholder exactly once', ({ template }) => {
		expect(template.split('{{excerpt}}').length - 1).toBe(1);
		expect(template.split('{{sceneContext}}').length - 1).toBe(1);
	});

	it.each(shipped)('$name fills the excerpt, scene and world document', ({ template }) => {
		const out = fillAskContext(template, {
			excerpt: 'A quoted line.',
			message: makeMessage(),
			worldContent: 'World doc.',
			previousActSummaries: [],
		});
		expect(out).not.toContain('{{');
		expect(out).toContain('A quoted line.');
		expect(out).toContain('World doc.');
	});

	it.each(shipped)('$name drops the excerpt header when the excerpt is empty', ({ template }) => {
		const out = fillAskContext(template, { excerpt: '', message: makeMessage(), worldContent: '', previousActSummaries: [] });
		expect(out).not.toContain('{{');
		expect(out).not.toContain('ask.headers.quotedExcerpt');
	});
});

describe('buildAskHistory', () => {
	it('prepends the hidden context as a user message and maps the thread', () => {
		const history = buildAskHistory('CTX', [
			{ role: 'user', content: 'q1' },
			{ role: 'assistant', content: 'a1' },
		]);
		expect(history).toEqual([
			{ role: 'user', content: 'CTX' },
			{ role: 'user', content: 'q1' },
			{ role: 'assistant', content: 'a1' },
		]);
	});
});
