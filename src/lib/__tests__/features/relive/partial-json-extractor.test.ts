import { describe, expect, it } from 'vitest';
import { createJsonStringFieldExtractor } from '#lib/features/relive/partial-json-extractor.ts';

const TARGET_KEYS = ['narrativeSegment', 'endingSegment', 'narrativeBody'] as const;

function pushChunks(chunks: readonly string[]): { deltas: string[]; value: string } {
	const extractor = createJsonStringFieldExtractor(TARGET_KEYS);
	const deltas: string[] = [];
	for (const chunk of chunks) {
		const delta = extractor.push(chunk);
		if (delta !== null) deltas.push(delta);
	}
	return { deltas, value: extractor.getValue() };
}

function pushChars(json: string): { deltas: string[]; value: string } {
	return pushChunks(Array.from(json));
}

describe('createJsonStringFieldExtractor', () => {
	it('decodes escaped quotes, newlines, tabs, slashes, and backslashes', () => {
		const json = '{"choices":["a","b","c","d"],"narrativeSegment":"She said, \\"Run!\\"\\nThen\\tstopped.\\\\ \\/ end"}';
		const { deltas, value } = pushChars(json);
		const expected = 'She said, "Run!"\nThen\tstopped.\\ / end';
		expect(value).toBe(expected);
		expect(deltas.join('')).toBe(expected);
	});

	it('decodes \\uXXXX escapes split across single-character chunks', () => {
		const json = '{"narrativeSegment":"A\\u4E2D\\u6587B"}';
		const { deltas, value } = pushChars(json);
		expect(value).toBe('A中文B');
		expect(deltas.join('')).toBe('A中文B');
	});

	it('combines UTF-16 surrogate pairs split across arbitrary chunk boundaries', () => {
		const json = '{"narrativeSegment":"A\\uD83D\\uDE00C"}';
		const { deltas, value } = pushChars(json);
		expect(value).toBe('A😀C');
		expect(deltas.join('')).toBe('A😀C');
		// The high surrogate is buffered until its low surrogate arrives, so the
		// emoji is emitted as one complete delta rather than a lone surrogate.
		expect(deltas).toContain('😀');
	});

	it('combines raw surrogate pairs split across chunk boundaries', () => {
		const chunks = ['{"narrativeSegment":"', '你', '\uD83D', '\uDE00', '好', '"}'];
		const { deltas, value } = pushChunks(chunks);
		expect(value).toBe('你😀好');
		expect(deltas.join('')).toBe('你😀好');
		expect(deltas).toContain('😀');
	});

	it('handles CJK text streamed in small chunks', () => {
		const json = '{"narrativeSegment":"青燈古巷，紙傘微斜。雨聲漸遠。"}';
		const { deltas, value } = pushChars(json);
		expect(value).toBe('青燈古巷，紙傘微斜。雨聲漸遠。');
		expect(deltas.join('')).toBe(value);
	});

	it('handles target keys appearing after unrelated arrays and objects', () => {
		const json =
			'{"choices":[{"narrativeSegment":"nested choice"},["narrativeBody"]],"cg":"glow","narrativeSegment":"Actual prose","outcome":"original_ending"}';
		const { deltas, value } = pushChars(json);
		expect(value).toBe('Actual prose');
		expect(deltas.join('')).toBe('Actual prose');
	});

	it('ignores nested objects whose keys match target keys', () => {
		const extractor = createJsonStringFieldExtractor(['narrativeSegment', 'endingSegment']);
		expect(extractor.push('{"outcome":{"narrativeSegment":"NESTED"},"endingSegment":"Top-level ending"}')).toBe('Top-level ending');
		expect(extractor.push('{"outcome":{"narrativeSegment":"ONLY NESTED"}}')).toBeNull();
		expect(extractor.getValue()).toBe('Top-level ending');
	});

	it('ignores non-target keys and non-string target values', () => {
		const extractor = createJsonStringFieldExtractor(['narrativeSegment']);
		expect(extractor.push('{"narrativeSegment":null,"endingSegment":"skip","choices":["a","b"]}')).toBeNull();
		expect(extractor.getValue()).toBe('');
		extractor.reset();
		expect(extractor.push('{"narrativeSegment":"after"}')).toBe('after');
	});

	it('captures the first matching top-level target key regardless of key order', () => {
		const json = '{"endingSegment":"The end.","narrativeSegment":"Opening."}';
		const { value } = pushChars(json);
		expect(value).toBe('The end.');
	});

	it('supports multiple reset cycles without leaking state', () => {
		const extractor = createJsonStringFieldExtractor(TARGET_KEYS);
		expect(extractor.push('{"narrativeSegment":"first')).toBe('first');
		expect(extractor.push('"}')).toBeNull();
		expect(extractor.getValue()).toBe('first');

		extractor.reset();
		expect(extractor.getValue()).toBe('');
		expect(extractor.push('{"choices":["a","b"],"narrativeBody":"second')).toBe('second');
		expect(extractor.getValue()).toBe('second');

		extractor.reset();
		expect(extractor.getValue()).toBe('');
		expect(extractor.push('{"endingSegment":"third"}')).toBe('third');
		expect(extractor.getValue()).toBe('third');
	});

	it('returns null while waiting inside chunk-split escapes and after the object closes', () => {
		const extractor = createJsonStringFieldExtractor(['narrativeSegment']);
		expect(extractor.push('{"narrativeSegment":"')).toBeNull();
		expect(extractor.push('go')).toBe('go');
		expect(extractor.push('\\')).toBeNull();
		expect(extractor.push('n')).toBe('\n');
		expect(extractor.push('\\u4E')).toBeNull();
		expect(extractor.push('2D')).toBe('中');
		expect(extractor.push('"}')).toBeNull();
		expect(extractor.push('{"narrativeSegment":"ignored after close"}')).toBeNull();
		expect(extractor.getValue()).toBe('go\n中');
	});

	it('tolerates malformed JSON and incomplete chunks without throwing', () => {
		const extractor = createJsonStringFieldExtractor(TARGET_KEYS);
		expect(extractor.push('not json at all')).toBeNull();
		expect(() => extractor.push('{"choices":[1,{"x":"y"}')).not.toThrow();

		const malformed = createJsonStringFieldExtractor(TARGET_KEYS);
		expect(() => malformed.push('{"narrativeSegment":"broken \\uZZZZ tail"}')).not.toThrow();
		expect(malformed.getValue()).toBe('broken ZZZZ tail');
	});
});
