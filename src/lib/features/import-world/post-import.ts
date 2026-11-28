import type { ImportResult } from './types';

export interface PostImportPlan {
	selectStory: boolean;
	startInterview: boolean;
	warnNoWorld: boolean;
}

export interface PostImportActions {
	selectStory: (id: string, options?: { ensureWorldFile?: boolean }) => Promise<void>;
	selectAct: (id: string) => Promise<void>;
	selectActLine: (id: string) => Promise<void>;
	loadMessages: (id: string) => Promise<void>;
}

export async function applyPostImportSelection(result: ImportResult, actions: PostImportActions): Promise<void> {
	if (!result.storyId || !result.lastActId || !result.actLineId) return;
	await actions.selectStory(result.storyId, {
		ensureWorldFile: !result.needsInterview || Boolean(result.worldContent),
	});
	await actions.selectAct(result.lastActId);
	await actions.selectActLine(result.actLineId);
	// selectActLine only sets the active id; messages load separately, exactly as
	// the sidebar's handleSelectActLine does. Omitting this leaves chat empty.
	await actions.loadMessages(result.actLineId);
}

export function resolvePostImportPlan(result: ImportResult): PostImportPlan {
	const selectable = Boolean(result.storyId && result.lastActId && result.actLineId);
	const needsInterview = Boolean(result.needsInterview);

	return {
		selectStory: selectable,
		startInterview: needsInterview && selectable && Boolean(result.worldContent),
		warnNoWorld: needsInterview && !result.worldContent,
	};
}
