/**
 * Legacy Scene Plot estimate footer emitted by the removed Planner estimate channel.
 * Matches the labels the old parser read (`Estimated length`, `預計長度`) with optional
 * markdown heading/list/bold wrapping. A multiline section is recognized only when the
 * label line is a Markdown heading; an inline value must be a bare numeric estimate.
 */
const LEGACY_ESTIMATE_LINE =
	/^([ \t]*#{1,6}[ \t]+)?(?:[-*+][ \t]+)?(?:\*\*|__)?[ \t]*(?:Estimated length|預計長度)[ \t]*[:：]?[ \t]*(?:\*\*|__)?[ \t]*[:：]?[ \t]*(.*)$/i;

/** A bare estimate such as `42`, `about 10-15 scenes`, or `5 場景` — not descriptive prose. */
const LEGACY_ESTIMATE_VALUE =
	/^(?:(?:about|around|roughly|approximately|approx\.?)[ \t]+|[~≈]|約|大約|大约)?[ \t]*\d+(?:[ \t]*[-–—~][ \t]*\d+)?[ \t]*(?:scenes?|(?:個|个)?(?:場景|场景))?[ \t]*[.。]?[ \t]*$/i;

const HEADING_LINE = /^[ \t]*#{1,6}[ \t]/;

interface LegacyEstimateRange {
	index: number;
	endIndex: number;
}

function findLegacyEstimateRange(lines: string[]): LegacyEstimateRange | null {
	for (let index = 0; index < lines.length; index++) {
		const match = LEGACY_ESTIMATE_LINE.exec(lines[index].replace(/\r$/, ''));
		if (!match) continue;

		const isHeading = match[1] !== undefined;
		const trailing = match[2].trim();
		if (trailing.length > 0) {
			// Inline forms like `- **Estimated length:** 42` only own their line, and only
			// when the value is an actual estimate rather than descriptive prose.
			if (!LEGACY_ESTIMATE_VALUE.test(trailing)) continue;
			return { index, endIndex: index + 1 };
		}
		if (!isHeading) continue;

		let endIndex = index + 1;
		while (endIndex < lines.length && !HEADING_LINE.test(lines[endIndex].replace(/\r$/, ''))) endIndex++;
		return { index, endIndex };
	}
	return null;
}

/**
 * Remove legacy `Estimated length` / `預計長度` sections from a persisted Scene Plot.
 * Sections are removed without reading or emitting their number; prose outside them is
 * returned unchanged. Repeated footers are removed one after another.
 */
export function stripLegacyScenePlotEstimate(scenePlot: string): string {
	if (!scenePlot) return scenePlot;

	let prose = scenePlot;
	for (;;) {
		const lines = prose.split('\n');
		const range = findLegacyEstimateRange(lines);
		if (!range) return prose;

		const before = lines.slice(0, range.index).join('\n').trim();
		const after = lines.slice(range.endIndex).join('\n').trim();
		prose = [before, after].filter(Boolean).join('\n\n');
	}
}
