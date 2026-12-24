import { ls } from '#lib/localization/index.ts';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { findPhaseEvent, parsePhaseEvents, type ParsedPhaseEvents, type PhaseEventEntry } from '#lib/ai/phase-event-parser.ts';
import { stripLegacyScenePlotEstimate } from '#lib/ai/scene-plot-legacy-estimate.ts';
import {
	phaseEventConstraintsLabel,
	phaseEventEndingAlignmentLabel,
	phaseEventOutcomeLabel,
	phaseEventSectionLabel,
	phaseEventSectionName,
	phaseEventStateDeltaLabel,
	phaseEventTriggerLabel,
} from '#lib/definitions/pipeline-prompts.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';
import { log } from './utils';
import { upcomingScenePlotHeader } from '#lib/definitions/common-headers.ts';

function formatHiddenFields(event: PhaseEventEntry): string[] {
	const lines: string[] = [];
	if (event.outcome) lines.push(`- **${phaseEventOutcomeLabel()}:** ${event.outcome}`);
	if (event.stateDelta) lines.push(`- **${phaseEventStateDeltaLabel()}:** ${event.stateDelta}`);
	if (event.constraints) lines.push(`- **${phaseEventConstraintsLabel()}:** ${event.constraints}`);
	if (event.endingAlignment) lines.push(`- **${phaseEventEndingAlignmentLabel()}:** ${event.endingAlignment}`);
	return lines;
}

function formatFoundEvent(event: PhaseEventEntry): string {
	return [`### ${event.title}`, ...formatHiddenFields(event)].join('\n');
}

function formatDuplicateEvent(event: PhaseEventEntry): string {
	const lines = [`### ${event.title}`, `- **${phaseEventSectionLabel()}:** ${phaseEventSectionName(event.section)}`];
	if (event.trigger) lines.push(`- **${phaseEventTriggerLabel()}:** ${event.trigger}`);
	return [...lines, ...formatHiddenFields(event)].join('\n');
}

export function allowReadPhaseEventTools(plotMode: PlotMode | undefined, parsed: ParsedPhaseEvents | undefined): boolean {
	return plotMode === 'phaseEvent' && (parsed?.redactedFieldCount ?? 0) > 0;
}

export function createReadPhaseEventTool(parsed: ParsedPhaseEvents) {
	const headerParams = { upcomingScenePlotHeader: upcomingScenePlotHeader() };
	return tool({
		description: ls('tools.readPhaseEvent.description', headerParams),
		inputSchema: z.object({
			eventName: z.string().min(1).describe(ls('tools.readPhaseEvent.parameters.eventName', headerParams)),
		}),
		execute: async ({ eventName }): Promise<string> => {
			if (parsed.events.length === 0) {
				await log('read-phase-event: no plan');
				return ls('tools.readPhaseEvent.messages.noPlan');
			}

			const result = findPhaseEvent(parsed.events, eventName);
			await log(`read-phase-event query="${eventName}" status=${result.status}`);

			switch (result.status) {
				case 'found':
					if (!result.event.hasHiddenFields) {
						return ls('tools.readPhaseEvent.messages.noHiddenFields', { eventName: result.event.title });
					}
					return formatFoundEvent(result.event);
				case 'duplicate': {
					const header = ls('tools.readPhaseEvent.messages.duplicateHeader', { eventName });
					return `${header}\n\n${result.events.map(formatDuplicateEvent).join('\n\n')}`;
				}
				case 'ambiguous':
					return ls('tools.readPhaseEvent.messages.ambiguous', {
						eventName,
						candidates: result.candidates.join(', '),
					});
				case 'not-found':
					return ls('tools.readPhaseEvent.messages.notFound', {
						eventName,
						availableEvents: result.available.join(', '),
					});
			}
		},
	});
}

export function buildReadPhaseEventTools(plotMode: PlotMode | undefined, upcomingScenePlot: string | undefined): ToolSet {
	if (plotMode !== 'phaseEvent' || !upcomingScenePlot?.trim()) return {};
	const cleaned = stripLegacyScenePlotEstimate(upcomingScenePlot);
	const parsed = parsePhaseEvents(cleaned);
	if (!allowReadPhaseEventTools(plotMode, parsed)) return {};
	return { 'read-phase-event': createReadPhaseEventTool(parsed) };
}
