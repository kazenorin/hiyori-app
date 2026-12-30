import { describe, expect, it } from 'vitest';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
	adjustParagraphSelection,
	detectSelectionSection,
	expandOffsetsToWordEdges,
	findNarrativeBlocks,
	mobileBlockSelectionAt,
} from '#lib/features/ask-about-this/selection.ts';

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

function mountTemplate(): { container: HTMLElement; background: HTMLElement; aside: HTMLElement } {
	const container = document.createElement('div');
	container.innerHTML = `
		<div class="markdown-content">
			<header><h2>Scene 1: The Gate</h2></header>
			<div id="background" class="bg-primary-500/10 border-l-4">
				<p><strong>Background:</strong> Rain falls on the gate.</p>
			</div>
			<div class="narrative-body">
				<p>First paragraph.</p>
				<blockquote>Second quoted paragraph.</blockquote>
				<ul>
					<li>List item with <span class="highlighted-phrase">glow</span></li>
					<li>Another <em>item</em></li>
				</ul>
				<p><span class="character-name">Sera</span><span class="dialogue">「別走，<span class="highlighted-phrase">留下來</span>。」</span><strong>她低聲說</strong></p>
			</div>
			<aside id="cg"><strong>[CG:</strong> A lantern flickers. <strong>]</strong></aside>
		</div>`;
	return {
		container,
		background: container.querySelector<HTMLElement>('#background')!,
		aside: container.querySelector<HTMLElement>('#cg')!,
	};
}

function mountFallbackTemplate(): { container: HTMLElement; background: HTMLElement; aside: HTMLElement } {
	const container = document.createElement('div');
	container.innerHTML = `
		<div class="markdown-content">
			<header><h2>Scene 2: The Alley</h2></header>
			<div id="background" class="bg-primary-500/10 border-l-4">
				<p><strong>Background:</strong> A narrow alley.</p>
			</div>
			<p>Fallback first paragraph.</p>
			<blockquote>Fallback quote.</blockquote>
			<ul><li>One</li><li>Two</li></ul>
			<aside id="cg"><strong>[CG:</strong> Distant footsteps. <strong>]</strong></aside>
		</div>`;
	return {
		container,
		background: container.querySelector<HTMLElement>('#background')!,
		aside: container.querySelector<HTMLElement>('#cg')!,
	};
}

function contentsRange(node: Node): Range {
	const range = document.createRange();
	range.selectNodeContents(node);
	return range;
}

describe('narrative body template wrapper', () => {
	it('keeps the narrative-body class and markdown paragraphs through marked and DOMPurify', () => {
		const html = DOMPurify.sanitize(
			marked.parse('<div class="narrative-body">\n\nFirst paragraph.\n\nSecond paragraph.\n\n</div>', { async: false }) as string
		);
		const container = document.createElement('div');
		container.innerHTML = html;

		const body = container.querySelector<HTMLElement>('.narrative-body');
		expect(body).not.toBeNull();
		expect(findNarrativeBlocks(container).map((block) => block.textContent?.trim())).toEqual(['First paragraph.', 'Second paragraph.']);
	});
});

describe('findNarrativeBlocks', () => {
	it('collects direct block children from the narrative-body wrapper, flattening lists', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		expect(blocks.map((block) => block.tagName)).toEqual(['P', 'BLOCKQUOTE', 'LI', 'LI', 'P']);
		expect(blocks[0].textContent).toBe('First paragraph.');
		expect(blocks[4].textContent).toContain('「別走，留下來。」');
		expect(blocks.some((block) => block.textContent?.includes('Background'))).toBe(false);
		expect(blocks.some((block) => block.textContent?.includes('[CG:'))).toBe(false);
	});

	it('falls back to markdown-content blocks for custom templates without narrative-body', () => {
		const { container } = mountFallbackTemplate();
		const blocks = findNarrativeBlocks(container);
		expect(blocks.map((block) => block.tagName)).toEqual(['P', 'BLOCKQUOTE', 'LI', 'LI']);
		expect(blocks.map((block) => block.textContent?.trim())).toEqual(['Fallback first paragraph.', 'Fallback quote.', 'One', 'Two']);
	});
});

