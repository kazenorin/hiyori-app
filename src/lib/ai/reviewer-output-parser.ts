import { marked, type Token, type Tokens } from 'marked';
import { stripCodeFences } from '#lib/utils/strings.ts';
import { summaryHeader } from '#lib/definitions/common-headers.ts';
import { totalViolationsLabel, recommendationLabel, acceptAsIsLabel } from '#lib/definitions/pipeline-prompts.ts';

interface ReviewerOutputSummary {
	totalViolations: string[];
	recommendation: string[];
}

function trimOuterChars(value: string, chars: string): string {
	let start = 0;
	let end = value.length;
	while (start < end && chars.includes(value[start]!)) start++;
	while (end > start && chars.includes(value[end - 1]!)) end--;
	return value.slice(start, end);
}

/**
 * Normalize a heading for tolerant matching: strip surrounding markdown emphasis/code markers and
 * any trailing colon (ASCII or full-width), trim, and lowercase.
 */
function normalizeHeading(text: string): string {
	let value = text.trim();
	for (;;) {
		let next = trimOuterChars(value, '*_`').trim();
		while (next.endsWith(':') || next.endsWith('：')) {
			next = next.slice(0, -1).trim();
		}
		if (next === value) break;
		value = next;
	}
	return value.toLowerCase();
}

/**
 * Find the token bodies of every Summary section (headings matching the localized summary header).
 * A section ends at the next heading of equal or higher level, or the end of the document.
 */
function findSummarySectionBodies(content: string): Token[][] {
	const tokens = marked.lexer(content);
	const target = normalizeHeading(summaryHeader());
	if (!target) return [];

	const sections: Token[][] = [];
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index]!;
		if (token.type !== 'heading') continue;
		const heading = token as Tokens.Heading;
		if (normalizeHeading(heading.text ?? '') !== target) continue;

		let end = tokens.length;
		for (let next = index + 1; next < tokens.length; next++) {
			const candidate = tokens[next]!;
			if (candidate.type === 'heading' && (candidate as Tokens.Heading).depth <= heading.depth) {
				end = next;
				break;
			}
		}
		sections.push(tokens.slice(index + 1, end));
	}
	return sections;
}

function collectCandidateLines(bodyTokens: Token[]): string[] {
	const lines: string[] = [];

	const addLines = (text: string | undefined) => {
		if (!text) return;
		for (const line of text.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (trimmed) lines.push(trimmed);
		}
	};

	const visit = (token: Token) => {
		if (token.type === 'list') {
			const list = token as Tokens.List;
			for (const item of list.items) addLines(item.text);
			return;
		}
		if (token.type === 'paragraph' || token.type === 'text') {
			addLines((token as Tokens.Paragraph | Tokens.Text).text);
			return;
		}
		if (token.type === 'blockquote') {
			const blockquote = token as Tokens.Blockquote;
			if (Array.isArray(blockquote.tokens)) {
				for (const child of blockquote.tokens) visit(child);
			}
		}
	};

	for (const token of bodyTokens) visit(token);
	return lines;
}

