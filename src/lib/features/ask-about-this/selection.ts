export interface SelectionCapture {
	text: string;
	rect: { x: number; y: number; width: number; height: number };
}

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
