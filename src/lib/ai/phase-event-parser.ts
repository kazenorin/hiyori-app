import { marked, type Token, type Tokens } from 'marked';
import { stripCodeFences } from '#lib/utils/strings.ts';
import {
	phaseEventChainHeader,
	phaseEventConstraintsLabel,
	phaseEventEndingAlignmentLabel,
	phaseEventEventLabel,
	phaseEventOutcomeLabel,
	phaseEventPreconditionLabel,
	phaseEventPrerequisiteLabel,
	phaseEventResolvedHeader,
	phaseEventStandaloneHeader,
	phaseEventStateDeltaLabel,
	phaseEventStatusActiveSince,
	phaseEventStatusLabel,
	phaseEventStatusResolvedAt,
	phaseEventTriggerLabel,
} from '#lib/definitions/pipeline-prompts.ts';
import type { ResolvedPhaseEventState } from './phase-event-status';

export type PhaseEventSection = 'standalone' | 'chain' | 'unknown';

export interface PhaseEventEntry {
	title: string;
	normalizedTitle: string;
	section: PhaseEventSection;
	precondition?: string;
	prerequisite?: string;
	trigger?: string;
	outcome?: string;
	stateDelta?: string;
	constraints?: string;
	endingAlignment?: string;
	hasHiddenFields: boolean;
}

export interface ParsedPhaseEvents {
	events: PhaseEventEntry[];
	summaryMarkdown: string;
	redactedFieldCount: number;
	reconciledStates: Map<string, ResolvedPhaseEventState>;
}

export interface ParsePhaseEventsOptions {
	/** Active/resolved event states (raw array or pre-reconciled map), injected as `- **Status:** ...` sub-bullets. */
	states?: ReadonlyMap<string, ResolvedPhaseEventState> | readonly ResolvedPhaseEventState[];
}

export type PhaseEventDisplayItem =
	{ kind: 'event'; entry: PhaseEventEntry; rawBodyMarkdown: string } | { kind: 'other'; rawMarkdown: string };

export type PhaseEventDisplayBlock = { type: 'markdown'; content: string } | { type: 'event-list'; items: PhaseEventDisplayItem[] };

export type PhaseEventMatchResult =
	| { status: 'found'; event: PhaseEventEntry }
	| { status: 'duplicate'; events: PhaseEventEntry[] }
	| { status: 'ambiguous'; candidates: string[] }
	| { status: 'not-found'; available: string[] };

interface PhaseEventLabels {
	event: string;
	precondition: string;
	prerequisite: string;
	trigger: string;
	outcome: string;
	stateDelta: string;
	constraints: string;
	endingAlignment: string;
	status: string;
}

interface LabeledLine {
	label: string;
	value: string;
}

interface ParsedEventItem {
	entry: PhaseEventEntry;
	redactedItems: Set<Tokens.ListItem>;
	statusItems: Set<Tokens.ListItem>;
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

export function normalizePhaseEventTitle(raw: string, eventLabel?: string): string {
	const normalizedLabel = eventLabel !== undefined ? normalizeLabel(eventLabel) : normalizeLabel(phaseEventEventLabel());
	return normalizeTitle(raw, normalizedLabel);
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
		precondition: normalizeLabel(phaseEventPreconditionLabel()),
		prerequisite: normalizeLabel(phaseEventPrerequisiteLabel()),
		trigger: normalizeLabel(phaseEventTriggerLabel()),
		outcome: normalizeLabel(phaseEventOutcomeLabel()),
		stateDelta: normalizeLabel(phaseEventStateDeltaLabel()),
		constraints: normalizeLabel(phaseEventConstraintsLabel()),
		endingAlignment: normalizeLabel(phaseEventEndingAlignmentLabel()),
		status: normalizeLabel(phaseEventStatusLabel()),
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
	const statusItems = new Set<Tokens.ListItem>();
	let redactedCount = 0;

	for (const token of item.tokens) {
		if (token.type !== 'list') continue;
		for (const child of (token as Tokens.List).items) {
			const childLine = firstContentLine(child);
			if (childLine === null) continue;
			const parsed = splitLabeledLine(childLine);
			if (!parsed) continue;

			if (
				parsed.label === labels.outcome ||
				parsed.label === labels.stateDelta ||
				parsed.label === labels.constraints ||
				parsed.label === labels.endingAlignment
			) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (!value) continue;
				if (parsed.label === labels.outcome) entry.outcome = value;
				else if (parsed.label === labels.stateDelta) entry.stateDelta = value;
				else if (parsed.label === labels.constraints) entry.constraints = value;
				else entry.endingAlignment = value;
				redactedItems.add(child);
				redactedCount++;
			} else if (labels.status && parsed.label === labels.status) {
				statusItems.add(child);
			} else if (labels.precondition && parsed.label === labels.precondition) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (value) entry.precondition = value;
			} else if (parsed.label === labels.prerequisite) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (value) entry.prerequisite = value;
			} else if (parsed.label === labels.trigger) {
				const value = extractFieldValue(child, parsed.value).trim();
				if (value) entry.trigger = value;
			}
		}
	}

	entry.hasHiddenFields = Boolean(entry.outcome || entry.stateDelta || entry.constraints || entry.endingAlignment);
	return { entry, redactedItems, statusItems, redactedCount };
}

