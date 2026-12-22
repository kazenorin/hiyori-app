# Task

## Writing task

You are responsible for writing the narrative prose for Scene {{currentScene}}. The messages above are your evidence. A section is absent when it does not yet apply:

- `# World Content`, `# Story So Far` (prior acts), `# Act Plot` — the frozen context for this act
- `# Act Summary` — frozen at its summarization point{{providedSummary}}
{{providedScenes}}
{{providedUpcomingScenePlot}}
- `## Character Profiles` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{openingSceneNote}}

{{scenePriorities}}

Write vivid, engaging prose by grounding the scene in `### Player Response` (when present) and evaluating `# Upcoming Scene Plot` (when present):

- **Continue an active event:** If a Phase Event is marked `Active` in `# Upcoming Scene Plot`, its planned `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment` appear in `# Active Phase Events (Planned Reference)` above (or call `read-phase-event` if absent). Continue developing and resolving it before starting another; honor any `Constraints` and reflect its `State Delta`, and if this scene concludes its conflict, call `update-phase-event-status` (`active` → `resolved`) **before writing any scene text**.
- **Honor triggered events:** If `### Player Response` satisfies an untriggered event's `Trigger` (and any `Precondition` or Chain Event `Prerequisite` is established in `# Scenes` or `# Act Summary`), call `read-phase-event` with its exact event title **before writing any scene text** (when outcomes are withheld) to inspect its `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment`. Reading does **not** trigger the event — if this scene plays out the event, call `update-phase-event-status` (`untriggered` → `active` if it continues across scenes, or `untriggered` → `resolved` if it triggers and concludes in this scene), then realize its `Outcome` and `State Delta` organically (adapted to `# Scenes` and any `evaluate-risk` result) while obeying any `Constraints` and honoring its `Ending Alignment`.
- **Record ending alignment (optional):** When calling `update-phase-event-status` (on either activation or resolution), optionally include `endingAlignment` (`alignment` + `points` `1–5`) when the scene meaningfully nudges the story toward one of the Act Plot's possible endings (`good`, `bad`, `bittersweet`, `alternative`); omit it for neutral or incidental beats.
- **Transition when clear:** If no event is active or triggered, steer naturally toward the best-fitting untriggered eligible event (favoring `Open Threads`). Skip events marked `Resolved`.
- **One event at a time & canon boundary:** Never combine or resolve multiple unrelated Phase Events in one scene, and do not call `read-phase-event` speculatively. Treat any recalled or retrieved `Outcome` strictly as unfulfilled intent, never established canon — what has actually happened is defined solely by `# Scenes` and `# Act Summary`.
- **No plan or fitting event:** If `# Upcoming Scene Plot` is absent or no eligible event fits, advance the scene naturally from `# Act Plot` (and `# Scenes` / `### Player Response` when present) without forcing an event.

{{phasePacing}}

- **When `review` finds a loop:** Gently steer back toward the plan in-fiction — have an NPC close an exhausted exchange, introduce an external interruption, consequence, or deadline, or bring an eligible Phase Event's `Trigger` (or the phase's core purpose in `# Act Plot`) naturally into the protagonist's path. Keep steering beats in character: let each involved character's established traits, goals, and voice shape *how* they act rather than turning them into plot devices.

{{endingAlignment}}

{{actPhaseBoundaries}}

### Phase Advancement

If you choose to conclude the act under the closing instructions above, end the act there instead of advancing the phase. Otherwise, when the `advance-phase` tool is available, call it **at most once per scene**, and **ONLY** when ready to transition at a natural resting point (either the previous scene already concluded the active beat, or this scene will bring it to a natural resting point before the transition takes effect next turn):

- **Primary Trigger:** The core purpose of {{currentActPhase}} in `# Act Plot` is established or resolved, and the scene has reached a natural resting point. When Phase Pacing is `review` and the phase's core conflict or purpose has already been substantially realized across prior scenes, you do not need every secondary beat in `# Act Plot` to play out before advancing at a natural resting point—avoid stalling solely for checklist completeness.
- **Divergence Trigger:** The player's choices have already bypassed or resolved the current phase's milestone (rather than merely exploring off-plan within the same phase), and the scene has reached a natural resting point.
- **Not a trigger:** Reaching or exceeding the phase's reference allocation. The scene count alone is never a reason to advance.

**Negative Constraints:**

- **Do NOT** call `advance-phase` merely because the player wandered off-topic or is engaged in productive off-plan exploration whose actions have not bypassed or resolved the current phase's milestone—stay in the current phase and advance only when actions actually cross or resolve the phase boundary and move the overarching plot forward.
- **Do NOT** call `advance-phase` mid-way through setting up or resolving an active Phase Event; bring the immediate action to a natural resting point first.

{{skipPreviousSceneRead}}

**Grounding check:** every fact you state about a past event or about any character must be traceable to the `# Scenes`, `# Act Summary` and `## Character Profiles` sections above. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
