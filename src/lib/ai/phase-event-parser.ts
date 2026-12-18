import { marked, type Tokens } from 'marked';
import { stripCodeFences } from '#lib/utils/strings.ts';
import {
	phaseEventChainHeader,
	phaseEventEndingAlignmentLabel,
	phaseEventEventLabel,
	phaseEventOutcomeLabel,
	phaseEventPrerequisiteLabel,
	phaseEventStandaloneHeader,
	phaseEventTriggerLabel,
} from '#lib/definitions/pipeline-prompts.ts';

export type PhaseEventSection = 'standalone' | 'chain' | 'unknown';

export interface PhaseEventEntry {
	title: string;
	normalizedTitle: string;
	section: PhaseEventSection;
	prerequisite?: string;
	trigger?: string;
	outcome?: string;
	endingAlignment?: string;
	hasHiddenFields: boolean;
}

export interface ParsedPhaseEvents {
	events: PhaseEventEntry[];
	summaryMarkdown: string;
	redactedFieldCount: number;
}

export type PhaseEventMatchResult =
	| { status: 'found'; event: PhaseEventEntry }
	| { status: 'duplicate'; events: PhaseEventEntry[] }
	| { status: 'ambiguous'; candidates: string[] }
	| { status: 'not-found'; available: string[] };

interface PhaseEventLabels {
	event: string;
	prerequisite: string;
	trigger: string;
	outcome: string;
	endingAlignment: string;
}

interface LabeledLine {
	label: string;
	value: string;
}

interface ParsedEventItem {
	entry: PhaseEventEntry;
	redactedItems: Set<Tokens.ListItem>;
	redactedCount: number;
}

const EMPHASIS_MARKERS = ['***', '___', '**', '__', '*', '_', '`'] as const;

const WRAPPER_PAIRS: readonly (readonly [string, string])[] = [
	['**', '**'],
	['__', '__'],
	['*', '*'],
	['_', '_'],
	['`', '`'],
	['"', '"'],
	["'", "'"],
	['“', '”'],
	['‘', '’'],
	['「', '」'],
	['『', '』'],
];