function detectChildIndent(item: Tokens.ListItem): string {
	const lines = item.raw.replace(/\r\n?/g, '\n').split('\n');
	for (let index = 1; index < lines.length; index++) {
		const match = /^([ \t]+)(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.exec(lines[index]!);
		if (match) return match[1]!;
	}
	return '  ';
}

function stripCommonIndent(lines: readonly string[]): string[] {
	let commonIndent = Infinity;
	for (const line of lines) {
		if (line.trim().length === 0) continue;
		const leading = /^[ \t]*/.exec(line)![0].length;
		if (leading < commonIndent) commonIndent = leading;
	}
	if (!Number.isFinite(commonIndent)) commonIndent = 0;
	return lines.map((line) => (line.trim().length === 0 ? '' : line.slice(commonIndent)));
}

function indentChildBlock(raw: string, indent: string): string {
	const lines = stripCommonIndent(raw.replace(/\r\n?/g, '\n').split('\n'));
	return lines.map((line) => (line.length === 0 ? '' : indent + line)).join('\n');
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

function formatStatusBullet(state: ResolvedPhaseEventState | undefined): string | undefined {
	if (!state) return undefined;
	const value =
		state.status === 'active'
			? phaseEventStatusActiveSince(state.activatedScene ?? state.updatedScene)
			: phaseEventStatusResolvedAt(state.resolvedScene ?? state.updatedScene);
	return `- **${phaseEventStatusLabel()}:** ${value}`;
}

function rebuildAffectedItem(item: Tokens.ListItem, excludedItems: Set<Tokens.ListItem>, indent: string, statusBullet?: string): string {
	const bulletMatch = /^(\s*(?:[-+*]|\d+[.)])\s+)/.exec(item.raw);
	const prefix = bulletMatch ? bulletMatch[1]! : '';
	const contentIndent = ' '.repeat(prefix.length) || indent;
	let body = '';
	let statusInserted = false;

	const appendBlock = (block: string) => {
		if (!block) return;
		if (body && !body.endsWith('\n') && !block.startsWith('\n')) body += '\n';
		body += block;
	};

	for (const token of item.tokens) {
		if (token.type === 'list') {
			const kept = (token as Tokens.List).items.filter((child) => !excludedItems.has(child));
			let keptBlock = '';
			if (statusBullet && !statusInserted) {
				keptBlock = indent + statusBullet;
				statusInserted = true;
			}
			for (const child of kept) {
				const block = indentChildBlock(child.raw, indent);
				if (keptBlock && !keptBlock.endsWith('\n') && !block.startsWith('\n')) keptBlock += '\n';
				keptBlock += block;
			}
			if (keptBlock) appendBlock(keptBlock);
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

	if (statusBullet && !statusInserted) {
		appendBlock(indent + statusBullet);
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

interface ClassifiedToken {
	token: Token;
	section: PhaseEventSection;
	isResolvedSection: boolean;
}

function classifyTokens(
	source: string,
	standaloneHeader: string,
	chainHeader: string,
	resolvedHeader: string
): ClassifiedToken[] {
	let currentSection: PhaseEventSection = 'unknown';
	let skipUntilDepth: number | null = null;
	return marked.lexer(source).map((token) => {
		if (token.type === 'heading') {
			const heading = token as Tokens.Heading;
			if (skipUntilDepth !== null && heading.depth <= skipUntilDepth) {
				skipUntilDepth = null;
			}
			const normalized = normalizeHeading(heading.text ?? '');
			if (resolvedHeader && normalized === resolvedHeader) {
				skipUntilDepth = heading.depth;
			}
			currentSection = sectionForHeading(heading.text ?? '', standaloneHeader, chainHeader);
		}
		return { token, section: currentSection, isResolvedSection: skipUntilDepth !== null };
	});
}

function cleanupStrippedResolvedSections(rebuilt: string, hadTrailingNewline: boolean): string {
	const collapsed = rebuilt.replace(/(?:\r?\n){3,}/g, '\n\n');
	const trimmed = collapsed.replace(/\s+$/, '');
	if (!trimmed) return '';
	return hadTrailingNewline ? `${trimmed}\n` : trimmed;
}

export function parsePhaseEvents(markdown: string, options?: ParsePhaseEventsOptions): ParsedPhaseEvents {
	const events: PhaseEventEntry[] = [];
	if (!markdown) {
		return { events, summaryMarkdown: markdown, redactedFieldCount: 0, reconciledStates: new Map() };
	}

	const normalized = markdown.replace(/\r\n?/g, '\n');
	const source = stripCodeFences(normalized);
	const labels = readLabels();
	const standaloneHeader = normalizeHeading(phaseEventStandaloneHeader());
	const chainHeader = normalizeHeading(phaseEventChainHeader());
	const resolvedHeader = normalizeHeading(phaseEventResolvedHeader());

	const classified = classifyTokens(source, standaloneHeader, chainHeader, resolvedHeader);
	const parsedLists = new Map<Tokens.List, Array<{ item: Tokens.ListItem; parsed: ParsedEventItem | null }>>();
	let redactedFieldCount = 0;

	for (const { token, section, isResolvedSection } of classified) {
		if (token.type !== 'list' || isResolvedSection) continue;
		const list = token as Tokens.List;
		const items = list.items.map((item) => {
			const parsed = parseEventItem(item, section, labels);
			if (parsed) {
				events.push(parsed.entry);
				redactedFieldCount += parsed.redactedCount;
			}
			return { item, parsed };
		});
		parsedLists.set(list, items);
	}

	const reconciledStates = resolveStatesMap(events, options?.states);
	const stripResolvedSections = events.length > 0 || options?.states !== undefined;

	let anyListChanged = false;
	let anySectionStripped = false;
	let rebuiltSource = '';

	for (const { token, isResolvedSection } of classified) {
		if (isResolvedSection && stripResolvedSections) {
			anySectionStripped = true;
			continue;
		}
		if (token.type !== 'list') {
			rebuiltSource += token.raw;
			continue;
		}

		const list = token as Tokens.List;
		const items = parsedLists.get(list) ?? [];
		let listRebuilt = '';
		let listChanged = false;

		for (const { item, parsed } of items) {
			if (!parsed) {
				listRebuilt += item.raw;
				continue;
			}

			const statusBullet = formatStatusBullet(reconciledStates.get(parsed.entry.normalizedTitle));
			if (parsed.redactedCount > 0 || statusBullet !== undefined || parsed.statusItems.size > 0) {
				listChanged = true;
				const excluded = parsed.statusItems.size > 0 ? new Set([...parsed.redactedItems, ...parsed.statusItems]) : parsed.redactedItems;
				listRebuilt += rebuildAffectedItem(item, excluded, detectChildIndent(item), statusBullet);
			} else {
				listRebuilt += item.raw;
			}
		}

		if (listChanged) {
			anyListChanged = true;
			const listTrailingWhitespace = /\s*$/.exec(list.raw)?.[0] ?? '';
			rebuiltSource += listRebuilt.replace(/\s+$/, '') + listTrailingWhitespace;
		} else {
			rebuiltSource += list.raw;
		}
	}

	if (redactedFieldCount === 0 && !anyListChanged && !anySectionStripped) {
		return { events, summaryMarkdown: markdown, redactedFieldCount: 0, reconciledStates };
	}

	return {
		events,
		summaryMarkdown: anySectionStripped ? cleanupStrippedResolvedSections(rebuiltSource, source.endsWith('\n')) : rebuiltSource,
		redactedFieldCount,
		reconciledStates,
	};
}

/**
 * Match persisted event states against a plan's parsed events.
 * Preserved events keep their tracked status across Plot Planner refreshes and minor edits;
 * retired or deleted events drop out without crashing or injecting orphaned entries.
 * When two recorded titles match the same event, the state with the higher `updatedScene` wins.
 */
interface ReconcileStatesResult {
	matched: Map<string, ResolvedPhaseEventState>;
	unmatchedResolved: ResolvedPhaseEventState[];
}

function reconcileStatesInternal(
	events: readonly PhaseEventEntry[],
	states: readonly ResolvedPhaseEventState[]
): ReconcileStatesResult {
	const matched = new Map<string, ResolvedPhaseEventState>();
	const unmatchedResolved: ResolvedPhaseEventState[] = [];
	if (states.length === 0) return { matched, unmatchedResolved };

	const eventsByNormalized = new Map<string, PhaseEventEntry>();
	for (const event of events) {
		if (!eventsByNormalized.has(event.normalizedTitle)) {
			eventsByNormalized.set(event.normalizedTitle, event);
		}
	}

	const setIfNewer = (event: PhaseEventEntry, state: ResolvedPhaseEventState) => {
		const existing = matched.get(event.normalizedTitle);
		if (!existing || state.updatedScene >= existing.updatedScene) {
			matched.set(event.normalizedTitle, {
				...state,
				title: event.title,
				normalizedTitle: event.normalizedTitle,
			});
		}
	};

	for (const state of states) {
		const direct = eventsByNormalized.get(state.normalizedTitle);
		if (direct) {
			setIfNewer(direct, state);
			continue;
		}
		const fuzzy = events.length > 0 ? findPhaseEvent(events, state.title) : null;
		if (fuzzy?.status === 'found') {
			setIfNewer(fuzzy.event, state);
			continue;
		}
		if (state.status === 'resolved') {
			unmatchedResolved.push(state);
		}
	}

	unmatchedResolved.sort((a, b) => (a.resolvedScene ?? a.updatedScene) - (b.resolvedScene ?? b.updatedScene));
	return { matched, unmatchedResolved };
}

export function reconcilePhaseEventStates(
	events: readonly PhaseEventEntry[],
	states: readonly ResolvedPhaseEventState[]
): Map<string, ResolvedPhaseEventState> {
	return reconcileStatesInternal(events, states).matched;
}

export function getUnmatchedResolvedPhaseEventStates(
	events: readonly PhaseEventEntry[],
	states: readonly ResolvedPhaseEventState[] | undefined
): ResolvedPhaseEventState[] {
	return states?.length ? reconcileStatesInternal(events, states).unmatchedResolved : [];
}

function resolveStatesMap(
	events: readonly PhaseEventEntry[],
	states: ParsePhaseEventsOptions['states']
): Map<string, ResolvedPhaseEventState> {
	if (!states || events.length === 0) return new Map();
	if ('get' in states) return new Map(states);
	return reconcilePhaseEventStates(events, states);
}

function extractEventBodyMarkdown(item: Tokens.ListItem): string {
	const lines = item.raw.replace(/\r\n?/g, '\n').split('\n');
	return stripCommonIndent(lines.slice(1)).join('\n').trim();
}

function stripOuterListBullet(raw: string): string {
	const lines = raw.replace(/\r\n?/g, '\n').split('\n');
	if (lines.length === 0) return '';
	const first = lines[0]!.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '');
	if (lines.length === 1) return first.trim();
	const rest = stripCommonIndent(lines.slice(1)).join('\n').trim();
	return rest ? `${first}\n${rest}`.trim() : first.trim();
}

/**
 * Split a Phase Events Markdown document into display blocks for the UI: non-event Markdown chunks
 * stay intact for `<MarkdownContent>`, while lists containing Phase Events expose structured entries
 * alongside their lossless sub-body Markdown so status badges render beside each event title.
 */
export function segmentPhaseEventsForDisplay(markdown: string): {
	blocks: PhaseEventDisplayBlock[];
	events: PhaseEventEntry[];
} {
	const events: PhaseEventEntry[] = [];
	const blocks: PhaseEventDisplayBlock[] = [];
	if (!markdown.trim()) return { blocks, events };

	const normalized = markdown.replace(/\r\n?/g, '\n');
	const source = stripCodeFences(normalized);
	const labels = readLabels();
	const standaloneHeader = normalizeHeading(phaseEventStandaloneHeader());
	const chainHeader = normalizeHeading(phaseEventChainHeader());
	const resolvedHeader = normalizeHeading(phaseEventResolvedHeader());

	let pendingMarkdown = '';

	const flushMarkdown = () => {
		if (pendingMarkdown.trim()) {
			blocks.push({ type: 'markdown', content: pendingMarkdown.trim() });
		}
		pendingMarkdown = '';
	};

	for (const { token, section, isResolvedSection } of classifyTokens(source, standaloneHeader, chainHeader, resolvedHeader)) {
		if (token.type !== 'list') {
			pendingMarkdown += token.raw;
			continue;
		}

		const list = token as Tokens.List;
		const parsedItems = list.items.map((item) => ({
			item,
			parsed: isResolvedSection ? null : parseEventItem(item, section, labels),
		}));
		const hasEvents = parsedItems.some((entry) => entry.parsed !== null);

		if (!hasEvents) {
			pendingMarkdown += token.raw;
			continue;
		}

		flushMarkdown();
		const displayItems: PhaseEventDisplayItem[] = [];
		for (const { item, parsed } of parsedItems) {
			if (parsed) {
				events.push(parsed.entry);
				displayItems.push({
					kind: 'event',
					entry: parsed.entry,
					rawBodyMarkdown: extractEventBodyMarkdown(item),
				});
			} else {
				displayItems.push({
					kind: 'other',
					rawMarkdown: stripOuterListBullet(item.raw),
				});
			}
		}
		blocks.push({ type: 'event-list', items: displayItems });
	}

	flushMarkdown();
	return { blocks, events };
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
