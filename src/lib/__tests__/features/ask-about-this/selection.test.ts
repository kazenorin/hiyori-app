import { describe, expect, it } from 'vitest';
import { expandOffsetsToWordEdges, sentenceBoundsAt, splitSentences } from '#lib/features/ask-about-this/selection.ts';

describe('splitSentences', () => {
	it('splits on terminal punctuation', () => {
		expect(splitSentences('She paused. The door opened! Really?')).toEqual(['She paused.', 'The door opened!', 'Really?']);
	});
	it('keeps closing quotes attached to the sentence', () => {
		expect(splitSentences('He said "go." Then he left.')).toEqual(['He said "go."', 'Then he left.']);
	});
	it('does not split on abbreviations without terminal punctuation', () => {
		expect(splitSentences('One two three')).toEqual(['One two three']);
	});
	it('treats consecutive terminal punctuation as one boundary', () => {
		expect(splitSentences('Wait... what is that?')).toEqual(['Wait...', 'what is that?']);
		expect(splitSentences('Really?! Yes.')).toEqual(['Really?!', 'Yes.']);
	});
});

describe('sentenceBoundsAt', () => {
	const text = 'She paused. The door opened! Really?';
	it('returns the sentence containing the offset', () => {
		expect(sentenceBoundsAt(text, 15)).toEqual({ start: 12, end: 28 });
	});
	it('returns the first sentence for offset 0', () => {
		expect(sentenceBoundsAt(text, 0)).toEqual({ start: 0, end: 11 });
	});
	it('returns the trailing fragment when no terminal punctuation follows', () => {
		expect(sentenceBoundsAt('No end here', 3)).toEqual({ start: 0, end: 11 });
	});
	it('includes closing quotes after terminal punctuation', () => {
		const quoted = 'He said "go." Then he left.';
		expect(sentenceBoundsAt(quoted, 11)).toEqual({ start: 0, end: 13 });
	});
	it('keeps offsets inside a multi-dot ellipsis in the same sentence', () => {
		expect(sentenceBoundsAt('Wait... what is that?', 6)).toEqual({ start: 0, end: 7 });
	});
});

describe('expandOffsetsToWordEdges', () => {
	const sentence = 'You should have kept it.';
	const quoted = '"You should have kept it," she says.';

	it('expands a selection that cuts into words at both edges', () => {
		// "uld have ke" must become "should have kept"
		expect(expandOffsetsToWordEdges(quoted, 8, 19)).toEqual({ start: 5, end: 21 });
		expect(quoted.slice(5, 21)).toBe('should have kept');
	});

	it('leaves an already word-aligned selection unchanged', () => {
		expect(expandOffsetsToWordEdges(sentence, 4, 20)).toEqual({ start: 4, end: 20 });
	});

	it('leaves a selection spanning whitespace untouched at its outer edges', () => {
		expect(expandOffsetsToWordEdges(sentence, 11, 20)).toEqual({ start: 11, end: 20 });
	});

	it('does not pull in a word separated from the selection by whitespace', () => {
		// An edge sitting on whitespace is already a word edge, even when the edge is
		// adjacent to a word on the outside.
		expect(expandOffsetsToWordEdges(sentence, 4, 11)).toEqual({ start: 4, end: 11 });
		expect(expandOffsetsToWordEdges(sentence, 10, 15)).toEqual({ start: 10, end: 15 });
	});

	it('clamps expansion at the start and end of the text', () => {
		expect(expandOffsetsToWordEdges('kept', 2, 4)).toEqual({ start: 0, end: 4 });
		expect(expandOffsetsToWordEdges('kept', 0, 2)).toEqual({ start: 0, end: 4 });
	});

	it('leaves a whitespace-only selection unchanged', () => {
		expect(expandOffsetsToWordEdges('should  kept', 6, 8)).toEqual({ start: 6, end: 8 });
	});

	it('includes adjacent punctuation because it is not whitespace', () => {
		// "t," grows to the whole run `it,"`; punctuation chains with the word.
		expect(expandOffsetsToWordEdges(quoted, 23, 25)).toEqual({ start: 22, end: 26 });
	});

	it('leaves a caret (empty selection) unchanged', () => {
		expect(expandOffsetsToWordEdges(sentence, 4, 4)).toEqual({ start: 4, end: 4 });
		expect(expandOffsetsToWordEdges(sentence, 6, 6)).toEqual({ start: 6, end: 6 });
	});

	it('normalizes out-of-range and inverted offsets', () => {
		expect(expandOffsetsToWordEdges('kept it.', 2, -3)).toEqual({ start: 0, end: 4 });
		expect(expandOffsetsToWordEdges('kept it.', 4, 2)).toEqual({ start: 0, end: 4 });
	});
});
