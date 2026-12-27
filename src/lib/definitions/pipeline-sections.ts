import { ls } from '#lib/localization/index.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';
import {
	worldContentHeader,
	actPlotHeader,
	actPhasesHeader,
	interviewTranscriptHeader,
	playerPreferencesHeader,
	writerOutputTemplateHeader,
	writerOutputHeader,
	reviewerOutputHeader,
	reviewerFeedbackHeader,
	editorOutputHeader,
	gameMasterOutputHeader,
	previousActSummaryHeader,
	previousNarrativeBodyHeader,
	turnOfEventsHeader,
	templateHeader,
	directorNotesHeader,
	storySoFarHeader,
	upcomingScenePlotHeader,
	characterProfilesHeader,
	requirementsHeader,
	sectionFormat,
} from './common-headers';
import {
	getLocalizedActPhase,
	importanceLevelLabel,
	lastSeenLabel,
	noDescriptionLabel,
	sceneDetailsLabel,
	importanceValueLabel,
	aliasesValueLabel,
	lastUpdatedLabel,
	stateLabel,
	loglineLabel,
	goalLabel,
	relationshipsLabel,
	voiceLabel,
	traitsLabel,
	actPlotDescription,
	upcomingScenePlotGuidanceDescription,
	upcomingScenePlotPhaseEventDescription,
	upcomingScenePlotPhaseEventSummaryDescription,
	phaseEventFullPlanHeader,
	phaseEventFullPlanDescription,
	phaseEventActiveReferenceHeader,
	phaseEventActiveReferenceDescription,
	phaseEventTurnUpdatesHeader,
	phaseEventTurnUpdatesDescription,
	phaseEventPhaseTransitionHeader,
	phaseEventPlotPlannerTransitionDescription,
	phaseEventGmTransitionFallbackDescription,
	phaseEventNewPhasePlanHeader,
	phaseEventGmNewPhasePlanDescription,
	phaseEventOutcomeLabel,
	phaseEventStateDeltaLabel,
	phaseEventConstraintsLabel,
	phaseEventEndingAlignmentLabel,
	phaseEventStatusActiveSince,
	phaseEventStatusName,
	phaseEventResolvedHeader,
	phaseEventResolvedDescription,
	phaseEventStatusResolvedAt,
} from './pipeline-prompts';
import { actWithNumberLabel, aliasesLabel } from '#lib/definitions/common-labels.ts';
import type { CharacterProfileEntity } from '#lib/db/character-profiles.ts';
import type { ActPhase, PlotMode } from '#lib/ai/narrative-types.ts';
import type { PhaseEventEntry } from '#lib/ai/phase-event-parser.ts';
import type { PhaseEventTransition, ResolvedPhaseEventState } from '#lib/ai/phase-event-status.ts';

export const interviewTranscriptDescription = () => ls('common.descriptions.interviewTranscript');
export const playerPreferencesDescription = () => ls('common.descriptions.playerPreferences');

/**
 * Format a top-level sectional message header: H1, optional description line, then a horizontal rule.
 * `description` (when present) sits between the H1 and the rule, each separated by a blank line.
 */
function sectionWithRule(header: string, description?: string): string {
	const desc = description ? `${description}\n\n` : '';
	return `# ${header}\n\n${desc}---\n\n`;
}

/**
 * The `# Upcoming Scene Plot` section header (H1 + guide line + horizontal rule). The guide line
 * varies by `plotMode`: guidance plans a single Scene Plot for the next scene, phaseEvent plans the
 * Phase Events for the current phase.
 */
export function upcomingScenePlotSection(plotMode: PlotMode, options?: { redacted?: boolean }): string {
	const description =
		plotMode === 'phaseEvent'
			? options?.redacted
				? upcomingScenePlotPhaseEventSummaryDescription()
				: upcomingScenePlotPhaseEventDescription()
			: upcomingScenePlotGuidanceDescription();
	return sectionWithRule(upcomingScenePlotHeader(), description);
}

