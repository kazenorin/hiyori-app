# Task

## Writing task

You are responsible for writing the narrative prose for Scene {{currentScene}}. The messages above are your evidence. A section is absent when it does not yet apply:

- `# {{worldContentHeader}}`, `# {{storySoFarHeader}}` (prior acts), `# {{actPlotHeader}}` — the frozen context for this act
- `# {{actSummaryHeader}}` — frozen at its summarization point{{providedSummary}}
{{providedScenes}}
{{providedUpcomingScenePlot}}
- `## {{characterProfilesHeader}}` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{skipPreviousSceneRead}}

{{openingSceneNote}}

{{scenePriorities}}

## Phase Events

Ground the scene in `### {{playerResponseHeader}}` (when present) and handle `# {{upcomingScenePlotHeader}}` (when present) in priority order, calling event tools **before writing any scene text**:

1. **Active event:** Continue developing any `Active` event before pursuing another (details appear in `# {{phaseEventActiveReferenceHeader}}` above, or call `read-phase-event` if absent) — honor its `Constraints`, reflect its `State Delta`, and call `update-phase-event-status` (`active` → `resolved`) if this scene concludes its conflict.
2. **Triggered event:** If `### {{playerResponseHeader}}` satisfies an untriggered event's `Trigger` (with its `Precondition` or `Prerequisite` established), call `read-phase-event` (when details are withheld), then `update-phase-event-status` (`active` or `resolved`) if this scene plays it out, honoring any `Constraints` and realizing it organically alongside `# {{scenesHeader}}` and any `evaluate-risk` result.
3. **Otherwise:** Steer naturally toward the best-fitting untriggered eligible event (favoring `Open Threads`). If `# {{upcomingScenePlotHeader}}` is absent or no eligible event fits, advance naturally from `# {{actPlotHeader}}` without forcing an event.

Treat any recalled or retrieved `Outcome` as unfulfilled intent, not canon; see `read-phase-event` and `update-phase-event-status` for full tool rules and optional `endingAlignment`.

{{actPhaseBoundaries}}

{{phasePacing}}

{{endingAlignment}}

{{actConclusion}}

{{phaseAdvancement}}

## Grounding Check

Every fact you state about a past event, established lore, or character must be traceable to the evidence sections above, Director's Notes (when present), or tool results returned this turn. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
