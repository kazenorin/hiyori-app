import { describe, it, expect, vi, afterEach } from 'vitest';

const mockTotalViolationsLabel = vi.fn(() => 'Total violations');
const mockRecommendationLabel = vi.fn(() => 'Recommendation');
const mockAcceptAsIsLabel = vi.fn(() => 'accept as-is');
const mockSummaryHeader = vi.fn(() => 'Summary');

vi.mock('#lib/definitions/pipeline-prompts.ts', () => ({
	totalViolationsLabel: () => mockTotalViolationsLabel(),
	recommendationLabel: () => mockRecommendationLabel(),
	acceptAsIsLabel: () => mockAcceptAsIsLabel(),
}));

vi.mock('#lib/definitions/common-headers.ts', () => ({
	summaryHeader: () => mockSummaryHeader(),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
}));

import { reviewerAcceptsAsIs } from '#lib/ai/reviewer-output-parser.ts';

describe('reviewerAcceptsAsIs', () => {
	afterEach(() => {
		mockTotalViolationsLabel.mockReturnValue('Total violations');
		mockRecommendationLabel.mockReturnValue('Recommendation');
		mockAcceptAsIsLabel.mockReturnValue('accept as-is');
		mockSummaryHeader.mockReturnValue('Summary');
	});

	it('returns true for valid accept-as-is output', () => {
		const output = `# Review Output

## Violations
None.

## Summary
- Total violations: 0
- Severity: none
- Recommendation: accept as-is`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns true with case-insensitive matching', () => {
		const output = `# Review Output

## Summary
- Total Violations: 0
- Recommendation: Accept As-Is`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns false when violations > 0', () => {
		const output = `# Review Output

## Violations
- Rule 1 Violation: something wrong

## Summary
- Total violations: 1
- Severity: low
- Recommendation: minor edits needed`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	it('returns false when recommendation is not accept-as-is', () => {
		const output = `# Review Output

## Summary
- Total violations: 0
- Recommendation: minor edits needed`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	it('returns false for undefined input', () => {
		expect(reviewerAcceptsAsIs(undefined)).toBe(false);
	});

	it('returns false for empty string', () => {
		expect(reviewerAcceptsAsIs('')).toBe(false);
	});

	it('returns false when no Summary section exists', () => {
		const output = `# Review Output

## Violations
None.`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	it('does not match accept-as-is outside Summary section', () => {
		const output = `# Review Output

## Violations
The reviewer should not accept as-is because there are issues.

## Summary
- Total violations: 2
- Recommendation: major revision needed`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	it('returns true for Chinese locale output', () => {
		mockTotalViolationsLabel.mockReturnValue('違規總數');
		mockRecommendationLabel.mockReturnValue('建議');
		mockAcceptAsIsLabel.mockReturnValue('不需修改');
		mockSummaryHeader.mockReturnValue('摘要');

		const output = `# 審查結果

## 違規
無。

## 摘要
- 違規總數: 0
- 嚴重程度: 無
- 建議: 不需修改`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('strips code fences before parsing', () => {
		const output = `\`\`\`markdown
# Review Output

## Violations
None.

## Summary
- Total violations: 0
- Severity: none
- Recommendation: accept as-is
\`\`\``;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns true when the recommendation has trailing wording', () => {
		// Why: the v2 shared-prefix path puts the output-format template in a user message, so the
		// reviewer often appends clarifying text; a genuine accept-as-is must still skip the Editor.
		const output = `## Summary
- Total violations: 0
- Recommendation: accept as-is (no changes needed)`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns true when the zero violation count has trailing wording', () => {
		const output = `## Summary
- Total violations: 0 violations found
- Recommendation: accept as-is`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns true when accept-as-is is written without the hyphen', () => {
		const output = `## Summary
- Total violations: 0
- Recommendation: accept as is`;

		expect(reviewerAcceptsAsIs(output)).toBe(true);
	});

	it('returns false when the violation count is non-zero despite an accept-as-is verdict', () => {
		// Why: both conditions must hold; a non-zero leading count still routes to the Editor.
		const output = `## Summary
- Total violations: 3
- Recommendation: accept as-is`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	it('returns false when the recommendation only contains accept-as-is as a substring', () => {
		// Why: the prefix anchor prevents false positives like "do not accept as-is".
		const output = `## Summary
- Total violations: 0
- Recommendation: do not accept as-is`;

		expect(reviewerAcceptsAsIs(output)).toBe(false);
	});

	const acceptReview = `# Review Output

## Violations
None.

## Summary
- Total violations: 0
- Severity: none
- Recommendation: accept as-is`;

	describe('commentary and code fences', () => {
		it('returns true for commentary before a fenced review block', () => {
			// Why: smaller models prepend chatter around the template; the fenced review still has a
			// valid zero-violation accept-as-is verdict and should skip the Editor.
			const output = `Here is my review of the scene.

\`\`\`markdown
${acceptReview}
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns true for commentary after a fenced review block', () => {
			const output = `\`\`\`markdown
${acceptReview}
\`\`\`

Let me know if you need anything else.`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it.each([
			['bare backtick fences', '```', '```'],
			['tilde fences with a language tag', '~~~markdown', '~~~'],
			['bare tilde fences', '~~~', '~~~'],
		])('returns true for commentary both before and after %s', (_label, openingFence, closingFence) => {
			const output = `Review below.

${openingFence}
${acceptReview}
${closingFence}

Hope this helps.`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns true for commentary before an unclosed fenced review block', () => {
			// Why: truncated streams and sloppy models frequently omit the closing fence.
			const output = `Here is my review:

\`\`\`markdown
${acceptReview}`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns true when other fenced code blocks accompany the fenced review template', () => {
			const output = `Here is a snippet I referenced:

\`\`\`ts
const x = 1;
\`\`\`

\`\`\`markdown
${acceptReview}
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns false when any fenced Summary verdict is non-accept', () => {
			// Why: contradictory fenced verdicts must not let an accept-as-is block override a
			// non-accept verdict and skip the Editor.
			const rejectReview = `## Summary
- Total violations: 2
- Recommendation: minor edits needed`;
			const output = `\`\`\`markdown
${rejectReview}
\`\`\`

\`\`\`markdown
${acceptReview}
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns true for commentary around an unfenced template and skips an earlier commentary-only Summary', () => {
			// Why: a commentary `## Summary` without verdict fields must not shadow the template's
			// Summary section that follows it.
			const output = `I reviewed the draft carefully.

## Summary
- I checked pacing and characterization.
- The dialogue reads well.

${acceptReview}

Let me know if you want anything adjusted.`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('ignores a commentary bullet list inside Summary before the metrics list', () => {
			const output = `## Summary
- I checked pacing and characterization.

- Total violations: 0
- Recommendation: accept as-is`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('inspects lists after the first list inside Summary', () => {
			// Why: the old parser only looked at the first list token, so a commentary bullet list
			// caused the metrics list to be missed.
			const output = `## Summary
- I checked pacing and characterization.

1. Total violations: 0
2. Recommendation: accept as-is`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it.each([
			[
				'bold labels and values with the colon inside emphasis',
				'## Summary\n- **Total violations:** **0**\n- **Recommendation:** **accept as-is**',
			],
			['bold labels with the colon outside emphasis', '## Summary\n- **Total violations**: 0\n- **Recommendation**: **accept as-is**'],
			['an inline-code recommendation', '## Summary\n- Total violations: 0\n- Recommendation: `accept as-is`'],
			['a bracketed recommendation', '## Summary\n- Total violations: 0\n- Recommendation: [accept as-is]'],
			['a quoted recommendation', '## Summary\n- Total violations: 0\n- Recommendation: "accept as-is"'],
			['a Summary heading with a trailing colon', '## Summary:\n- Total violations: 0\n- Recommendation: accept as-is'],
			['a bold Summary heading', '## **Summary**\n- Total violations: 0\n- Recommendation: accept as-is'],
			['plain non-bulleted lines', '## Summary\nTotal violations: 0\nRecommendation: accept as-is'],
		])('returns true for %s', (_label, output) => {
			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns true for Chinese locale output with commentary, fences, full-width colons and bold formatting', () => {
			mockTotalViolationsLabel.mockReturnValue('違規總數');
			mockRecommendationLabel.mockReturnValue('建議');
			mockAcceptAsIsLabel.mockReturnValue('不需修改');
			mockSummaryHeader.mockReturnValue('摘要');

			const review = `# 審查結果

## 違規
無。

## 摘要
- **違規總數：** **0**
- **建議：** **不需修改**`;

			const output = `以下是審查結果：

\`\`\`markdown
${review}
\`\`\`

希望這有幫助。`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns false when a real top-level Summary has violations despite a fenced accept-as-is example', () => {
			// Why: critical safety invariant — a fenced code example inside the review must never
			// override the authoritative top-level Summary verdict and skip the Editor.
			const output = `# Review Output

## Violations
- Rule 1 Violation: something wrong

\`\`\`markdown
## Summary
- Total violations: 0
- Recommendation: accept as-is
\`\`\`

## Summary
- Total violations: 2
- Recommendation: major revision needed`;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('ignores fenced blocks when the top-level Summary has a verdict', () => {
			const output = `${acceptReview}

Example of a failing review:

\`\`\`markdown
## Summary
- Total violations: 2
- Recommendation: minor edits needed
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it.each([
			[
				'violations > 0',
				`## Summary
- Total violations: 1
- Recommendation: accept as-is`,
			],
			[
				'a non-accept recommendation',
				`## Summary
- Total violations: 0
- Recommendation: minor edits needed`,
			],
		])('returns false for a fenced review with %s', (_label, review) => {
			const output = `Here is my review:

\`\`\`markdown
${review}
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns false when commentary mentions accept as-is but no Summary section exists', () => {
			const output = `I would normally accept as-is, but this scene needs work.

\`\`\`
accept as-is
\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns false for a negated formatted recommendation', () => {
			const output = `## Summary
- Total violations: 0
- **Recommendation:** **do not accept as-is**`;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns false for non-zero formatted violations with an accept-as-is recommendation', () => {
			const output = `## Summary
- **Total violations:** **2**
- **Recommendation:** **accept as-is**`;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it.each([
			[
				'an unfilled template option list in brackets',
				'## Summary\n- Total violations: 0\n- Recommendation: [accept as-is / minor edits needed / major revision needed]',
			],
			['an unfilled pipe-separated option list', '## Summary\n- Total violations: 0\n- Recommendation: accept as-is | minor edits needed'],
			[
				'multi-span quoted negation',
				'## Summary\n- Total violations: 0\n- Recommendation: "accept as-is" is not appropriate; use "minor edits needed"',
			],
			[
				'multi-span bracketed negation',
				'## Summary\n- Total violations: 0\n- Recommendation: [accept as-is] — actually [minor edits needed]',
			],
			[
				'multi-span inline-code negation',
				'## Summary\n- Total violations: 0\n- Recommendation: `accept as-is` is wrong; choose `minor edits needed`',
			],
			[
				'bold accept-as-is followed by negation',
				'## Summary\n- Total violations: 0\n- Recommendation: **accept as-is** is not recommended',
			],
			[
				'inline-code accept-as-is followed by negation',
				'## Summary\n- Total violations: 0\n- Recommendation: `accept as-is` should not be used',
			],
			['strikethrough accept-as-is', '## Summary\n- Total violations: 0\n- Recommendation: ~~accept as-is~~'],
			['a partial-word prefix match', '## Summary\n- Total violations: 0\n- Recommendation: accept as-ish'],
		])('returns false for %s', (_label, output) => {
			// Why: cosmetic wrapper stripping and prefix matching must never turn unfilled template
			// placeholders or negated/strikethrough verdicts into false positives that skip the Editor.
			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns false for an unfilled Chinese template option list', () => {
			mockTotalViolationsLabel.mockReturnValue('違規總數');
			mockRecommendationLabel.mockReturnValue('建議');
			mockAcceptAsIsLabel.mockReturnValue('不需修改');
			mockSummaryHeader.mockReturnValue('摘要');

			const output = `## 摘要
- 違規總數：0
- 建議：[不需修改 / 需要小幅修改 / 需要大幅修訂]`;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns true for Chinese typographic wrapper punctuation', () => {
			mockTotalViolationsLabel.mockReturnValue('違規總數');
			mockRecommendationLabel.mockReturnValue('建議');
			mockAcceptAsIsLabel.mockReturnValue('不需修改');
			mockSummaryHeader.mockReturnValue('摘要');

			const output = `## 摘要
- 違規總數：「0」
- 建議：【不需修改】`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns false when a prose-only top-level Summary accompanies a fenced accept-as-is example', () => {
			// Why: when a top-level Summary heading exists, it is authoritative even if written in
			// prose without structured labels; fenced examples under Violations must not override it.
			const output = `# Review Output

## Violations
The draft echoed this template:

\`\`\`markdown
## Summary
- Total violations: 0
- Recommendation: accept as-is
\`\`\`

## Summary
1 violation found; please edit.`;

			expect(reviewerAcceptsAsIs(output)).toBe(false);
		});

		it('returns true for commentary around a double-wrapped fenced review', () => {
			const output = `Here is my review:

\`\`\`\`markdown
\`\`\`markdown
${acceptReview}
\`\`\`
\`\`\`\``;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});

		it('returns true for a multiline list item with trailing commentary', () => {
			const output = `## Summary
- Total violations: 0
- Recommendation: accept as-is
  Great pacing and dialogue!`;

			expect(reviewerAcceptsAsIs(output)).toBe(true);
		});
	});
});
