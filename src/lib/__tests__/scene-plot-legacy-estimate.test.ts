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
	it('removes an English legacy footer without touching the plan body', () => {
		const result = stripLegacyScenePlotEstimate(`${BODY}\n\n## Estimated length\n\n7`);

		expect(result).toBe(BODY);
		expect(result).toContain('for 3 scenes');
		expect(result).toContain('twice in 12 scenes');
	});

	it('removes a zh-Hant-HK legacy footer without touching the plan body', () => {
		expect(stripLegacyScenePlotEstimate(`${BODY}\n\n## 預計長度\n\n7`)).toBe(BODY);
	});

	it('removes legacy sections from the middle and the start without eating neighboring headings', () => {
		const following = '## Open Threads\n\n- **Thread:** Keep the door open.';
		expect(stripLegacyScenePlotEstimate(`${BODY}\n\n## Estimated length\n\n7\n\n${following}`)).toBe(`${BODY}\n\n${following}`);
		expect(stripLegacyScenePlotEstimate(`## Estimated length\n\n12\n\n${BODY}`)).toBe(BODY);
	});

	it('removes every repeated legacy section', () => {
		const repeated = `${BODY}\n\n## Estimated length\n\n7\n\n## 預計長度\n\n9\n\n## Estimated length: 12`;

		expect(stripLegacyScenePlotEstimate(repeated)).toBe(BODY);
	});

	it.each([
		'## Estimated length: 7',
		'- **Estimated length:** 7',
		'- Estimated length: 7',
		'**Estimated length:** 7',
		'Estimated length: 7',
		'## 預計長度: 7',
		'- **預計長度:** 7',
		'## Estimated length: about 10-15 scenes',
		'- **Estimated length:** about 10–15 scenes',
		'- Estimated length: 5 場景',
		'## 預計長度: 5 場景',
	])('removes inline legacy form %s', (footer) => {
		expect(stripLegacyScenePlotEstimate(`${BODY}\n\n${footer}`)).toBe(BODY);
	});

	it('leaves a plot with no estimate footer byte-identical and adds no default number', () => {
		expect(stripLegacyScenePlotEstimate(BODY)).toBe(BODY);
	});

	it('leaves prose that merely starts with the label untouched', () => {
		const prose = '## Estimated length of the siege\n\nThe wall stands for 9 scenes.';
		expect(stripLegacyScenePlotEstimate(prose)).toBe(prose);
	});

	it.each([
		'## Estimated length of the siege in 9 scenes',
		'- Estimated length of the expedition: 3 days',
		'- Estimated length: 3 days',
		'## Estimated length: 3 scenes of the siege',
	])('leaves descriptive prose that starts with the label untouched: %s', (line) => {
		const prose = `${BODY}\n\n${line}`;
		expect(stripLegacyScenePlotEstimate(prose)).toBe(prose);
	});

	it('only treats a Markdown heading as the start of a multiline legacy section', () => {
		for (const label of ['- **Estimated length:**', '**Estimated length:**', 'Estimated length:', '- Estimated length:']) {
			const prose = `${BODY}\n\n${label}\n\n7`;
			expect(stripLegacyScenePlotEstimate(prose), label).toBe(prose);
		}
	});

	it('handles CRLF line endings', () => {
		const crlfBody = BODY.replaceAll('\n', '\r\n');
		expect(stripLegacyScenePlotEstimate(`${crlfBody}\r\n\r\n## Estimated length\r\n\r\n7`)).toBe(crlfBody);
	});
});
