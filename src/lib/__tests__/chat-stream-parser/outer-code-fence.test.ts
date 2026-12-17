import { describe, expect, it } from 'vitest';
import { parseContent } from '#lib/utils/chat-stream-parser/parser.ts';
import type { OutputDescriptor } from '#lib/utils/chat-stream-parser/types.ts';
import { stripCodeFences } from '#lib/utils/strings.ts';

const activePlotThreads = ['The missing ledger', 'The midnight audit'];
const decisionContext = 'The answers are no longer optional.';
const decisions = [
	'Check the ledger before midnight',
	'Ask the keeper about the missing entry',
	'Meet the informant at the dock',
	'Wait for the next bell',
	'Leave the question for morning',
];

const gameDataMarkdown = [
	'## Game Data',
	'',
	'### Active Plot Threads',
	'',
	...activePlotThreads.map((thread) => `- ${thread}`),
	'',
	'### Decision Context',
	'',
	decisionContext,
	'',
	'### Decisions',
	'',
	...decisions.map((decision) => `- ${decision}`),
].join('\n');

const gameDataDescriptors: OutputDescriptor[] = [
	{
		outputPath: 'activePlotThreads',
		match: { type: 'list', listIndex: 0, parent: { type: 'header', content: 'Active Plot Threads' } },
		bodyOnly: true,
	},
	{
		outputPath: 'decisionContext',
		match: { type: 'header', content: 'Decision Context' },
		bodyOnly: true,
		currentLevelOnly: true,
	},
	{
		outputPath: 'decisions',
		match: { type: 'list', listIndex: 0, parent: { type: 'header', content: 'Decisions' } },
		bodyOnly: true,
	},
];

const narrativeBodyDescriptor: OutputDescriptor = {
	outputPath: 'narrativeBody',
	match: { type: 'header', content: 'Narrative Body' },
	bodyOnly: true,
};

function parseGameData(markdown: string): {
	activePlotThreads?: string[];
	decisionContext?: string;
	decisions?: string[];
} {
	return parseContent(markdown, gameDataDescriptors);
}

describe('whole-response code fences', () => {
	it.each([
		['a markdown language label', '```markdown', '```'],
		['a bare backtick fence', '```', '```'],
		['a tilde fence', '~~~markdown', '~~~'],
		['a longer closing fence', '````markdown', '`````'],
	])('extracts Game Data wrapped in %s', (_label, openingFence, closingFence) => {
		const response = [openingFence, gameDataMarkdown, closingFence].join('\n');

		const result = parseGameData(response);

		expect(result.decisions).toEqual(decisions);
		expect(result.decisionContext).toBe(decisionContext);
		expect(result.activePlotThreads).toEqual(activePlotThreads);
	});

	it('extracts Game Data wrapped in a CRLF fence with surrounding whitespace', () => {
		const response = `\r\n  \`\`\`markdown\r\n${gameDataMarkdown.replaceAll('\n', '\r\n')}\r\n\`\`\`\r\n\r\n`;

		const result = parseGameData(response);

		expect(result.decisions).toEqual(decisions);
		expect(result.decisionContext).toBe(decisionContext);
	});

	it('parses an unfenced response the same as a fenced one', () => {
		expect(parseGameData(gameDataMarkdown)).toEqual(parseGameData(`\`\`\`markdown\n${gameDataMarkdown}\n\`\`\``));
	});

	it('preserves an inner fenced code block while unwrapping the response', () => {
		const innerCodeBlock = ['```ts', 'const count = 5;', '```'].join('\n');
		const narrativeBody = `Before.\n\n${innerCodeBlock}\n\nAfter.`;
		const response = `\`\`\`\`markdown\n# Narrative Body\n\n${narrativeBody}\n\`\`\`\``;

		const result = parseContent(response, [narrativeBodyDescriptor]) as { narrativeBody: string };

		expect(result.narrativeBody).toContain(innerCodeBlock);
		expect(result.narrativeBody).toContain('After.');
	});

	it.each([
		['the same language', 'ts', 'ts'],
		['different languages', 'ts', 'json'],
	])('does not strip separate first and last fenced blocks with %s', (_label, firstLanguage, lastLanguage) => {
		const firstBlock = [`\`\`\`${firstLanguage}`, 'const x = 1;', '```'].join('\n');
		const lastBlock = [`\`\`\`${lastLanguage}`, '{"y": 2}', '```'].join('\n');
		const response = [firstBlock, '# Narrative Body', '', 'Hello.', '', lastBlock].join('\n');

		expect(stripCodeFences(response)).toBe(response);

		const result = parseContent(response, [narrativeBodyDescriptor]) as { narrativeBody: string };
		expect(result.narrativeBody).toContain('Hello.');
		expect(result.narrativeBody).toContain(lastBlock);
	});

	it('ignores fences of a different character when checking whether the wrapper has closed', () => {
		const narrativeBody = ['Before.', '', '~~~ts', 'const x = 1;', '~~~', '', 'After.'].join('\n');
		const response = `\`\`\`markdown\n# Narrative Body\n\n${narrativeBody}\n\`\`\``;

		expect(stripCodeFences(response)).toBe(`# Narrative Body\n\n${narrativeBody}`);
	});

	it('accepts closing fences indented by up to three spaces', () => {
		const narrativeBody = '# Narrative Body\n\nHello.';
		const response = `\`\`\`markdown\n${narrativeBody}\n   \`\`\``;

		expect(stripCodeFences(response)).toBe(narrativeBody);
	});

	it('does not accept closing fences indented by four spaces', () => {
		const narrativeBody = '# Narrative Body\n\nHello.';
		const response = `\`\`\`markdown\n${narrativeBody}\n    \`\`\``;

		expect(stripCodeFences(response)).toBe(response);
	});

	it('leaves a fenced body embedded under a header unstripped', () => {
		const innerCodeBlock = ['```ts', 'const count = 5;', '```'].join('\n');
		const response = `# Narrative Body\n${innerCodeBlock}`;

		const result = parseContent(response, [narrativeBodyDescriptor]) as { narrativeBody: string };

		expect(result.narrativeBody).toBe(innerCodeBlock);
	});

	it('unwraps only one whole-response fence', () => {
		const singleWrapped = `\`\`\`markdown\n${gameDataMarkdown}\n\`\`\``;
		const doubleWrapped = `\`\`\`\`markdown\n${singleWrapped}\n\`\`\`\``;

		expect(stripCodeFences(doubleWrapped)).toBe(singleWrapped);
		expect(parseGameData(doubleWrapped).decisions ?? []).toEqual([]);
	});

	it('returns fenced content unchanged when no descriptors are supplied', () => {
		const response = `\`\`\`markdown\n${gameDataMarkdown}\n\`\`\``;

		expect(parseContent(response)).toEqual({ output: response });
	});

	it.each([
		['prose before the fence', `Here is the result:\n\`\`\`markdown\n${gameDataMarkdown}\n\`\`\``],
		['prose after the fence', `\`\`\`markdown\n${gameDataMarkdown}\n\`\`\`\nHope this helps.`],
		['a header before the fence', `# Response\n\`\`\`markdown\n${gameDataMarkdown}\n\`\`\``],
		['an unclosed fence', `\`\`\`markdown\n${gameDataMarkdown}`],
	])('does not strip %s', (_label, response) => {
		expect(stripCodeFences(response)).toBe(response);
		expect(parseGameData(response).decisions ?? []).toEqual([]);
	});
});
