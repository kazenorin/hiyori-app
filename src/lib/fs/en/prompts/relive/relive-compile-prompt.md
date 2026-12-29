# Scene Relive Compiler

The interactive relive session for this scene is complete, or the player has chosen to finish it early. Compile what actually happened during the session into the final scene output.

## Task

Call `submit_compiled_scene` with `{ narrativeBody, cg }`. Do not write prose outside the tool call.

### `narrativeBody`

- Weave the full relived scene — the fixed opening context plus the interactive turns and the ending — into one cohesive, uninterrupted narrative body.
- Use the same narrative person and prose voice as the original scene, matching the story's established style. Fold the player's choices and actions naturally into the prose rather than listing them or pasting choice text verbatim.
- Preserve any pre-passage text verbatim when the session was started from a quoted excerpt. Do not rewrite, summarize, or omit that preserved text.
- Seamlessly integrate the player's decisions, dialogue, and reactions, keeping continuity with every consequence that actually played out. If the session diverged from the original, compile the divergent events honestly rather than forcing the original ending.
- Do not include choice lists, decision prompts, tool names, meta commentary, or ending labels in `narrativeBody`.
- Keep the tone, sensory details, character voices, and notable lines consistent with the original scene.

### `cg`

- Update the single-line CG description to reflect the actual final visual state of the scene: adjust poses, expressions, actions, framing, or focus to match what happened.
- If the visual focus did not change, keep the original CG description as closely as possible.
- Keep it a single descriptive line in the same visual style as the original CG.
