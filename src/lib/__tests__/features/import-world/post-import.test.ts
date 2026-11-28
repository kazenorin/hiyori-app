import { describe, it, expect } from 'vitest';
import { resolvePostImportPlan } from '#lib/features/import-world/post-import.ts';
import type { ImportResult } from '#lib/features/import-world/types.ts';

function makeResult(overrides: Partial<ImportResult> = {}): ImportResult {
	return {
		success: true,
		storyId: 'story-1',
		actId: 'act-1',
		lastActId: 'act-1',
		actLineId: 'line-1',
		warnings: [],
		importComplete: true,
		...overrides,
	};
}

describe('resolvePostImportPlan', () => {
	// A normal import must still land the user on their story; the old code only
	// navigated on the interview branch.
	it('selects the story for a normal import without an interview', () => {
		const plan = resolvePostImportPlan(makeResult({ needsInterview: false }));
		expect(plan).toEqual({ selectStory: true, startInterview: false, warnNoWorld: false });
	});

	it('selects and interviews when a world document exists', () => {
		const plan = resolvePostImportPlan(makeResult({ needsInterview: true, worldContent: '# World' }));
		expect(plan).toEqual({ selectStory: true, startInterview: true, warnNoWorld: false });
	});

	// The silent no-op: needsInterview with no world document used to report bare
	// success and do nothing at all.
	it('warns instead of silently completing when the interview has no world document', () => {
		const plan = resolvePostImportPlan(makeResult({ needsInterview: true, worldContent: undefined }));
		expect(plan).toEqual({ selectStory: true, startInterview: false, warnNoWorld: true });
	});

	it.each(['storyId', 'lastActId', 'actLineId'] as const)('does not select or interview when %s is missing', (identifier) => {
		const plan = resolvePostImportPlan(makeResult({ [identifier]: undefined, needsInterview: true, worldContent: '# World' }));
		expect(plan.selectStory).toBe(false);
		expect(plan.startInterview).toBe(false);
	});
});
