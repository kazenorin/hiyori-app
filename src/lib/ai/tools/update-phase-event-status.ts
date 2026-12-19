import { ls } from '#lib/localization/index.ts';
import { tool } from 'ai';
import { z } from 'zod';
import { findPhaseEvent, type ParsedPhaseEvents } from '#lib/ai/phase-event-parser.ts';
import {
	PHASE_EVENT_STATUSES,
	validatePhaseEventTransition,
	type PhaseEventRunTracker,
	type PhaseEventStatus,
} from '#lib/ai/phase-event-status.ts';
import { phaseEventStatusName } from '#lib/definitions/pipeline-prompts.ts';
import type { PlotMode } from '#lib/ai/narrative-types.ts';
import { log } from './utils';

function formatPhaseEventStatus(status: PhaseEventStatus): string {
	return `\`${status}\` (${phaseEventStatusName(status)})`;
}

export function allowUpdatePhaseEventStatusTools(plotMode: PlotMode | undefined, parsed: ParsedPhaseEvents | undefined): boolean {
	return plotMode === 'phaseEvent' && (parsed?.events.length ?? 0) > 0;
}

export function createUpdatePhaseEventStatusTool(parsed: ParsedPhaseEvents, sceneNumber: number, tracker: PhaseEventRunTracker) {
	return tool({
		description: ls('tools.updatePhaseEventStatus.description'),
		inputSchema: z.object({
			eventName: z.string().min(1).describe(ls('tools.updatePhaseEventStatus.parameters.eventName')),
			fromStatus: z.enum(PHASE_EVENT_STATUSES).describe(ls('tools.updatePhaseEventStatus.parameters.fromStatus')),
			toStatus: z.enum(PHASE_EVENT_STATUSES).describe(ls('tools.updatePhaseEventStatus.parameters.toStatus')),
		}),
		execute: async ({ eventName, fromStatus, toStatus }): Promise<{ result: string }> => {
			if (parsed.events.length === 0) {
				await log(`update-phase-event-status: scene=${sceneNumber} no plan`);
				return { result: ls('tools.updatePhaseEventStatus.messages.noPlan') };
			}

			const match = findPhaseEvent(parsed.events, eventName);
			if (match.status === 'not-found') {
				await log(`update-phase-event-status: scene=${sceneNumber} query="${eventName}" status=not-found (${fromStatus} -> ${toStatus})`);
				return {
					result: ls('tools.updatePhaseEventStatus.messages.notFound', {
						eventName,
						availableEvents: match.available.join(', '),
					}),
				};
			}

			if (match.status === 'ambiguous') {
				await log(`update-phase-event-status: scene=${sceneNumber} query="${eventName}" status=ambiguous (${fromStatus} -> ${toStatus})`);
				return {
					result: ls('tools.updatePhaseEventStatus.messages.ambiguous', {
						eventName,
						candidates: match.candidates.join(', '),
					}),
				};
			}

			if (match.status === 'duplicate') {
				await log(`update-phase-event-status: scene=${sceneNumber} query="${eventName}" status=duplicate (${fromStatus} -> ${toStatus})`);
				return {
					result: ls('tools.updatePhaseEventStatus.messages.duplicate', { eventName }),
				};
			}

			const event = match.event;
			const actualStatus = tracker.getCurrentStatus(event.normalizedTitle);
			const validation = validatePhaseEventTransition(actualStatus, fromStatus, toStatus);

			if (!validation.ok) {
				await log(
					`update-phase-event-status: scene=${sceneNumber} event="${event.normalizedTitle}" rejected=${validation.reason} actual=${actualStatus} (${fromStatus} -> ${toStatus})`
				);
				switch (validation.reason) {
					case 'status-mismatch':
						return {
							result: ls('tools.updatePhaseEventStatus.messages.statusMismatch', {
								eventName: event.title,
								actual: formatPhaseEventStatus(validation.actual),
								provided: formatPhaseEventStatus(validation.provided),
							}),
						};
					case 'same-status':
						return {
							result: ls('tools.updatePhaseEventStatus.messages.sameStatus', {
								eventName: event.title,
								status: formatPhaseEventStatus(validation.status),
							}),
						};
					case 'already-resolved':
						return {
							result: ls('tools.updatePhaseEventStatus.messages.alreadyResolved', {
								eventName: event.title,
							}),
						};
					case 'invalid-transition':
						return {
							result: ls('tools.updatePhaseEventStatus.messages.invalidTransition', {
								eventName: event.title,
								actual: formatPhaseEventStatus(validation.actual),
								target: formatPhaseEventStatus(validation.target),
								allowed: validation.allowed.map(formatPhaseEventStatus).join(', '),
							}),
						};
				}
			}

			tracker.recordTransition({
				title: event.title,
				normalizedTitle: event.normalizedTitle,
				fromStatus,
				toStatus,
				sceneNumber,
			});
			await log(`update-phase-event-status: scene=${sceneNumber} event="${event.normalizedTitle}" (${fromStatus} -> ${toStatus})`);

			return {
				result: ls('tools.updatePhaseEventStatus.messages.success', {
					eventName: event.title,
					from: formatPhaseEventStatus(fromStatus),
					to: formatPhaseEventStatus(toStatus),
				}),
			};
		},
	});
}