export function fullPreviousPhaseEventsSection(fullPlan: string): string {
	return sectionWithRule(phaseEventFullPlanHeader(), phaseEventFullPlanDescription()) + fullPlan;
}

export interface ActivePhaseEventReferenceItem {
	event: PhaseEventEntry;
	state: ResolvedPhaseEventState;
}

/**
 * Writer-only Tier-3 tail section recalling planned `Outcome` and `Ending Alignment` for currently
 * active Phase Events. Framed explicitly as planned intent rather than established canon.
 */
export function activePhaseEventsSection(items: readonly ActivePhaseEventReferenceItem[]): string {
	const blocks = items
		.map(({ event, state }) => {
			const lines = [`### ${event.title} — ${phaseEventStatusActiveSince(state.activatedScene ?? state.updatedScene)}`];
			if (event.outcome) lines.push(`- **${phaseEventOutcomeLabel()}:** ${event.outcome}`);
			if (event.stateDelta) lines.push(`- **${phaseEventStateDeltaLabel()}:** ${event.stateDelta}`);
			if (event.constraints) lines.push(`- **${phaseEventConstraintsLabel()}:** ${event.constraints}`);
			if (event.endingAlignment) lines.push(`- **${phaseEventEndingAlignmentLabel()}:** ${event.endingAlignment}`);
			return lines.join('\n');
		})
		.filter((block) => block.includes('\n'));
	if (blocks.length === 0) return '';
	return sectionWithRule(phaseEventActiveReferenceHeader(), phaseEventActiveReferenceDescription()) + blocks.join('\n\n');
}

/**
 * Same-turn Tier-3 tail note shared by GM and Plot Planner (after `# Editor Output`) listing
 * Phase Event status transitions recorded by the Writer this scene. Contains zero outcome spoilers.
 */
export function phaseEventTurnUpdatesSection(sceneNumber: number | string, transitions: readonly PhaseEventTransition[]): string {
	if (transitions.length === 0) return '';
	const lines = transitions.map((t) => `- **${t.title}:** ${phaseEventStatusName(t.fromStatus)} → ${phaseEventStatusName(t.toStatus)}`);
	return sectionWithRule(phaseEventTurnUpdatesHeader(sceneNumber), phaseEventTurnUpdatesDescription(sceneNumber)) + lines.join('\n');
}

/**
 * Subsection appended at projection time to `# Upcoming Scene Plot` listing resolved Phase Events
 * that were retired from the active plan, so every phase sees them without mutating stored plans.
 */
export function resolvedPhaseEventsSubsection(states: readonly ResolvedPhaseEventState[]): string {
	if (states.length === 0) return '';
	const items = states.map(
		(state) => `- **${state.title}** — ${phaseEventStatusResolvedAt(state.resolvedScene ?? state.updatedScene)}`
	);
	return `## ${phaseEventResolvedHeader()}\n\n${phaseEventResolvedDescription()}\n\n${items.join('\n')}`;
}

export function plotPlannerPhaseTransitionSection(sceneNumber: number | string, previousPhase: ActPhase, nextPhase: ActPhase): string {
	const previousPhaseLabel = getLocalizedActPhase(previousPhase);
	const nextPhaseLabel = getLocalizedActPhase(nextPhase);
	return (
		sectionWithRule(phaseEventPhaseTransitionHeader(sceneNumber)) +
		phaseEventPlotPlannerTransitionDescription({
			sceneNumber,
			previousPhase: previousPhaseLabel,
			nextPhase: nextPhaseLabel,
		})
	);
}

export function gmPhaseTransitionSection(sceneNumber: number | string, previousPhase: ActPhase, nextPhase: ActPhase): string {
	const previousPhaseLabel = getLocalizedActPhase(previousPhase);
	const nextPhaseLabel = getLocalizedActPhase(nextPhase);
	return (
		sectionWithRule(phaseEventPhaseTransitionHeader(sceneNumber)) +
		phaseEventGmTransitionFallbackDescription({
			sceneNumber,
			previousPhase: previousPhaseLabel,
			nextPhase: nextPhaseLabel,
		})
	);
}

