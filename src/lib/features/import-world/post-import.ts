import type { ImportResult } from './types';

export interface PostImportPlan {
	selectStory: boolean;
	startInterview: boolean;
	warnNoWorld: boolean;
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