describe('mobileBlockSelectionAt', () => {
	it('resolves a tapped nested span to its narrative block and preserves CJK punctuation', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const block = blocks[4];
		const target = block.querySelector('.dialogue .highlighted-phrase');

		const selection = mobileBlockSelectionAt(container, target);

		expect(selection).not.toBeNull();
		expect(selection?.section).toBe('narrative');
		expect(selection?.blocks).toEqual(blocks);
		expect(selection?.pivotIndex).toBe(4);
		expect(selection?.startIndex).toBe(4);
		expect(selection?.endIndex).toBe(4);
		expect(selection?.text).toBe(block.textContent?.trim());
		expect(selection?.text).toContain('「別走，留下來。」');
		expect(selection?.range.toString().trim()).toBe(block.textContent?.trim());
	});

	it.each([
		['.character-name', 0],
		['.dialogue', 1],
		['.highlighted-phrase', 2],
		['em', 3],
		['strong', 4],
	] as const)('resolves a tap inside %s to its paragraph', (selector, index) => {
		const container = document.createElement('div');
		container.innerHTML = `
			<div class="markdown-content">
				<div class="narrative-body">
					<p>plain <span class="character-name">Name</span></p>
					<p>said <span class="dialogue">"Hi."</span></p>
					<p>with <span class="highlighted-phrase">glow</span></p>
					<p>soft <em>emphasis</em></p>
					<p>loud <strong>voice</strong></p>
				</div>
			</div>`;
		const target = container.querySelector(selector);
		const blocks = findNarrativeBlocks(container);

		const selection = mobileBlockSelectionAt(container, target);

		expect(selection?.section).toBe('narrative');
		expect(selection?.pivotIndex).toBe(index);
		expect(selection?.text).toBe(blocks[index].textContent?.trim());
	});

	it('returns a single background block when tapping inside the background section', () => {
		const { container, background } = mountTemplate();
		const selection = mobileBlockSelectionAt(container, background.querySelector('strong'));

		expect(selection?.section).toBe('background');
		expect(selection?.blocks).toEqual([background]);
		expect(selection?.pivotIndex).toBe(0);
		expect(selection?.startIndex).toBe(0);
		expect(selection?.endIndex).toBe(0);
		expect(selection?.text).toBe(background.textContent?.trim());
		expect(selection?.range.toString().trim()).toBe(background.textContent?.trim());
	});

	it('returns a single CG block when tapping inside the aside', () => {
		const { container, aside } = mountTemplate();
		const selection = mobileBlockSelectionAt(container, aside.querySelector('strong'));

		expect(selection?.section).toBe('cg');
		expect(selection?.blocks).toEqual([aside]);
		expect(selection?.pivotIndex).toBe(0);
		expect(selection?.text).toBe(aside.textContent?.trim());
		expect(selection?.range.toString().trim()).toBe(aside.textContent?.trim());
	});

	it('ignores taps on the header and non-selectable chrome', () => {
		const { container } = mountTemplate();
		expect(mobileBlockSelectionAt(container, container.querySelector('header h2'))).toBeNull();
		expect(mobileBlockSelectionAt(container, container.querySelector('.markdown-content'))).toBeNull();
	});

	it('returns null when tapping an empty aside, empty background div, or non-Node target', () => {
		const container = document.createElement('div');
		container.innerHTML = `
			<div class="markdown-content">
				<div id="empty-bg">   </div>
				<div class="narrative-body"><p>Some prose.</p></div>
				<aside id="empty-cg">   </aside>
			</div>`;

		expect(mobileBlockSelectionAt(container, container.querySelector('#empty-bg'))).toBeNull();
		expect(mobileBlockSelectionAt(container, container.querySelector('#empty-cg'))).toBeNull();
		expect(mobileBlockSelectionAt(container, new EventTarget())).toBeNull();
	});
});