export function gmNewPhasePlanSection(
	sceneNumber: number | string,
	previousPhase: ActPhase,
	nextPhase: ActPhase,
	redactedPlan: string
): string {
	const trimmed = redactedPlan.trim();
	if (!trimmed) return '';
	const previousPhaseLabel = getLocalizedActPhase(previousPhase);
	const nextPhaseLabel = getLocalizedActPhase(nextPhase);
	return (
		sectionWithRule(
			phaseEventNewPhasePlanHeader(nextPhaseLabel),
			phaseEventGmNewPhasePlanDescription({
				sceneNumber,
				previousPhase: previousPhaseLabel,
				nextPhase: nextPhaseLabel,
			})
		) + trimmed
	);
}

/** Markdown section headings used in LLM message construction. */
export const SECTION = {
	get WORLD_CONTENT() {
		return sectionWithRule(worldContentHeader());
	},
	get ACT_PLOT() {
		return sectionWithRule(actPlotHeader(), actPlotDescription());
	},
	get WRITER_OUTPUT_TEMPLATE() {
		return sectionFormat(writerOutputTemplateHeader());
	},
	get WRITER_OUTPUT() {
		return sectionFormat(writerOutputHeader());
	},
	get REVIEWER_OUTPUT() {
		return sectionFormat(reviewerOutputHeader());
	},
	get EDITOR_OUTPUT() {
		return sectionFormat(editorOutputHeader());
	},
	get GAME_MASTER_OUTPUT() {
		return sectionFormat(gameMasterOutputHeader());
	},
	get DIRECTOR_NOTES() {
		return sectionFormat(directorNotesHeader()) + ls('common.descriptions.directorNotes') + '\n\n';
	},
	get ACT_PHASES() {
		return sectionFormat(actPhasesHeader());
	},
	get STORY_SO_FAR() {
		return sectionWithRule(storySoFarHeader());
	},
	get CHARACTER_PROFILES() {
		return sectionFormat(characterProfilesHeader()) + ls('common.descriptions.characterProfiles') + '\n\n';
	},
	get CHARACTER_PROFILES_INLINE() {
		return ls('common.descriptions.characterProfilesInline');
	},
	get CHARACTER_PROFILES_OTHER() {
		return ls('common.descriptions.characterProfilesOther');
	},
};

/** Section headings for act-plot generation phases (used by act-plot-generator). */
export const ACT_PLOT_SECTION = {
	get WORLD_CONTENT() {
		return sectionFormat(worldContentHeader());
	},
	get PREVIOUS_ACT_SUMMARY() {
		return sectionFormat(previousActSummaryHeader());
	},
	get TURN_OF_EVENTS() {
		return sectionFormat(turnOfEventsHeader());
	},
	get PLAYER_PREFERENCES() {
		return sectionFormat(playerPreferencesHeader()) + playerPreferencesDescription() + '\n\n';
	},
	get REQUIREMENTS() {
		return sectionFormat(requirementsHeader()) + ls('common.descriptions.requirements') + '\n\n';
	},
	get INTERVIEW_TRANSCRIPT() {
		return sectionFormat(interviewTranscriptHeader()) + interviewTranscriptDescription();
	},
	get WRITER_OUTPUT() {
		return sectionFormat(writerOutputHeader());
	},
	get REVIEWER_FEEDBACK() {
		return sectionFormat(reviewerFeedbackHeader());
	},
	get TEMPLATE() {
		return sectionFormat(templateHeader());
	},
	get CHARACTER_CARDS() {
		return sectionFormat(ls('pipeline.sections.actPlotCharacterCards'));
	},
	get ACT_CARDS() {
		return sectionFormat(ls('pipeline.sections.actPlotActCards'));
	},
	get CHARACTER_PROFILES() {
		return sectionFormat(ls('pipeline.sections.actPlotCharacterProfiles'));
	},
};

