import { describe, expect, it } from 'vitest';
import { stripLegacyScenePlotEstimate } from '#lib/ai/scene-plot-legacy-estimate.ts';

const BODY = [
	'## Standalone Events',
	'',
	'- **Event:** Hold the gate through the night.',
	'- **Trigger:** The player refuses the bargain.',
	'- **Outcome:** The city closes its gates for 3 scenes.',
	'- **Prerequisite:** The patrol has not yet been bribed.',
	'- **Ending Alignment:** Pushes toward a bittersweet ending.',
	'',
	'## Chain Events',
	'',
	'1. **Event:** The bell rings twice in 12 scenes.',
].join('\n');

describe('stripLegacyScenePlotEstimate', () => {
	it('removes a trailing Markdown section with a single-integer body regardless of heading wording', () => {
		for (const heading of ['## Arbitrary heading', '## 任意標題', '### A completely invented label', '#### Deep notes ##']) {
			const result = stripLegacyScenePlotEstimate(`${BODY}\n\n${heading}\n\n7`);

			expect(result, heading).toBe(BODY);
			expect(result).toContain('for 3 scenes');
			expect(result).toContain('twice in 12 scenes');
		}
	});

	it('allows whitespace around the integer body and trailing blank lines', () => {
		expect(stripLegacyScenePlotEstimate(`${BODY}\n\n## Whatever\n\n  2  \n\n\n`)).toBe(BODY);
		expect(stripLegacyScenePlotEstimate(`${BODY}\n\n## Whatever\n7`)).toBe(BODY);
	});

	it('removes every repeated trailing numeric section', () => {
		const repeated = `${BODY}\n\n## First arbitrary heading\n\n7\n\n## 第二個任意標題\n\n9\n\n## Third\n\n12`;

		expect(stripLegacyScenePlotEstimate(repeated)).toBe(BODY);
	});

	it.each([
		['prose body', `${BODY}\n\n## Arbitrary heading\n\nThis section explains the ending in 9 scenes.`],
		['nonnumeric body', `${BODY}\n\n## Arbitrary heading\n\nseven`],
		['numeric body with extra text', `${BODY}\n\n## Arbitrary heading\n\n2 scenes`],
		['multiple numeric lines', `${BODY}\n\n## Arbitrary heading\n\n7\n9`],
		['an empty body', `${BODY}\n\n## Arbitrary heading`],
	])('preserves a trailing heading whose body is not a single plain integer (%s)', (_name, text) => {
		expect(stripLegacyScenePlotEstimate(text)).toBe(text);
	});

	it('does not remove a plain trailing integer when no Markdown heading introduces it', () => {
		const text = `${BODY}\n\n7`;
		expect(stripLegacyScenePlotEstimate(text)).toBe(text);
	});

	it('only removes sections at EOF, leaving earlier numeric sections intact', () => {
		const text = `${BODY}\n\n## An earlier numeric appendix\n\n4\n\n## Closing thoughts\n\nStill narrative prose.`;
		expect(stripLegacyScenePlotEstimate(text)).toBe(text);
	});

	it('does not special-case old inline labeled forms or headings that merely mention a label', () => {
		for (const footer of [
			'- **Estimated length:** 7',
			'Estimated length: 7',
			'## Estimated length: 7',
			'## 預計長度: 7',
			'## Estimated length of the siege in 9 scenes',
			'- Estimated length of the expedition: 3 days',
		]) {
			const text = `${BODY}\n\n${footer}`;
			expect(stripLegacyScenePlotEstimate(text), footer).toBe(text);
		}
	});

	it('leaves a plot with no trailing numeric section byte-identical', () => {
		expect(stripLegacyScenePlotEstimate(BODY)).toBe(BODY);
	});

	it('handles CRLF line endings', () => {
		const crlfBody = BODY.replaceAll('\n', '\r\n');
		expect(stripLegacyScenePlotEstimate(`${crlfBody}\r\n\r\n## Arbitrary heading\r\n\r\n7`)).toBe(crlfBody);
	});
});
