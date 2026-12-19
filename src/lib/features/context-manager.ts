import { getActLine, getLatestActShortSummaryEntry, updateActShortSummary } from '#lib/db/act-lines.ts';
import { traceActLineChain } from '#lib/db/acts.ts';
import { findScenePlotMessage } from '#lib/ai/chat/message-queries.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';

export interface ScenePlotContext {
	messageId: string;
	scenePlot: string;
	ownerSceneNumber: number;
	editable: boolean;
}

export interface StorySoFarEntry {
	eventId: string;
	actLineId: string;
	actNumber: number;
	lineName: string;
	isMainLine: boolean;
	value: string;
}

export function resolveScenePlot(
	messages: UIMessage[],
	clickedSceneNumber: number,
	plotMode: PlotMode,
	lastSceneNumber: number | null,
	options?: { minSequence?: number }
): ScenePlotContext | null {
	const owner = findScenePlotMessage(messages, clickedSceneNumber, plotMode, options);
	if (!owner?.scenePlot) return null;
	return {
		messageId: owner.id,
		scenePlot: owner.scenePlot,
		ownerSceneNumber: owner.sceneNumber,
		editable: lastSceneNumber !== null && owner.sceneNumber === lastSceneNumber,
	};
}

/**
 * Resolve which message sequence should bound the Phase Event status lookup in ScenePlotPanel.
 * In `phaseEvent` mode the panel displays the latest plan (`ownerSeq`), which may belong to a
 * newer scene than the clicked message (`clickedSeq`), or an older scene if Plot Planner has not
 * refreshed since; using `Math.max` ensures statuses align with the displayed plan's phase.
 */
export function resolveScenePlotStatusSequence(clickedSeq: number | null, ownerSeq: number | null): number | null {
	if (clickedSeq !== null && ownerSeq !== null) return Math.max(clickedSeq, ownerSeq);
	return ownerSeq ?? clickedSeq;
}

/** Mirrors run-manager.ts:600-608 — this list IS previousActSummaries, newest act first. */
export async function getStorySoFar(actLineId: string): Promise<StorySoFarEntry[]> {
	const chain = await traceActLineChain(actLineId);
	const ancestors = chain.slice(0, -1).reverse();
	const entries: StorySoFarEntry[] = [];
	for (const ancestor of ancestors) {
		const summary = await getLatestActShortSummaryEntry(ancestor.actLineId);
		if (!summary?.value) continue;
		const line = await getActLine(ancestor.actLineId);
		entries.push({
			eventId: summary.eventId,
			actLineId: ancestor.actLineId,
			actNumber: ancestor.actNumber,
			lineName: line?.name ?? '',
			isMainLine: ancestor.isMainLine,
			value: summary.value,
		});
	}
	return entries;
}

export async function saveActShortSummary(eventId: string, value: string): Promise<void> {
	await updateActShortSummary(eventId, value.trim());
}