/** Format director's notes as a user message section. Returns empty array if no content. */
export function formatDirectorNotesSection(directorNotes: string | null | undefined): string[] {
	if (!directorNotes || directorNotes.trim().length === 0) return [];
	return [SECTION.DIRECTOR_NOTES + directorNotes];
}

/** Format the previous narrative body as a user message section. Returns empty array if no body. */
export function formatPreviousNarrativeBody(previousNarrativeBody: string | null | undefined, completedScenes: number): string[] {
	if (!previousNarrativeBody || previousNarrativeBody.trim().length === 0) return [];
	return [sectionFormat(previousNarrativeBodyHeader(completedScenes)) + previousNarrativeBody];
}

/** Format the turn of events as a user message section. Returns empty array if no content. */
export function formatTurnOfEventsSection(turnOfEvents: string | null | undefined): string[] {
	if (!turnOfEvents || turnOfEvents.trim().length === 0) return [];
	return [sectionFormat(turnOfEventsHeader()) + turnOfEvents];
}

/**
 * Format act phase boundaries as a user message section showing which scenes belong to each phase.
 * The last (current) phase is annotated with "(current)" and extends to `completedScenes`.
 * Returns empty array if no boundaries exist (e.g. guidance plot mode).
 */
export function formatActPhaseBoundariesSection(boundaries: ActPhaseBoundary[]): string[] {
	if (boundaries.length === 0) return [];
	const currentLabel = `${ls('common.labels.ongoing')} (${ls('common.labels.currentPhase')})`;
	const lines = boundaries.map((boundary, i) => {
		const phaseLabel = getLocalizedActPhase(boundary.phase);
		const start = boundary.sceneNumber;
		const isLast = i === boundaries.length - 1;

		let range: string;
		if (isLast) {
			range = ls('common.labels.scenesRange', { start, end: currentLabel });
		} else {
			const end = boundaries[i + 1].sceneNumber - 1;
			range = start === end ? ls('common.labels.sceneWithNumber', { sceneNumber: start }) : ls('common.labels.scenesRange', { start, end });
		}

		return `- ${phaseLabel}: ${range}`;
	});
	return [SECTION.ACT_PHASES + lines.join('\n')];
}

/**
 * Format the "Story So Far" section from prior-act short summaries. Returns no section when the
 * list is empty (the first act, which has no prior acts) so nothing is emitted for it.
 */
export function formatStorySoFar(summaries: { actNumber: number; summary: string }[]): string[] {
	if (summaries.length === 0) return [];
	const items = summaries.map((s) => `**${actWithNumberLabel(s.actNumber)}:** ${s.summary}`).join('\n\n');
	return [SECTION.STORY_SO_FAR + items];
}

export interface SceneDetailEntry {
	sceneNumber: number;
	details: string;
}

/**
 * Parse a profile's serialized `sceneDetails` into structured entries. The serialized form (see
 * `serializeCharacterSceneDetails`) is one `- <sceneNumber>: <text>` line per scene; a line that does not
 * start a new item is appended to the previous entry so multi-line summaries survive a round-trip.
 */
export function parseSceneDetails(sceneDetails: string): SceneDetailEntry[] {
	const entries: SceneDetailEntry[] = [];
	for (const line of sceneDetails.split('\n')) {
		const match = line.match(/^-\s*(\d+):\s*(.*)$/);
		if (match) {
			entries.push({ sceneNumber: Number(match[1]), details: match[2] });
		} else if (entries.length > 0 && line.trim().length > 0) {
			entries[entries.length - 1].details += `\n${line}`;
		}
	}
	return entries;
}

/**
 * Collapse embedded line breaks and repeated whitespace so a scene detail always occupies one line.
 * The serialized form is one `- <sceneNumber>: <text>` line per scene, so a detail must never
 * introduce a line that the parser could read as a separate item or continuation.
 */