function normalizeLabel(raw: string): string {
	return raw.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeHeading(raw: string): string {
	let value = raw.replace(/[*_`]/g, '').trim();
	for (;;) {
		const next = value.replace(/[:：]+\s*$/u, '').trim();
		if (next === value) break;
		value = next;
	}
	return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function splitLabeledLine(line: string): LabeledLine | null {
	const candidate = line.trim();
	if (!candidate) return null;

	const asciiColon = candidate.indexOf(':');
	const fullWidthColon = candidate.indexOf('：');
	const colonIndex = asciiColon === -1 ? fullWidthColon : fullWidthColon === -1 ? asciiColon : Math.min(asciiColon, fullWidthColon);
	if (colonIndex === -1) return null;

	const trimmedLabel = candidate.slice(0, colonIndex).trim();
	let rawValue = candidate.slice(colonIndex + 1);
	let label = trimmedLabel;

	const marker = EMPHASIS_MARKERS.find((candidateMarker) => trimmedLabel.startsWith(candidateMarker));
	if (marker) {
		if (trimmedLabel.length >= marker.length * 2 && trimmedLabel.endsWith(marker)) {
			label = trimmedLabel.slice(marker.length, trimmedLabel.length - marker.length);
		} else if (rawValue.startsWith(marker)) {
			label = trimmedLabel.slice(marker.length);
			rawValue = rawValue.slice(marker.length);
		} else {
			label = trimmedLabel.slice(marker.length);
			const trimmedValue = rawValue.trimEnd();
			if (trimmedValue.endsWith(marker) && !trimmedValue.slice(0, -marker.length).includes(marker)) {
				rawValue = trimmedValue.slice(0, -marker.length);
			}
		}
	}

	const normalized = normalizeLabel(label);
	if (!normalized) return null;
	return { label: normalized, value: rawValue.trim() };
}

function stripWrappingPairs(value: string): string {
	let current = value.trim();
	for (;;) {
		let next = current;
		for (const [open, close] of WRAPPER_PAIRS) {
			if (next.length >= open.length + close.length && next.startsWith(open) && next.endsWith(close)) {
				const inner = next.slice(open.length, next.length - close.length);
				if (!inner.includes(close)) {
					next = inner.trim();
					break;
				}
			}
		}
		if (next === current) return current;
		current = next;
	}
}

function normalizeTitle(raw: string, normalizedEventLabel: string): string {
	let value = raw.normalize('NFKC').trim();
	value = value.replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim();
	value = stripWrappingPairs(value);
	if (normalizedEventLabel) {
		const parsed = splitLabeledLine(value);
		if (parsed && parsed.label === normalizedEventLabel) {
			value = stripWrappingPairs(parsed.value.trim());
		}
	}
	return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function firstContentLine(item: Tokens.ListItem): string | null {
	for (const token of item.tokens) {
		if (token.type === 'text' || token.type === 'paragraph') {
			const text = (token as Tokens.Text | Tokens.Paragraph).text;
			return text.split('\n')[0] ?? '';
		}
	}
	return null;
}

function extractFieldValue(item: Tokens.ListItem, firstLineValue: string): string {
	const lines = item.raw.replace(/\r\n?/g, '\n').split('\n');
	const continuation = lines.slice(1).join('\n');
	const parts: string[] = [];
	if (firstLineValue) parts.push(firstLineValue);
	if (continuation.trim()) parts.push(continuation);
	return parts.join('\n').trimEnd();
}

function readLabels(): PhaseEventLabels {
	return {
		event: normalizeLabel(phaseEventEventLabel()),
		prerequisite: normalizeLabel(phaseEventPrerequisiteLabel()),
		trigger: normalizeLabel(phaseEventTriggerLabel()),
		outcome: normalizeLabel(phaseEventOutcomeLabel()),
		endingAlignment: normalizeLabel(phaseEventEndingAlignmentLabel()),
	};
}

function parseEventItem(item: Tokens.ListItem, section: PhaseEventSection, labels: PhaseEventLabels): ParsedEventItem | null {
	const firstLine = firstContentLine(item);
	if (firstLine === null) return null;

	const header = splitLabeledLine(firstLine);
	if (!header || !labels.event || header.label !== labels.event) return null;

	const title = header.value.trim();
	const entry: PhaseEventEntry = {
		title,
		normalizedTitle: normalizeTitle(title, labels.event),
		section,
		hasHiddenFields: false,
	};
	const redactedItems = new Set<Tokens.ListItem>();
	let redactedCount = 0;

	for (const token of item.tokens) {
		if (token.type !== 'list') continue;
		for (const child of (token as Tokens.List).items) {
			const childLine = firstContentLine(child);
			if (childLine === null) continue;
			const parsed = splitLabeledLine(childLine);
			if (!parsed) continue;

			if (parsed.label === labels.outcome || parsed.label === labels.endingAlignment) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (!value) continue;
				if (parsed.label === labels.outcome) entry.outcome = value;
				else entry.endingAlignment = value;
				redactedItems.add(child);
				redactedCount++;
			} else if (parsed.label === labels.prerequisite) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (value) entry.prerequisite = value;
			} else if (parsed.label === labels.trigger) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (value) entry.trigger = value;
			}
		}
	}

	entry.hasHiddenFields = Boolean(entry.outcome || entry.endingAlignment);
	return { entry, redactedItems, redactedCount };
}

function detectChildIndent(item: Tokens.ListItem): string {
	const lines = item.raw.replace(/\r\n?/g, '\n').split('\n');
	for (let index = 1; index < lines.length; index++) {
		const match = /^([ \t]+)(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.exec(lines[index]!);
		if (match) return match[1]!;
	}
	return '  ';
}

function indentChildBlock(raw: string, indent: string): string {
	const lines = raw.replace(/\r\n?/g, '\n').split('\n');
	let commonIndent = Infinity;
	for (const line of lines) {
		if (line.trim().length === 0) continue;
		const leading = /^[ \t]*/.exec(line)![0].length;
		if (leading < commonIndent) commonIndent = leading;
	}
	if (!Number.isFinite(commonIndent)) commonIndent = 0;

	return lines
		.map((line) => {
			if (line.trim().length === 0) return '';
			return indent + line.slice(commonIndent);
		})
		.join('\n');
}

function indentNonListToken(raw: string, indent: string, indentFirstLine: boolean): string {
	return raw
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((line, index) => {
			if (line.trim().length === 0) return '';
			if (index === 0 && !indentFirstLine) return line;
			return indent + line;
		})
		.join('\n');
}

function rebuildAffectedItem(item: Tokens.ListItem, redactedItems: Set<Tokens.ListItem>, indent: string): string {
	const bulletMatch = /^(\s*(?:[-+*]|\d+[.)])\s+)/.exec(item.raw);
	const prefix = bulletMatch ? bulletMatch[1]! : '';
	const contentIndent = ' '.repeat(prefix.length) || indent;
	let body = '';

	const appendBlock = (block: string) => {
		if (!block) return;
		if (body && !body.endsWith('\n') && !block.startsWith('\n')) body += '\n';
		body += block;
	};

	for (const token of item.tokens) {
		if (token.type === 'list') {
			const kept = (token as Tokens.List).items.filter((child) => !redactedItems.has(child));
			if (kept.length === 0) continue;
			let keptBlock = '';
			for (const child of kept) {
				const block = indentChildBlock(child.raw, indent);
				if (keptBlock && !keptBlock.endsWith('\n') && !block.startsWith('\n')) keptBlock += '\n';
				keptBlock += block;
			}
			appendBlock(keptBlock);
		} else if (token.type === 'space') {
			if (body.length > 0 && !body.endsWith('\n\n')) {
				body += body.endsWith('\n') ? '\n' : '\n\n';
			}
		} else {
			if (token.type === 'paragraph' && body.length > 0 && !body.endsWith('\n\n')) {
				body += body.endsWith('\n') ? '\n' : '\n\n';
			}
			appendBlock(indentNonListToken(token.raw, contentIndent, body.length > 0));
		}
	}

	const trailingWhitespace = /\s*$/.exec(item.raw)?.[0] ?? '';
	return prefix + body.replace(/\s+$/, '') + trailingWhitespace;
}

function sectionForHeading(text: string, standaloneHeader: string, chainHeader: string): PhaseEventSection {
	const normalized = normalizeHeading(text);
	if (standaloneHeader && normalized === standaloneHeader) return 'standalone';
	if (chainHeader && normalized === chainHeader) return 'chain';
	return 'unknown';
}

export function parsePhaseEvents(markdown: string): ParsedPhaseEvents {
	const events: PhaseEventEntry[] = [];
	const normalized = markdown.replace(/\r\n?/g, '\n');
	const source = stripCodeFences(normalized);
	const tokens = marked.lexer(source);
	const labels = readLabels();
	const standaloneHeader = normalizeHeading(phaseEventStandaloneHeader());
	const chainHeader = normalizeHeading(phaseEventChainHeader());

	let currentSection: PhaseEventSection = 'unknown';
	let redactedFieldCount = 0;
	let rebuiltSource = '';

	for (const token of tokens) {
		if (token.type === 'heading') {
			currentSection = sectionForHeading((token as Tokens.Heading).text ?? '', standaloneHeader, chainHeader);
			rebuiltSource += token.raw;
			continue;
		}

		if (token.type !== 'list') {
			rebuiltSource += token.raw;
			continue;
		}

		const list = token as Tokens.List;
		let listRebuilt = '';
		let listChanged = false;

		for (const item of list.items) {
			const parsed = parseEventItem(item, currentSection, labels);
			if (!parsed) {
				listRebuilt += item.raw;
				continue;
			}

			events.push(parsed.entry);
			redactedFieldCount += parsed.redactedCount;
			if (parsed.redactedCount > 0) {
				listChanged = true;
				listRebuilt += rebuildAffectedItem(item, parsed.redactedItems, detectChildIndent(item));
			} else {
				listRebuilt += item.raw;
			}
		}

		if (listChanged) {
			const listTrailingWhitespace = /\s*$/.exec(list.raw)?.[0] ?? '';
			rebuiltSource += listRebuilt.replace(/\s+$/, '') + listTrailingWhitespace;
		} else {
			rebuiltSource += list.raw;
		}
	}

	if (!markdown || redactedFieldCount === 0) {
		return { events, summaryMarkdown: markdown, redactedFieldCount: 0 };
	}

	return {
		events,
		summaryMarkdown: rebuiltSource,
		redactedFieldCount,
	};
}

export function projectPhaseEventsForContext(markdown: string): { text: string; redacted: boolean } {
	const parsed = parsePhaseEvents(markdown);
	return { text: parsed.summaryMarkdown, redacted: parsed.redactedFieldCount > 0 };
}

function stripTrailingPunctuation(value: string): string {
	return value.replace(/[.:!?。：！？]+$/u, '').trim();
}

function meetsSubstringLength(value: string): boolean {
	return value.length >= (/[\u3400-\u9fff\uf900-\ufaff]/.test(value) ? 2 : 3);
}

export function findPhaseEvent(events: readonly PhaseEventEntry[], query: string): PhaseEventMatchResult {
	const labels = readLabels();
	const entries = events.map((event) => ({
		event,
		title: event.normalizedTitle,
	}));
	const q = normalizeTitle(query, labels.event);
	const available = events.map((event) => event.title);

	if (q === '') return { status: 'not-found', available };

	const exactMatches = entries.filter((entry) => entry.title === q);
	if (exactMatches.length === 1) return { status: 'found', event: exactMatches[0]!.event };
	if (exactMatches.length >= 2) return { status: 'duplicate', events: exactMatches.map((entry) => entry.event) };

	const trimmedQuery = stripTrailingPunctuation(q);
	if (trimmedQuery === '') return { status: 'not-found', available };

	const punctuationMatches = entries.filter((entry) => stripTrailingPunctuation(entry.title) === trimmedQuery);
	if (punctuationMatches.length === 1) return { status: 'found', event: punctuationMatches[0]!.event };
	if (punctuationMatches.length >= 2) {
		const normalizedTitle = punctuationMatches[0]!.title;
		if (punctuationMatches.every((entry) => entry.title === normalizedTitle)) {
			return { status: 'duplicate', events: punctuationMatches.map((entry) => entry.event) };
		}
		return { status: 'ambiguous', candidates: punctuationMatches.map((entry) => entry.event.title) };
	}

	if (meetsSubstringLength(trimmedQuery)) {
		const substringMatches = entries.filter(
			(entry) => entry.title.includes(q) || (meetsSubstringLength(stripTrailingPunctuation(entry.title)) && q.includes(entry.title))
		);
		if (substringMatches.length === 1) return { status: 'found', event: substringMatches[0]!.event };
		if (substringMatches.length >= 2) {
			return { status: 'ambiguous', candidates: substringMatches.map((entry) => entry.event.title) };
		}
	}

	return { status: 'not-found', available };
}