describe('adjustParagraphSelection', () => {
	it('expands previous and next paragraphs around the pivot and clamps at the edges', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const base = mobileBlockSelectionAt(container, blocks[2])!;

		let selection = adjustParagraphSelection(base, 'start', -1);
		expect([selection.startIndex, selection.endIndex, selection.pivotIndex]).toEqual([1, 2, 2]);
		expect(selection.text).toBe([blocks[1], blocks[2]].map((block) => block.textContent?.trim()).join('\n\n'));

		selection = adjustParagraphSelection(selection, 'start', -1);
		expect(selection.startIndex).toBe(0);
		selection = adjustParagraphSelection(selection, 'start', -1);
		expect(selection.startIndex).toBe(0);

		selection = adjustParagraphSelection(selection, 'end', 1);
		expect(selection.endIndex).toBe(3);
		selection = adjustParagraphSelection(selection, 'end', 1);
		expect(selection.endIndex).toBe(4);
		selection = adjustParagraphSelection(selection, 'end', 1);
		expect(selection.endIndex).toBe(4);
		expect(selection.text).toBe(blocks.map((block) => block.textContent?.trim()).join('\n\n'));
		expect(selection.range.toString()).toContain(blocks[0].textContent!.trim());
		expect(selection.range.toString()).toContain(blocks[4].textContent!.trim());
	});

	it('shrinks toward the pivot without ever shrinking past it', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const base = mobileBlockSelectionAt(container, blocks[2])!;

		let selection = adjustParagraphSelection(adjustParagraphSelection(base, 'start', -1), 'end', 1);
		expect([selection.startIndex, selection.endIndex]).toEqual([1, 3]);

		selection = adjustParagraphSelection(selection, 'start', 1);
		expect([selection.startIndex, selection.endIndex]).toEqual([2, 3]);
		selection = adjustParagraphSelection(selection, 'start', 1);
		expect(selection.startIndex).toBe(2);

		selection = adjustParagraphSelection(selection, 'end', -1);
		expect([selection.startIndex, selection.endIndex]).toEqual([2, 2]);
		selection = adjustParagraphSelection(selection, 'end', -1);
		expect(selection.endIndex).toBe(2);
		expect(selection.text).toBe(blocks[2].textContent?.trim());
	});

	it('leaves background and CG selections unchanged', () => {
		const { container, background } = mountTemplate();
		const selection = mobileBlockSelectionAt(container, background.querySelector('strong'))!;
		expect(adjustParagraphSelection(selection, 'start', -1)).toBe(selection);
		expect(adjustParagraphSelection(selection, 'end', 1)).toBe(selection);
	});

	it('returns the exact same reference when clamping produces no index change', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const first = mobileBlockSelectionAt(container, blocks[0])!;
		const last = mobileBlockSelectionAt(container, blocks[blocks.length - 1])!;

		expect(adjustParagraphSelection(first, 'start', -1)).toBe(first);
		expect(adjustParagraphSelection(first, 'start', 1)).toBe(first);
		expect(adjustParagraphSelection(last, 'end', 1)).toBe(last);
		expect(adjustParagraphSelection(last, 'end', -1)).toBe(last);
	});
});