export function normalizeSceneDetailText(details: string): string {
	return details.replace(/\s+/g, ' ').trim();
}

/**
 * Serialize scene-detail entries into the canonical `- <sceneNumber>: <text>` form,
 * ordered by ascending scene number. Scene numbers are unique keys, so duplicates
 * are rejected instead of being silently overwritten. Detail text is collapsed to a
 * single line (see `normalizeSceneDetailText`), so serialization never emits a multi-line item.
 */
export function serializeSceneDetailEntries(entries: SceneDetailEntry[]): string {
	if (!Array.isArray(entries)) {
		throw new Error('Scene detail entries must be an array.');
	}
	const seen = new Set<number>();
	for (const entry of entries) {
		if (!entry || typeof entry !== 'object') {
			throw new Error('Scene detail entry must be an object with a scene number and details.');
		}
		const { sceneNumber, details } = entry as SceneDetailEntry;
		if (typeof sceneNumber !== 'number' || !Number.isFinite(sceneNumber) || !Number.isInteger(sceneNumber)) {
			throw new Error(`Scene detail entry has an invalid scene number (${String(sceneNumber)}).`);
		}
		if (typeof details !== 'string') {
			throw new Error(`Scene detail entry for scene ${sceneNumber} must have string details.`);
		}
		if (seen.has(sceneNumber)) {
			throw new Error(`Duplicate scene number ${sceneNumber} in scene details; each scene may appear only once.`);
		}
		seen.add(sceneNumber);
	}
	return [...entries]
		.sort((a, b) => a.sceneNumber - b.sceneNumber)
		.map((entry) => `- ${entry.sceneNumber}: ${normalizeSceneDetailText(entry.details)}`)
		.join('\n');
}

/**
 * Render a profile's scene details, optionally dropping entries at or before `afterScene`.
 * v2 passes the summarization point so per-scene details already folded into the Act Summary's
 * Character Summaries (scenes <= SP) are not repeated next to the latest snapshot; v1 passes
 * nothing and keeps every entry verbatim.
 */
function renderSceneDetails(sceneDetails: string, afterScene?: number): string {
	const trimmed = sceneDetails.trim();
	if (afterScene === undefined) return trimmed;
	return parseSceneDetails(trimmed)
		.filter((entry) => entry.sceneNumber > afterScene)
		.map((entry) => `- ${entry.sceneNumber}: ${entry.details}`)
		.join('\n');
}

/**
 * Format character profiles into an inline section for the writer/reviewer/editor/GM prompts.
 * Characters with importance ≤ threshold are inlined in full, up to maxIncluded.
 * Remaining characters get a one-line reference so the LLM can retrieve them via `character-details`.
 * When `sceneDetailsAfterScene` is given, each inlined profile's scene details are filtered to
 * scenes strictly after it (v2 passes the summarization point).
 *
 * Returns ["## Character Profiles\n<description>\n\n<inline>\n\n<one-line refs>"] or [].
 */
