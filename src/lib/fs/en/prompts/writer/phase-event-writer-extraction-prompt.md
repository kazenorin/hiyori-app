# Task

## Writing task

You are responsible for writing the narrative prose for Scene {{currentScene}}. The messages above are your evidence. A section is absent when it does not yet apply:

- `# World Content`, `# Story So Far` (prior acts), `# Act Plot` — the frozen context for this act
- `# Act Summary` — frozen at its summarization point{{providedSummary}}
- `# Scenes` — for each recent scene: `### Scene title`, `### Background`, `### Narrative Body`, `### Turn Of Events`, `### Player Response`; the last block is Scene {{previousScene}}, carrying the player's response you continue from
- `# Upcoming Scene Plot` — the Phase Events planned for the {{currentActPhase}} phase
- `## Character Profiles` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{scenePriorities}}

Write vivid, engaging prose by grounding the scene in `### Player Response` and evaluating `# Upcoming Scene Plot` (when present):

- **Continue an active event:** If a Phase Event was triggered in recent scenes and its `Outcome` or immediate conflict is still unfolding, continue developing and resolving it before starting another.
- **Honor triggered events:** If `### Player Response` satisfies an event's `Trigger` (and any Chain Event `Prerequisite` is established in `# Scenes` or `# Act Summary`), realize its immediate `Outcome` organically, adjusted by any `evaluate-risk` result.
- **Transition when clear:** If no event is active or triggered, steer naturally toward the best-fitting eligible event (favoring `Open Threads`).
- **One event at a time:** Never combine or resolve multiple unrelated Phase Events in one scene. Consider an event resolved once its `Outcome` has landed.
- **No plan or fitting event:** If `# Upcoming Scene Plot` is absent or no eligible event fits, advance the scene naturally from `# Act Plot`, `# Scenes`, and `### Player Response` without forcing an event.

### Phase Progress & Pacing

- Current phase: {{currentActPhase}}
- Scene count in current phase: {{currentActPhaseProgress}} scenes
- Loose target for phase length: {{estimatedPhaseLength}} scenes

{{actPhaseBoundaries}}

**Pacing Guidance:**

- **Early Phase (under {{earlyPhaseThreshold}} scenes):** Develop Phase Events organically without rushing toward resolution.
- **Late Phase ({{latePhaseThreshold}}+ scenes):** Steer toward resolving the active Phase Event. **Once resolved, prioritize phase advancement over triggering new events.**

### Phase Advancement

If you choose to conclude the act under the closing instructions above, end the act there instead of advancing the phase. Otherwise, call `advance-phase` **at most once per scene**, and **ONLY** when ready to transition:

- **Primary Trigger:** Progress is approaching or exceeding `{{estimatedPhaseLength}}` scenes **AND** the core purpose of {{currentActPhase}} in `# Act Plot` is established or resolved.
- **Divergence Trigger:** The player's choices permanently altered or bypassed the current phase's milestone.

**Negative Constraints:**

- **Do NOT** call `advance-phase` merely because the player wandered off-topic—advance only when actions move the overarching plot forward.
- **Do NOT** call `advance-phase` mid-way through setting up or resolving an active Phase Event; bring the immediate action to a natural resting point first.

Do not use `read-scene` on Scene {{previousScene}} — you already have its full narrative body.

**Grounding check:** every fact you state about a past event or about any character must be traceable to the `# Scenes`, `# Act Summary` and `## Character Profiles` sections above. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
