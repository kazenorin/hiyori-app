export interface SelectionCapture {
	text: string;
	rect: { x: number; y: number; width: number; height: number };
}

export type SelectionSection = 'narrative' | 'background' | 'cg';

export interface MobileBlockSelection {
	section: SelectionSection;
	blocks: HTMLElement[];
	pivotIndex: number;
	startIndex: number;
	endIndex: number;
	range: Range;
	text: string;
}

const NARRATIVE_BLOCK_TAGS = new Set(['P', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TABLE', 'FIGURE']);
const LIST_TAGS = new Set(['UL', 'OL']);

function isWordChar(text: string, index: number): boolean {
	return index >= 0 && index < text.length && !/\s/.test(text[index]);
}

function expandWordStart(text: string, offset: number): number {
	let start = Math.max(0, Math.min(offset, text.length));
	while (isWordChar(text, start - 1) && isWordChar(text, start)) start--;
	return start;
}

function expandWordEnd(text: string, offset: number): number {
	let end = Math.max(0, Math.min(offset, text.length));
	while (isWordChar(text, end) && isWordChar(text, end - 1)) end++;
	return end;
}

/**
 * Snaps each edge outward to the word it cuts through. An edge only moves when the characters on
 * both sides of it are non-whitespace; an edge already sitting on a word boundary or whitespace
 * stays put, so a selection never grows across a space.
 */
export function expandOffsetsToWordEdges(text: string, start: number, end: number): { start: number; end: number } {
	const a = Math.max(0, Math.min(start, text.length));
	const b = Math.max(0, Math.min(end, text.length));
	const lo = Math.min(a, b);
	const hi = Math.max(a, b);
	if (lo === hi) return { start: lo, end: hi };
	return { start: expandWordStart(text, lo), end: expandWordEnd(text, hi) };
}

export function getSelectionWithin(container: HTMLElement): SelectionCapture | null {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (!container.contains(range.commonAncestorContainer)) return null;
	const startOffset = range.startOffset;
	const endOffset = range.endOffset;
	if (range.startContainer.nodeType === Node.TEXT_NODE) {
		range.setStart(range.startContainer, expandWordStart((range.startContainer as Text).data, startOffset));
	}
	if (range.endContainer.nodeType === Node.TEXT_NODE) {
		range.setEnd(range.endContainer, expandWordEnd((range.endContainer as Text).data, endOffset));
	}
	selection.removeAllRanges();
	selection.addRange(range);
	const text = range.toString().trim();
	if (!text) return null;
	const r = range.getBoundingClientRect();
	return { text, rect: { x: r.x, y: r.y, width: r.width, height: r.height } };
}

export function splitSentences(text: string): string[] {
	const out: string[] = [];
	let start = 0;
	const enders = /[.!?…]/g;
	let m: RegExpExecArray | null;
	while ((m = enders.exec(text)) !== null) {
		let end = m.index + 1;
		while (end < text.length && /[.!?…]/.test(text[end])) end++;
		while (end < text.length && /["'”’)\]]/.test(text[end])) end++;
		out.push(text.slice(start, end));
		let next = end;
		while (next < text.length && /\s/.test(text[next])) next++;
		start = next;
		enders.lastIndex = next;
	}
	if (start < text.length) out.push(text.slice(start));
	return out.map((s) => s.trim()).filter((s) => s !== '');
}

export function sentenceBoundsAt(text: string, offset: number): { start: number; end: number } {
	const enders = /[.!?…]/g;
	let start = 0;
	let m: RegExpExecArray | null;
	while ((m = enders.exec(text)) !== null) {
		let end = m.index + 1;
		while (end < text.length && /[.!?…]/.test(text[end])) end++;
		while (end < text.length && /["'”’)\]]/.test(text[end])) end++;
		if (offset < end) return { start, end };
		let next = end;
		while (next < text.length && /\s/.test(text[next])) next++;
		start = next;
		enders.lastIndex = next;
	}
	return { start, end: text.length };
}

export interface CaretPosition {
	node: Text;
	offset: number;
}

export function caretPointToPosition(container: HTMLElement, x: number, y: number): CaretPosition | null {
	const doc = container.ownerDocument;
	const anyDoc = doc as Document & {
		caretRangeFromPoint?: (x: number, y: number) => Range | null;
		caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
	};
	if (typeof anyDoc.caretRangeFromPoint === 'function') {
		const range = anyDoc.caretRangeFromPoint(x, y);
		if (range && container.contains(range.startContainer) && range.startContainer.nodeType === Node.TEXT_NODE) {
			return { node: range.startContainer as Text, offset: range.startOffset };
		}
		return null;
	}
	if (typeof anyDoc.caretPositionFromPoint === 'function') {
		const pos = anyDoc.caretPositionFromPoint(x, y);
		if (pos && container.contains(pos.offsetNode) && pos.offsetNode.nodeType === Node.TEXT_NODE) {
			return { node: pos.offsetNode as Text, offset: pos.offset };
		}
	}
	return null;
}

export function sentenceRangeAt(container: HTMLElement, x: number, y: number): { range: Range; text: string } | null {
	const caret = caretPointToPosition(container, x, y);
	if (!caret) return null;
	const { start, end } = sentenceBoundsAt(caret.node.data, caret.offset);
	const range = container.ownerDocument.createRange();
	range.setStart(caret.node, start);
	range.setEnd(caret.node, end);
	const text = caret.node.data.slice(start, end).trim();
	if (!text) return null;
	return { range, text };
}

function elementAtNode(node: Node | null): Element | null {
	if (!node) return null;
	if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
	return node.parentElement;
}

function hasText(element: Element): boolean {
	return (element.textContent ?? '').trim() !== '';
}

function collectListItems(list: Element): HTMLElement[] {
	const items: HTMLElement[] = [];
	for (const item of Array.from(list.children)) {
		if (item instanceof HTMLElement && item.tagName === 'LI' && hasText(item)) items.push(item);
	}
	return items;
}

function collectChildBlocks(parent: Element): HTMLElement[] {
	const blocks: HTMLElement[] = [];
	for (const child of Array.from(parent.children)) {
		if (!(child instanceof HTMLElement)) continue;
		const tag = child.tagName;
		if (LIST_TAGS.has(tag)) {
			blocks.push(...collectListItems(child));
			continue;
		}
		if (NARRATIVE_BLOCK_TAGS.has(tag) && hasText(child)) blocks.push(child);
	}
	return blocks;
}

function findMarkdownRoot(container: HTMLElement): HTMLElement {
	return container.querySelector<HTMLElement>('.markdown-content') ?? container;
}

function findNarrativeBody(container: HTMLElement): HTMLElement | null {
	if (container.matches('.narrative-body')) return container;
	return container.querySelector<HTMLElement>('.narrative-body');
}

export function findNarrativeBlocks(container: HTMLElement): HTMLElement[] {
	const body = findNarrativeBody(container);
	if (body) return collectChildBlocks(body);

	const root = findMarkdownRoot(container);
	const blocks: HTMLElement[] = [];
	for (const child of Array.from(root.children)) {
		if (!(child instanceof HTMLElement)) continue;
		const tag = child.tagName;
		if (tag === 'HEADER' || tag === 'ASIDE' || tag === 'DIV') continue;
		if (LIST_TAGS.has(tag)) {
			blocks.push(...collectListItems(child));
			continue;
		}
		if (NARRATIVE_BLOCK_TAGS.has(tag) && hasText(child)) blocks.push(child);
	}
	return blocks;
}

function findBackgroundContainer(container: HTMLElement, target: Element): HTMLElement | null {
	const root = findMarkdownRoot(container);
	const narrativeBody = findNarrativeBody(container);
	for (const child of Array.from(root.children)) {
		if (!(child instanceof HTMLElement) || child.tagName !== 'DIV') continue;
		if (narrativeBody && (child === narrativeBody || child.contains(narrativeBody))) continue;
		if (child === target || child.contains(target)) return child;
	}
	return null;
}

function buildBlockRange(blocks: HTMLElement[], startIndex: number, endIndex: number): Range {
	const first = blocks[startIndex];
	const last = blocks[endIndex];
	const range = first.ownerDocument.createRange();
	range.setStart(first, 0);
	range.setEnd(last, last.childNodes.length);
	return range;
}

function joinBlockText(blocks: HTMLElement[], startIndex: number, endIndex: number): string {
	return blocks
		.slice(startIndex, endIndex + 1)
		.map((block) => (block.textContent ?? '').trim())
		.filter((text) => text !== '')
		.join('\n\n');
}

function singleBlockSelection(section: SelectionSection, block: HTMLElement): MobileBlockSelection {
	return {
		section,
		blocks: [block],
		pivotIndex: 0,
		startIndex: 0,
		endIndex: 0,
		range: buildBlockRange([block], 0, 0),
		text: (block.textContent ?? '').trim(),
	};
}

export function detectSelectionSection(container: HTMLElement, range: Range): SelectionSection {
	const startElement = elementAtNode(range.startContainer);
	const commonElement = elementAtNode(range.commonAncestorContainer);
	const candidates = [startElement, commonElement];

	for (const candidate of candidates) {
		if (!candidate) continue;
		const aside = candidate.closest('aside');
		if (aside && container.contains(aside)) return 'cg';
		const body = candidate.closest('.narrative-body');
		if (body && container.contains(body)) return 'narrative';
	}

	const blocks = findNarrativeBlocks(container);
	for (const candidate of candidates) {
		if (!candidate) continue;
		if (blocks.some((block) => block === candidate || block.contains(candidate))) return 'narrative';
	}

	for (const candidate of candidates) {
		if (!candidate) continue;
		const header = candidate.closest('header');
		if (header && container.contains(header)) return 'background';
		if (findBackgroundContainer(container, candidate)) return 'background';
	}

	return 'background';
}

export function mobileBlockSelectionAt(container: HTMLElement, target: EventTarget | null): MobileBlockSelection | null {
	const targetElement = elementAtNode(target as Node | null);
	if (!targetElement || (targetElement !== container && !container.contains(targetElement))) return null;

	const header = targetElement.closest('header');
	if (header && container.contains(header)) return null;

	const aside = targetElement.closest('aside');
	if (aside instanceof HTMLElement && container.contains(aside)) {
		return singleBlockSelection('cg', aside);
	}

	const blocks = findNarrativeBlocks(container);
	const pivotIndex = blocks.findIndex((block) => block === targetElement || block.contains(targetElement));
	if (pivotIndex !== -1) {
		return {
			section: 'narrative',
			blocks,
			pivotIndex,
			startIndex: pivotIndex,
			endIndex: pivotIndex,
			range: buildBlockRange(blocks, pivotIndex, pivotIndex),
			text: (blocks[pivotIndex].textContent ?? '').trim(),
		};
	}

	const background = findBackgroundContainer(container, targetElement);
	if (background) return singleBlockSelection('background', background);

	return null;
}

export function adjustParagraphSelection(selection: MobileBlockSelection, edge: 'start' | 'end', delta: -1 | 1): MobileBlockSelection {
	if (selection.section !== 'narrative' || selection.blocks.length === 0) return selection;

	let startIndex = selection.startIndex;
	let endIndex = selection.endIndex;
	if (edge === 'start') {
		startIndex = Math.min(selection.pivotIndex, Math.max(0, selection.startIndex + delta));
	} else {
		endIndex = Math.max(selection.pivotIndex, Math.min(selection.blocks.length - 1, selection.endIndex + delta));
	}

	return {
		...selection,
		startIndex,
		endIndex,
		range: buildBlockRange(selection.blocks, startIndex, endIndex),
		text: joinBlockText(selection.blocks, startIndex, endIndex),
	};
}