export function formatCharacterProfilesSection(
	profiles: CharacterProfileEntity[],
	threshold: number,
	maxIncluded: number,
	sceneDetailsAfterScene?: number
): string[] {
	if (profiles.length === 0) return [];

	const sortedByImportance = [...profiles].sort((a, b) => {
		if (a.importance !== b.importance) return a.importance - b.importance;
		const aScene = a.sceneNumber ?? -1;
		const bScene = b.sceneNumber ?? -1;
		return bScene - aScene;
	});

	const inline = sortedByImportance.filter((p) => p.importance <= threshold).slice(0, maxIncluded);
	const inlineIds = new Set(inline.map((p) => p.id));
	const other = sortedByImportance.filter((p) => !inlineIds.has(p.id));

	const parts: string[] = [SECTION.CHARACTER_PROFILES];

	if (inline.length > 0) {
		parts.push(SECTION.CHARACTER_PROFILES_INLINE);
		parts.push('');

		for (const p of inline) {
			parts.push(`### ${p.preferredName}`);
			if (p.aliases.length > 0) {
				parts.push(`- ${aliasesLabel()}: [${p.aliases.join(', ')}]`);
			}
			parts.push(`- ${importanceLevelLabel(p.importance)}`);
			const body = formatProfileResponseBody(p);
			if (body) {
				parts.push('');
				parts.push(body);
			}
			const sceneDetails = renderSceneDetails(p.sceneDetails, sceneDetailsAfterScene);
			if (sceneDetails) {
				parts.push('');
				parts.push(`**${sceneDetailsLabel()}**:`);
				parts.push(sceneDetails);
			}
			parts.push('');
		}
	}

	if (other.length > 0) {
		parts.push(SECTION.CHARACTER_PROFILES_OTHER);
		parts.push('');
		for (const p of other) {
			const sceneInfo = p.sceneNumber != null ? ` (${lastSeenLabel(p.sceneNumber)})` : '';
			const oneLine = extractOneLineDescription(p);
			parts.push(`- ${p.preferredName} [${importanceLevelLabel(p.importance)}]${sceneInfo}: ${oneLine}`);
		}
	}

	return [parts.join('\n').trimEnd()];
}

/**
 * Render the structured fields (state, goal, relationships, voice, traits) of a character profile
 * as labeled markdown lines. Null or blank fields are omitted. Returns empty string if all fields are blank.
 * Shared by the pipeline inline section and the `character-details` tool.
 */
export function formatProfileResponseBody(p: CharacterProfileEntity): string {
	const lines: string[] = [];
	const push = (label: string, body: string | null) => {
		const v = body?.trim();
		if (v) lines.push(`**${label}:** ${v}`);
	};
	push(loglineLabel(), p.logline);
	push(stateLabel(), p.state);
	push(goalLabel(), p.goal);
	push(relationshipsLabel(), p.relationships);
	push(voiceLabel(), p.voice);
	if (p.traits.length > 0) {
		push(traitsLabel(), p.traits.join(', '));
	}
	return lines.join('\n');
}

/**
 * Format a single character profile as a self-contained message block (header + metadata + body).
 * Shared by the `character-details` tool and the character-card generator.
 *
 * - `importance` is rendered as a localized "Importance: <level>" line.
 * - `aliases` and `lastUpdated` (scene number) are rendered only when present.
 * - The structured body (`formatProfileResponseBody`) is always appended.
 * - `sceneDetails` is appended only when `includeSceneDetails` is true and non-empty.
 */
export function formatCharacterProfileAsMessage(profile: CharacterProfileEntity, includeSceneDetails = true): string {
	const parts: string[] = [`### ${profile.preferredName}`, `- ${importanceValueLabel(importanceLevelLabel(profile.importance))}`];
	if (profile.aliases.length > 0) {
		parts.push(`- ${aliasesValueLabel(profile.aliases.join(', '))}`);
	}
	if (profile.sceneNumber != null) {
		parts.push(`- ${lastUpdatedLabel(profile.sceneNumber)}`);
	}
	const body = formatProfileResponseBody(profile);
	parts.push('');
	parts.push(body);

	if (includeSceneDetails && profile.sceneDetails.trim()) {
		parts.push('');
		parts.push(`**${sceneDetailsLabel()}**:`);
		parts.push(profile.sceneDetails.trim());
	}

	return parts.join('\n');
}

/**
 * Extract a single-line description from a character profile for compact one-line references.
 * Falls back to logline, then the first non-empty line of `state`, then `voice`, then a localized placeholder.
 */
export function extractOneLineDescription(profile: CharacterProfileEntity): string {
	const source = profile.logline?.trim() || profile.state?.trim() || profile.voice?.trim();
	if (!source) return noDescriptionLabel();
	const firstLine = source.split('\n').find((l) => l.trim().length > 0);
	if (firstLine) return firstLine.trim().replace(/^[-*]\s+/, '');
	return noDescriptionLabel();
}
