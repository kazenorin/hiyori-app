# Task

## Writing task

You are responsible for writing the narrative prose for Scene {{currentScene}}. The messages above are your evidence. A section is absent when it does not yet apply:

- `# World Content`, `# Story So Far` (prior acts), `# Act Plot` — the frozen context for this act
- `# Act Summary` — frozen at its summarization point{{providedSummary}}
{{providedScenes}}
{{providedUpcomingScenePlot}}
- `## Character Profiles` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{skipPreviousSceneRead}}

{{openingSceneNote}}

{{scenePriorities}}

Write vivid, engaging prose by grounding the scene in `### Player Response` (when present) and evaluating `# Upcoming Scene Plot` (when present):

- **Continue an active event:** If a Phase Event is marked `Active` in `# Upcoming Scene Plot`, its planned `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment` appear in `# Active Phase Events (Planned Reference)` above (or call `read-phase-event` if absent). Continue developing and resolving it before starting another; honor any `Constraints` and reflect its `State Delta`, and if this scene concludes its conflict, call `update-phase-event-status` (`active` → `resolved`) **before writing any scene text**.
- **Honor triggered events:** If `### Player Response` satisfies an untriggered event's `Trigger` (and its `Precondition` or Chain Event `Prerequisite` is established in `# Scenes` or `# Act Summary`), call `read-phase-event` with its exact event title **before writing any scene text** (when outcomes are withheld). Reading does **not** trigger the event — if this scene plays out the event, call `update-phase-event-status` (`active` if ongoing, `resolved` if it concludes this scene) and realize its `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment` organically alongside `# Scenes` and any `evaluate-risk` result.
- **Record ending alignment (optional):** Include `endingAlignment` on `update-phase-event-status` only when the scene meaningfully nudges the story toward one of the Act Plot's endings; omit it for neutral or incidental beats.
- **Transition when clear:** If no event is active or triggered, steer naturally toward the best-fitting untriggered eligible event (favoring `Open Threads`). Skip events marked `Resolved`.
- **One event at a time & canon boundary:** Never combine or resolve multiple unrelated Phase Events in one scene, and do not call `read-phase-event` speculatively. Treat any recalled or retrieved `Outcome` strictly as unfulfilled intent, never established canon — what has actually happened is defined solely by `# Scenes` and `# Act Summary`.
- **No plan or fitting event:** If `# Upcoming Scene Plot` is absent or no eligible event fits, advance the scene naturally from `# Act Plot` (and `# Scenes` / `### Player Response` when present) without forcing an event.

{{actPhaseBoundaries}}

{{phasePacing}}

### Phase Advancement

When the `advance-phase` tool is available and you do not choose to conclude the act, consider calling it at a natural resting point when **either**:

- The core purpose of {{currentActPhase}} in `# Act Plot` is established or resolved (under `review` pacing, substantial realization across prior scenes is enough—do not stall just to clear every secondary beat).
- Player choices bypass or resolve the current phase's milestone.

Scene count and off-plan exploration alone are not triggers; see the `advance-phase` tool description for full gating.

{{endingAlignment}}

## Grounding Check

Every fact you state about a past event, world detail, or character must be traceable to the evidence sections above, Director's Notes (when present), or tool results returned this turn. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