function normalizeLabel(label: string): string {
	return label.replace(/[*_`]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const LABEL_MARKERS = ['**', '__', '*', '_', '`'] as const;

function stripClosingLabelMarker(rawLabel: string, rawValue: string): string {
	const trimmedLabel = rawLabel.trim();
	for (const marker of LABEL_MARKERS) {
		if (trimmedLabel.startsWith(marker) && !trimmedLabel.endsWith(marker) && rawValue.startsWith(marker)) {
			return rawValue.slice(marker.length);
		}
	}
	return rawValue;
}

function splitLabeledLine(line: string): { label: string; value: string } | null {
	// Nested list items embedded in a parent item's text keep their bullet marker.
	const candidate = line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '').trim();
	const asciiColon = candidate.indexOf(':');
	const fullWidthColon = candidate.indexOf('：');
	const colonIndex = asciiColon === -1 ? fullWidthColon : fullWidthColon === -1 ? asciiColon : Math.min(asciiColon, fullWidthColon);
	if (colonIndex === -1) return null;

	const rawLabel = candidate.slice(0, colonIndex);
	const label = normalizeLabel(rawLabel);
	if (!label) return null;

	// A colon placed inside emphasis markers (e.g. `**Total violations:** 0`) leaves the label's
	// closing marker right after the colon; strip only that matching marker before trimming.
	const rawValue = stripClosingLabelMarker(rawLabel, candidate.slice(colonIndex + 1));
	return { label, value: rawValue.trim() };
}

function extractSummaryFields(bodyTokens: Token[]): ReviewerOutputSummary | null {
	const totalViolationsTarget = normalizeLabel(totalViolationsLabel());
	const recommendationTarget = normalizeLabel(recommendationLabel());
	const summary: ReviewerOutputSummary = { totalViolations: [], recommendation: [] };

	for (const line of collectCandidateLines(bodyTokens)) {
		const parsed = splitLabeledLine(line);
		if (!parsed) continue;
		if (totalViolationsTarget && parsed.label === totalViolationsTarget) {
			summary.totalViolations.push(parsed.value);
		} else if (recommendationTarget && parsed.label === recommendationTarget) {
			summary.recommendation.push(parsed.value);
		}
	}

	if (summary.totalViolations.length === 0 && summary.recommendation.length === 0) return null;
	return summary;
}

function extractSummaryVerdictsFromSections(sections: Token[][]): ReviewerOutputSummary[] {
	const verdicts: ReviewerOutputSummary[] = [];
	for (const bodyTokens of sections) {
		const summary = extractSummaryFields(bodyTokens);
		if (summary) verdicts.push(summary);
	}
	return verdicts;
}

function extractSummaryVerdicts(content: string): ReviewerOutputSummary[] {
	return extractSummaryVerdictsFromSections(findSummarySectionBodies(content));
}

const COSMETIC_WRAPPER_PAIRS: readonly (readonly [string, string])[] = [
	['**', '**'],
	['__', '__'],
	['*', '*'],
	['_', '_'],
	['`', '`'],
	['[', ']'],
	['"', '"'],
	["'", "'"],
	['“', '”'],
	['‘', '’'],
	['「', '」'],
	['『', '』'],
	['【', '】'],
];

function stripCosmeticWrappers(value: string): string {
	let current = value.trim();
	for (;;) {
		let next = current;
		for (const [open, close] of COSMETIC_WRAPPER_PAIRS) {
			if (next.length >= open.length + close.length && next.startsWith(open) && next.endsWith(close)) {
				const inner = next.slice(open.length, next.length - close.length);
				// Only unwrap when the closing delimiter does not terminate an earlier span inside
				// the value (e.g. `"accept as-is" is not appropriate; use "minor edits needed"`).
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

/**
 * Normalize a recommendation value for tolerant, locale-safe comparison: trim, lowercase, and
 * collapse hyphen/whitespace runs so "accept as-is", "Accept As-Is" and "accept as is" all reduce
 * to the same form as the localized {@link acceptAsIsLabel}.
 */
function normalizeForMatch(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replace(/[-\s]+/g, ' ');
}

/**
 * True when the violation count is zero. Matches a leading `0` token so model variants like "0",
 * "0 violations" and "0 (none found)" count as zero, while "1"/"10" do not. Locale-independent:
 * the review template emits the digit `0` in every locale.
 */
function isZeroViolations(totalViolations: string): boolean {
	return /^\s*0\b/.test(stripCosmeticWrappers(totalViolations));
}

/**
 * True when the recommendation is an "accept as-is" verdict. Prefix-matches the localized label
 * (after {@link normalizeForMatch}) so trailing wording the model may add — e.g.
 * "accept as-is (no changes needed)" — still counts, while "minor edits needed" or a negated
 * "do not accept as-is" does not.
 */
function isAcceptAsIs(recommendation: string): boolean {
	const label = normalizeForMatch(stripCosmeticWrappers(acceptAsIsLabel()));
	if (label.length === 0) return false;

	const normalized = normalizeForMatch(stripCosmeticWrappers(recommendation));
	if (!normalized.startsWith(label)) return false;

	const remainder = normalized.slice(label.length);
	if (remainder.length === 0) return true;

	// Reject unfilled template option lists like "[accept as-is / minor edits needed / ...]".
	if (/^\s*[/／|｜]/.test(remainder)) return false;

	// When the localized label ends with an ASCII word character, require a non-word boundary
	// so partial-word prefixes like "accept as-ish" cannot match.
	if (/[a-z0-9]$/.test(label) && /^[a-z0-9]/.test(remainder)) return false;

	return true;
}

function verdictAccepts(verdict: ReviewerOutputSummary): boolean {
	return (
		verdict.totalViolations.length > 0 &&
		verdict.recommendation.length > 0 &&
		verdict.totalViolations.every(isZeroViolations) &&
		verdict.recommendation.every(isAcceptAsIs)
	);
}

/**
 * Extract fenced code blocks (backtick or tilde fences of length >= 3, with or without an info
 * string, closed or unclosed at EOF) so a review template wrapped in fences amid commentary can
 * still be parsed.
 */
function extractFencedCodeBlocks(text: string): string[] {
	const lines = text.split(/\r?\n/);
	const blocks: string[] = [];
	let current: string[] | null = null;
	let fenceChar = '';
	let fenceLength = 0;

	for (const line of lines) {
		if (current === null) {
			const opening = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
			if (!opening) continue;
			const fence = opening[1]!;
			const info = opening[2] ?? '';
			if (fence[0] === '`' && info.includes('`')) continue;
			fenceChar = fence[0]!;
			fenceLength = fence.length;
			current = [];
		} else {
			const closing = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
			if (closing && closing[1]![0] === fenceChar && closing[1]!.length >= fenceLength) {
				blocks.push(current.join('\n'));
				current = null;
				fenceChar = '';
				fenceLength = 0;
			} else {
				current.push(line);
			}
		}
	}

	if (current !== null) blocks.push(current.join('\n'));
	return blocks;
}

/**
 * Parse reviewer output and determine whether the Editor phase can be skipped.
 *
 * Only a verdict inside a localized Summary section is considered. The top-level document is
 * inspected first; if any top-level Summary section exists, it is authoritative and fenced
 * examples elsewhere must not override it (critical for avoiding a false "accept as-is" when real
 * violations exist). Only when the top-level has no Summary section do we fall back to fenced code
 * blocks (which smaller models often use to wrap the review template, with or without commentary
 * around them). If multiple Summary verdicts exist, every verdict must accept so a
 * contradictory/non-accept block can never be overridden by another block.
 *
 * The verdict is tolerant of cosmetic model deviations (formatting wrappers, extra wording,
 * casing, hyphenation, full-width colons, plain lines vs. lists) because the shared-prefix path
 * places the output-format template in a user message rather than the system prompt. Both a zero
 * violation count AND an accept-as-is recommendation are required.
 */
export function reviewerAcceptsAsIs(reviewerOutput: string | undefined): boolean {
	if (!reviewerOutput) return false;

	// Whole-response wrappers are unwrapped here; stripCodeFences intentionally only handles that
	// case, so fenced blocks amid commentary are handled by the explicit fallback below.
	const topLevelContent = stripCodeFences(reviewerOutput);
	const topLevelSections = findSummarySectionBodies(topLevelContent);
	if (topLevelSections.length > 0) {
		const topLevelVerdicts = extractSummaryVerdictsFromSections(topLevelSections);
		return topLevelVerdicts.length > 0 && topLevelVerdicts.every(verdictAccepts);
	}

	const fencedVerdicts: ReviewerOutputSummary[] = [];
	for (const block of extractFencedCodeBlocks(topLevelContent)) {
		fencedVerdicts.push(...extractSummaryVerdicts(stripCodeFences(block)));
	}
	return fencedVerdicts.length > 0 && fencedVerdicts.every(verdictAccepts);
}
