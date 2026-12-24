import { ls } from '#lib/localization/index.ts';
import { tool } from 'ai';
import { z } from 'zod';
import { findPhaseEvent, type ParsedPhaseEvents } from '#lib/ai/phase-event-parser.ts';
import {
	PHASE_EVENT_ALIGNMENT_MAX_POINTS,
	PHASE_EVENT_ALIGNMENT_MIN_POINTS,
	PHASE_EVENT_STATUSES,
	validatePhaseEventTransition,
	type PhaseEventRunTracker,
	type PhaseEventStatus,
} from '#lib/ai/phase-event-status.ts';
import { phaseEventStatusName } from '#lib/definitions/pipeline-prompts.ts';
import { ENDING_TYPES, type ActPhase, type PlotMode } from '#lib/ai/narrative-types.ts';
import { log } from './utils';
import { upcomingScenePlotHeader } from '#lib/definitions/common-headers.ts';

function formatPhaseEventStatus(status: PhaseEventStatus): string {
	return `\`${status}\` (${phaseEventStatusName(status)})`;
}

export function allowUpdatePhaseEventStatusTools(plotMode: PlotMode | undefined, parsed: ParsedPhaseEvents | undefined): boolean {
	return plotMode === 'phaseEvent' && (parsed?.events.length ?? 0) > 0;
}

export function createUpdatePhaseEventStatusTool(
	parsed: ParsedPhaseEvents,
	sceneNumber: number,
	actPhase: ActPhase | null,
	tracker: PhaseEventRunTracker
) {
	const headerParams = { upcomingScenePlotHeader: upcomingScenePlotHeader() };
	return tool({
		description: ls('tools.updatePhaseEventStatus.description', headerParams),
		inputSchema: z.object({
			eventName: z.string().min(1).describe(ls('tools.updatePhaseEventStatus.parameters.eventName', headerParams)),
			fromStatus: z.enum(PHASE_EVENT_STATUSES).describe(ls('tools.updatePhaseEventStatus.parameters.fromStatus', headerParams)),
			toStatus: z.enum(PHASE_EVENT_STATUSES).describe(ls('tools.updatePhaseEventStatus.parameters.toStatus')),
			endingAlignment: z
				.object({
					alignment: z.enum(ENDING_TYPES).describe(ls('tools.updatePhaseEventStatus.parameters.endingAlignment.alignment')),
					points: z
						.number()
						.int()
						.min(PHASE_EVENT_ALIGNMENT_MIN_POINTS)
						.max(PHASE_EVENT_ALIGNMENT_MAX_POINTS)
						.describe(ls('tools.updatePhaseEventStatus.parameters.endingAlignment.points')),
				})
				.optional()
				.describe(ls('tools.updatePhaseEventStatus.parameters.endingAlignment.description')),
		}),
		execute: async ({ eventName, fromStatus, toStatus, endingAlignment }): Promise<{ result: string }> => {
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
				actPhase: actPhase ?? undefined,
				endingAlignment: endingAlignment ?? undefined,
			});
			const alignmentSuffix = endingAlignment ? ` alignment=${endingAlignment.alignment} points=${endingAlignment.points}` : '';
			await log(
				`update-phase-event-status: scene=${sceneNumber} event="${event.normalizedTitle}" (${fromStatus} -> ${toStatus})${alignmentSuffix}`
			);

			if (endingAlignment) {
				return {
					result: ls('tools.updatePhaseEventStatus.messages.successWithAlignment', {
						eventName: event.title,
						fromStatus: formatPhaseEventStatus(fromStatus),
						toStatus: formatPhaseEventStatus(toStatus),
						alignment: endingAlignment.alignment,
						points: String(endingAlignment.points),
					}),
				};
			}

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
