import { describe, it, expect, vi } from 'vitest';

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => {
		const map: Record<string, string> = {
			'common.headers.requirements': 'Requirements',
			'common.descriptions.requirements': 'Honor every requirement.',
			'common.labels.requirementCategories.must': 'Must',
			'common.labels.requirementCategories.should': 'Should',
			'common.labels.requirementCategories.may': 'May',
			'common.labels.requirementCategories.mustNot': 'Must not',
			'common.labels.requirementCategories.will': 'Will',
		};
		return map[key] ?? key;
	},
}));

import {
	formatRequirementsBlock,
	formatRequirementsContext,
	formatRequirementsContextFromLines,
	formatRequirementsBlockFromLines,
	renderRequirementsText,
	isDuplicateRequirement,
	appendRequirementLine,
	parseRequirementsBlock,
	findDuplicateRequirementIndexes,
	findEmptyRequirementIndexes,
	type Requirement,
} from '#lib/definitions/requirements.ts';

const req = (category: Requirement['category'], requirement: string): Requirement => ({ category, requirement });

describe('renderRequirementsText', () => {
	it('renders one modal-labeled bullet per requirement in recording order', () => {
		const text = renderRequirementsText([req('must', 'A'), req('may', 'B'), req('mustNot', 'C')]);
		expect(text).toBe('- **Must:** A\n- **May:** B\n- **Must not:** C');
	});

	it('returns empty string for an empty list', () => {
		expect(renderRequirementsText([])).toBe('');
	});
});

describe('formatRequirementsBlock', () => {
	it('returns empty string when there are no requirements (nothing to write)', () => {
		expect(formatRequirementsBlock([])).toBe('');
	});

	it('prefixes the rendered lines with the Requirements header', () => {
		expect(formatRequirementsBlock([req('will', 'X')])).toBe('## Requirements\n\n- **Will:** X');
	});
});

describe('formatRequirementsContext', () => {
	it('returns empty string when there are no requirements (no injection)', () => {
		expect(formatRequirementsContext([])).toBe('');
	});

	it('adds header + honor-description before the lines for prompt injection', () => {
		expect(formatRequirementsContext([req('should', 'Y')])).toBe('## Requirements\n\nHonor every requirement.\n\n- **Should:** Y');
	});
});

describe('formatRequirementsContextFromLines', () => {
	it('wraps a header-less block with the Requirements prompt section', () => {
		expect(formatRequirementsContextFromLines('- **Must:** A\n- **May:** B')).toBe(
			'## Requirements\n\nHonor every requirement.\n\n- **Must:** A\n- **May:** B'
		);
	});

	it('returns an empty string for blank input', () => {
		expect(formatRequirementsContextFromLines('   \n ')).toBe('');
	});
});

describe('formatRequirementsBlockFromLines', () => {
	it('rebuilds the headed block from header-less sidecar lines', () => {
		expect(formatRequirementsBlockFromLines('- **Must:** A\n- **May:** B')).toBe('## Requirements\n\n- **Must:** A\n- **May:** B');
	});

	it('returns empty string for blank input', () => {
		expect(formatRequirementsBlockFromLines('   \n ')).toBe('');
	});
});

describe('isDuplicateRequirement', () => {
	it('detects an exact category+text match', () => {
		expect(isDuplicateRequirement([req('must', 'A')], req('must', 'A'))).toBe(true);
	});

	it('allows the same text under a different category', () => {
		expect(isDuplicateRequirement([req('must', 'A')], req('may', 'A'))).toBe(false);
	});
});

describe('appendRequirementLine', () => {
	it('seeds a header-less file with the first rendered line', () => {
		expect(appendRequirementLine('', req('must', 'A'))).toBe('- **Must:** A');
	});

	it('appends subsequent lines preserving order', () => {
		expect(appendRequirementLine('- **Must:** A', req('may', 'B'))).toBe('- **Must:** A\n- **May:** B');
	});

	it('is a no-op when the exact line already exists (dedup survives resume)', () => {
		expect(appendRequirementLine('- **Must:** A', req('must', 'A'))).toBe('- **Must:** A');
	});
});

describe('parseRequirementsBlock', () => {
	it('parses canonical labeled lines into category + text rows in order', () => {
		expect(parseRequirementsBlock('- **Must:** A\n- **Must not:** B\n- **Will:** C')).toEqual({
			editable: true,
			requirements: [req('must', 'A'), req('mustNot', 'B'), req('will', 'C')],
		});
	});

	it('accepts an optional Requirements header and blank lines', () => {
		expect(parseRequirementsBlock('## Requirements\n\n- **Should:** A\n\n')).toEqual({
			editable: true,
			requirements: [req('should', 'A')],
		});
	});

	it('joins indented continuation lines into one requirement', () => {
		expect(parseRequirementsBlock('- **May:** A\n  continued\n  again')).toEqual({
			editable: true,
			requirements: [req('may', 'A continued again')],
		});
	});

	it('marks a block containing unrecognized non-empty text as not editable', () => {
		expect(parseRequirementsBlock('- **Must:** A\nfree-form note')).toEqual({
			editable: false,
			requirements: [req('must', 'A')],
		});
	});

	it('returns an editable empty list for blank input', () => {
		expect(parseRequirementsBlock('  \n')).toEqual({ editable: true, requirements: [] });
	});
});

describe('requirement draft validation', () => {
	it('flags every row with empty or whitespace-only text', () => {
		expect(findEmptyRequirementIndexes([req('must', 'A'), req('may', '   '), req('will', '')])).toEqual([1, 2]);
	});

	it('flags all rows participating in an exact duplicate', () => {
		expect(findDuplicateRequirementIndexes([req('must', 'A'), req('may', 'B'), req('must', ' A '), req('must', 'A')])).toEqual([0, 2, 3]);
	});

	it('does not treat the same text under a different category as duplicate', () => {
		expect(findDuplicateRequirementIndexes([req('must', 'A'), req('may', 'A')])).toEqual([]);
	});
});
