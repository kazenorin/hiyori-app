import type { PipelineState } from './types';

export const GM_OUTPUT_MISSING_ERROR = 'Game Master produced no output; refusing to complete the Game Master phase.';
export const GM_DECISIONS_MISSING_ERROR = 'Game Master produced no decisions; refusing to finalize the scene.';

export function assertGmOutput(state: PipelineState): void {
	if (!state.gameMasterOutput?.trim()) {
		throw new Error(GM_OUTPUT_MISSING_ERROR);
	}
}

export function assertGmDecisions(state: PipelineState): void {
	if (!state.gameData?.decisions?.length) {
		throw new Error(GM_DECISIONS_MISSING_ERROR);
	}
}