describe('detectSelectionSection', () => {
	it('detects narrative selections inside the wrapper and nested spans', () => {
		const { container } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		expect(detectSelectionSection(container, contentsRange(blocks[0]))).toBe('narrative');
		expect(detectSelectionSection(container, contentsRange(blocks[4].querySelector('.dialogue')!))).toBe('narrative');
	});

	it('detects background and CG selections', () => {
		const { container, background, aside } = mountTemplate();
		expect(detectSelectionSection(container, contentsRange(background.querySelector('p')!))).toBe('background');
		expect(detectSelectionSection(container, contentsRange(aside))).toBe('cg');
		expect(detectSelectionSection(container, contentsRange(aside.querySelector('strong')!))).toBe('cg');
	});

	it('detects narrative and background selections in fallback custom templates', () => {
		const { container, background, aside } = mountFallbackTemplate();
		const firstParagraph = container.querySelector('.markdown-content > p')!;
		expect(detectSelectionSection(container, contentsRange(firstParagraph))).toBe('narrative');
		expect(detectSelectionSection(container, contentsRange(background.querySelector('p')!))).toBe('background');
		expect(detectSelectionSection(container, contentsRange(aside))).toBe('cg');
	});

	it('does not classify a drag from narrative into CG as narrative', () => {
		const { container, aside } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const narrativeText = blocks[4].querySelector('.dialogue')!.firstChild!;
		const asideText = aside.querySelector('strong')!.firstChild!;
		const range = document.createRange();
		range.setStart(narrativeText, 0);
		range.setEnd(asideText, 2);

		expect(detectSelectionSection(container, range)).toBe('cg');
	});

	it('keeps narrative classification for triple-click ranges ending before the next sibling element', () => {
		const { container, aside } = mountTemplate();
		const blocks = findNarrativeBlocks(container);
		const lastNarrativeText = blocks[4].querySelector('.dialogue')!.firstChild!;
		const asideText = aside.querySelector('strong')!.firstChild!;
		const elementEndRange = document.createRange();
		elementEndRange.setStart(lastNarrativeText, 0);
		elementEndRange.setEnd(aside, 0);
		const textEndRange = document.createRange();
		textEndRange.setStart(lastNarrativeText, 0);
		textEndRange.setEnd(asideText, 0);

		expect(detectSelectionSection(container, elementEndRange)).toBe('narrative');
		expect(detectSelectionSection(container, textEndRange)).toBe('narrative');
	});

	it('skips Svelte comment anchors and whitespace text nodes at range boundaries without escaping container', () => {
		const outer = document.createElement('div');
		const priorOutside = document.createElement('aside');
		priorOutside.textContent = 'Outside CG';
		const container = document.createElement('div');
		container.innerHTML = `<div class="markdown-content"><div class="narrative-body"><!--anchor-->   <p>Prose</p>   <!--end--></div><!--between-->   <aside><strong>CG</strong></aside></div>`;
		outer.append(priorOutside, container);

		const markdownRoot = container.querySelector('.markdown-content')!;
		const narrativeBody = container.querySelector('.narrative-body')!;
		const aside = container.querySelector('aside')!;

		const startEndOnBody = document.createRange();
		startEndOnBody.setStart(narrativeBody, 0);
		startEndOnBody.setEnd(narrativeBody, narrativeBody.childNodes.length);
		expect(detectSelectionSection(container, startEndOnBody)).toBe('narrative');

		const tripleClickAcrossComment = document.createRange();
		tripleClickAcrossComment.setStart(narrativeBody.querySelector('p')!.firstChild!, 0);
		tripleClickAcrossComment.setEnd(aside, 0);
		expect(detectSelectionSection(container, tripleClickAcrossComment)).toBe('narrative');

		const rangeAtStartOfContainer = document.createRange();
		rangeAtStartOfContainer.setStart(markdownRoot, 0);
		rangeAtStartOfContainer.setEnd(container, 0);
		expect(detectSelectionSection(container, rangeAtStartOfContainer)).not.toBe('cg');
	});

	it('does not misclassify an ancestor container spanning background and narrative as narrative', () => {
		const { container } = mountFallbackTemplate();
		const markdownRoot = container.querySelector('.markdown-content')!;
		const wholeRootRange = document.createRange();
		wholeRootRange.setStart(markdownRoot, 0);
		wholeRootRange.setEnd(markdownRoot, markdownRoot.childNodes.length);

		expect(detectSelectionSection(container, wholeRootRange)).not.toBe('narrative');
	});
});
