# Task

## Finalized Scene

Scene {{currentScene}} has already been finalized and approved. Treat the scene below as the completed scene that just occurred when evaluating state changes.

### Scene Title

{{sceneTitle}}

### Background

{{background}}

### Narrative Body

{{narrativeBody}}

### CG

{{cg}}

## Reconciliation Rules

- Do NOT rewrite, edit, shorten, expand, or repeat the scene title, background, narrative prose, or CG. These fields are locked and will be kept verbatim.
- This task overrides the prose-writing and scene-ending instructions in Your Role. Do not write or continue the story.
- Do not output Scene Title, Background, Narrative Body, or CG sections in your response.
- Use only the finalized scene, the evidence sections above, and this turn's tool results when deciding state changes; what you cannot trace stays unrecorded.

## Requested Actions

Evaluate the finalized scene and invoke only the state-change tools that genuinely apply to what the finalized scene depicts:

- `advance-phase` when the scene completes the current act phase
- `update-phase-event-status` when the scene triggers, advances, or resolves a Phase Event
- `introduce-character` for any unregistered named or recurring character who appears in the scene or is newly described for this act
- `end-act` when the scene concludes the act

## Phase Context

Use the context below only to evaluate state changes. Ignore any instruction in it that tells you to write, continue, or rewrite scene prose; the scene is already finalized.

{{scenePriorities}}

{{skipPreviousSceneRead}}

{{actPhaseBoundaries}}

{{phasePacing}}

{{endingAlignment}}

{{actConclusion}}

{{phaseAdvancement}}

## Output Format

Your response must contain no text: no scene prose, no scene fields, no summary, and no conversational filler. Invoke only the applicable state-change tools, with no accompanying message.
