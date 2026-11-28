import { describe, it, expect, vi } from 'vitest';
import { applyPostImportSelection, resolvePostImportPlan } from '#lib/features/import-world/post-import.ts';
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

function makeRecordingActions() {
	const calls: [string, string][] = [];
	const record = (name: string) =>
		vi.fn(async (id: string) => {
			calls.push([name, id]);
		});

	return {
		calls,
		actions: {
			selectStory: record('selectStory'),
			selectAct: record('selectAct'),
			selectActLine: record('selectActLine'),
			loadMessages: record('loadMessages'),
		},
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

describe('applyPostImportSelection', () => {
	it('loads the imported act line messages after selecting the story, act, and act line', async () => {
		const { actions, calls } = makeRecordingActions();

		await applyPostImportSelection(makeResult(), actions);

		expect(calls).toEqual([
			['selectStory', 'story-1'],
			['selectAct', 'act-1'],
			['selectActLine', 'line-1'],
			['loadMessages', 'line-1'],
		]);
		expect(actions.selectStory).toHaveBeenCalledWith('story-1', { ensureWorldFile: true });
	});

	it('keeps world loading enabled when the imported interview has world content', async () => {
		const { actions } = makeRecordingActions();

		await applyPostImportSelection(makeResult({ needsInterview: true, worldContent: '# World' }), actions);

		expect(actions.selectStory).toHaveBeenCalledWith('story-1', { ensureWorldFile: true });
	});

	it('skips missing-world generation when selecting a no-world interview import', async () => {
		const { actions } = makeRecordingActions();

		await applyPostImportSelection(makeResult({ needsInterview: true, worldContent: undefined }), actions);

		expect(actions.selectStory).toHaveBeenCalledWith('story-1', { ensureWorldFile: false });
	});

	it.each(['storyId', 'lastActId', 'actLineId'] as const)('calls nothing when %s is missing', async (identifier) => {
		const { actions, calls } = makeRecordingActions();

		await applyPostImportSelection(makeResult({ [identifier]: undefined }), actions);

		expect(calls).toEqual([]);
	});
});
