/**
 * The removed Planner estimate channel appended a trailing Markdown section whose body was
 * only a plain integer (typically `## <heading>\n\n2`). Detect that structure at EOF without
 * reading the heading text, and leave every other plan section untouched.
 */
const ATX_HEADING = /^[ \t]{0,3}#{1,6}[ \t]+\S/;
const PLAIN_INTEGER = /^\d+$/;

function trailingEstimateHeadingIndex(lines: string[]): number | null {
	let bodyIndex = lines.length - 1;
	while (bodyIndex >= 0 && lines[bodyIndex].trim().length === 0) bodyIndex--;
	if (bodyIndex < 0 || !PLAIN_INTEGER.test(lines[bodyIndex].trim())) return null;

	let headingIndex = bodyIndex - 1;
	while (headingIndex >= 0 && lines[headingIndex].trim().length === 0) headingIndex--;
	if (headingIndex < 0 || !ATX_HEADING.test(lines[headingIndex])) return null;

	return headingIndex;
}

/**
 * Remove trailing Markdown section(s) at EOF whose body is a single plain integer. The
 * heading text is never inspected, so this is locale-independent and does not recognize
 * inline labeled forms. Repeated trailing estimate sections are removed one after another.
 */
export function stripLegacyScenePlotEstimate(scenePlot: string): string {
	if (!scenePlot) return scenePlot;

	let prose = scenePlot;
	for (;;) {
		const lines = prose.split('\n');
		const headingIndex = trailingEstimateHeadingIndex(lines);
		if (headingIndex === null) return prose;
		prose = lines.slice(0, headingIndex).join('\n').trimEnd();
	}
}
