import { ls } from '#lib/localization/index.ts';
import { requirementsHeader, sectionFormat } from '#lib/definitions/common-headers.ts';

/** Modal-verb categories the world-builder agent can assign to an explicit requirement. */
export const REQUIREMENT_CATEGORIES = ['must', 'should', 'may', 'mustNot', 'will'] as const;
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];

export interface Requirement {
	category: RequirementCategory;
	requirement: string;
}

/** Localized modal-verb label for a category (e.g. `must` → "Must"). */
export function requirementCategoryLabel(category: RequirementCategory): string {
	return ls(`common.labels.requirementCategories.${category}`);
}

/** Render requirements as `- **<Label>:** <text>` bullets, in recording order. */
export function renderRequirementLines(reqs: Requirement[]): string[] {
	return reqs.map((r) => `- **${requirementCategoryLabel(r.category)}:** ${r.requirement}`);
}

/** Header-less joined lines. Empty string when there are no requirements. */
export function renderRequirementsText(reqs: Requirement[]): string {
	return renderRequirementLines(reqs).join('\n');
}

/** Full block (`## Requirements` header + lines) for a permanent sidecar. Empty string when no requirements. */
export function formatRequirementsBlock(reqs: Requirement[]): string {
	if (reqs.length === 0) return '';
	return sectionFormat(requirementsHeader()) + renderRequirementsText(reqs);
}

/** Rebuild the headed block from header-less lines (used when folding the act-plot sidecar into act-plot.md). */
export function formatRequirementsBlockFromLines(lines: string): string {
	const trimmed = lines.trim();
	if (!trimmed) return '';
	return sectionFormat(requirementsHeader()) + trimmed;
}

/** Prompt-injection form: header + honor-description + lines. Empty string when no requirements. */
export function formatRequirementsContext(reqs: Requirement[]): string {
	if (reqs.length === 0) return '';
	return sectionFormat(requirementsHeader()) + ls('common.descriptions.requirements') + '\n\n' + renderRequirementsText(reqs);
}

export function formatRequirementsContextFromLines(lines: string): string {
	const body = lines.trim();
	if (!body) return '';
	return sectionFormat(requirementsHeader()) + ls('common.descriptions.requirements') + '\n\n' + body;
}

/** True when an identical category+text requirement is already present (in-memory dedup). */
export function isDuplicateRequirement(reqs: Requirement[], candidate: Requirement): boolean {
	return reqs.some((r) => r.category === candidate.category && r.requirement === candidate.requirement);
}

/**
 * Append one rendered line to a header-less sidecar body, deduping against existing lines.
 * Returns the input unchanged when the exact line is already present.
 */
export function appendRequirementLine(existingLines: string, req: Requirement): string {
	const line = renderRequirementLines([req])[0];
	const body = existingLines.replace(/\s+$/, '');
	if (!body) return line;
	if (body.split('\n').includes(line)) return existingLines;
	return `${body}\n${line}`;
}

export interface ParsedRequirementsBlock {
	editable: boolean;
	requirements: Requirement[];
}

/** Parse the canonical Markdown block into editable rows; unsupported text keeps the raw editor available. */
export function parseRequirementsBlock(block: string): ParsedRequirementsBlock {
	const labels = new Map(REQUIREMENT_CATEGORIES.map((category) => [requirementCategoryLabel(category), category]));
	const header = `## ${requirementsHeader()}`;
	const requirements: Requirement[] = [];
	let editable = true;
	let seenContent = false;

	for (const line of block.split('\n')) {
		if (!line.trim()) continue;
		if (line.trim() === header && !seenContent) {
			seenContent = true;
			continue;
		}

		seenContent = true;
		const match = line.match(/^-\s+\*\*(.+?):\*\*\s?(.*)$/);
		const category = match ? labels.get(match[1]) : undefined;
		if (match && category) {
			requirements.push({ category, requirement: match[2].trim() });
			continue;
		}

		const previous = requirements.at(-1);
		if (/^\s/.test(line) && previous) {
			previous.requirement = `${previous.requirement} ${line.trim()}`.trim();
			continue;
		}

		editable = false;
	}

	return { editable, requirements };
}

export function findEmptyRequirementIndexes(reqs: Requirement[]): number[] {
	return reqs.flatMap((req, index) => (req.requirement.trim() ? [] : [index]));
}

export function findDuplicateRequirementIndexes(reqs: Requirement[]): number[] {
	const counts = new Map<string, number>();
	for (const req of reqs) {
		const key = `${req.category}\u0000${req.requirement.trim()}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return reqs.flatMap((req, index) => {
		const key = `${req.category}\u0000${req.requirement.trim()}`;
		return (counts.get(key) ?? 0) > 1 ? [index] : [];
	});
}
