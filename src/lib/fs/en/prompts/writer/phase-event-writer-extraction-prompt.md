# Task

## Writing task

You are responsible for writing the narrative prose for Scene {{currentScene}}. The messages above are your evidence. A section is absent when it does not yet apply:

- `# World Content`, `# Story So Far` (prior acts), `# Act Plot` — the frozen context for this act
- `# Act Summary` — frozen at its summarization point{{providedSummary}}
- `# Scenes` — for each recent scene: `### Scene title`, `### Background`, `### Narrative Body`, `### Turn Of Events`, `### Player Response`; the last block is Scene {{previousScene}}, carrying the player's response you continue from
- `# Upcoming Scene Plot` — lists event names, prerequisites, triggers, and open threads for the {{currentActPhase}} phase; event outcomes and ending alignments are retrieved on demand via the `read-phase-event` tool
- `## Character Profiles` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{scenePriorities}}

Write vivid, engaging prose by grounding the scene in `### Player Response` and evaluating `# Upcoming Scene Plot` (when present):

- **Continue an active event:** If a Phase Event was triggered in recent scenes and its immediate conflict is still unfolding, call `read-phase-event` with its exact event name before writing prose to retrieve its planned `Outcome` and `Ending Alignment` (unless already shown inline), and continue developing and resolving it before starting another.
- **Honor triggered events:** If `### Player Response` satisfies an event's `Trigger` (and any Chain Event `Prerequisite` is established in `# Scenes` or `# Act Summary`), call `read-phase-event` with its exact event name **before writing any scene text** (unless already shown inline) to retrieve its `Outcome` and `Ending Alignment`, then realize its immediate `Outcome` organically (adjusted by any `evaluate-risk` result) and honor its `Ending Alignment`.
- **Transition when clear:** If no event is active or triggered, steer naturally toward the best-fitting eligible event (favoring `Open Threads`).
- **One event at a time:** Never combine or resolve multiple unrelated Phase Events in one scene, and do not call `read-phase-event` speculatively for untriggered events. Consider an event resolved once its `Outcome` has landed.
- **No plan or fitting event:** If `# Upcoming Scene Plot` is absent or no eligible event fits, advance the scene naturally from `# Act Plot`, `# Scenes`, and `### Player Response` without forcing an event.

{{phasePacing}}

- **When `review` finds a loop:** Gently steer back toward the plan in-fiction — have an NPC close an exhausted exchange, introduce an external interruption, consequence, or deadline, or bring an eligible Phase Event's `Trigger` (or the phase's core purpose in `# Act Plot`) naturally into the protagonist's path.

{{actPhaseBoundaries}}

### Phase Advancement

If you choose to conclude the act under the closing instructions above, end the act there instead of advancing the phase. Otherwise, when the `advance-phase` tool is available, call it **at most once per scene**, and **ONLY** when ready to transition at a natural resting point (either Scene {{previousScene}} already concluded the active beat, or this scene will bring it to a natural resting point before the transition takes effect next turn):

- **Primary Trigger:** The core purpose of {{currentActPhase}} in `# Act Plot` is established or resolved, and the scene has reached a natural resting point. When Phase Pacing is `review` and the phase's core conflict or purpose has already been substantially realized across prior scenes, you do not need every secondary beat in `# Act Plot` to play out before advancing at a natural resting point—avoid stalling solely for checklist completeness.
- **Divergence Trigger:** The player's choices have already bypassed or resolved the current phase's milestone (rather than merely exploring off-plan within the same phase), and the scene has reached a natural resting point.
- **Not a trigger:** Reaching or exceeding the phase's reference allocation. The scene count alone is never a reason to advance.

**Negative Constraints:**

- **Do NOT** call `advance-phase` merely because the player wandered off-topic or is engaged in productive off-plan exploration whose actions have not bypassed or resolved the current phase's milestone—stay in the current phase and advance only when actions actually cross or resolve the phase boundary and move the overarching plot forward.
- **Do NOT** call `advance-phase` mid-way through setting up or resolving an active Phase Event; bring the immediate action to a natural resting point first.

Do not use `read-scene` on Scene {{previousScene}} — you already have its full narrative body.

**Grounding check:** every fact you state about a past event or about any character must be traceable to the `# Scenes`, `# Act Summary` and `## Character Profiles` sections above. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
