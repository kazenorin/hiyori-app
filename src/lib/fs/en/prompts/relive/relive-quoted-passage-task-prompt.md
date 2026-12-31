# Task

### {{quotedPassageHeader}}

{{quotedPassage}}

Relive starting from the **nearest protagonist decision point** anchored to the quoted passage above—never restart from the opening of `### {{narrativeBodyHeader}}`, and never replay or skip past a protagonist decision inside the quoted passage.

- **Preserve Earlier Text:** Leave all `### {{narrativeBodyHeader}}` text before Turn 1's actual entry beat untouched without replaying it interactively; it will be preserved verbatim during compilation.
- **Quote contains a protagonist decision, action, reaction, or spoken line:** Target the **first** protagonist move in the quote and stop **immediately before** it without pre-narrating it:
  - **Setup exists inside the quote:** Reproduce that setup verbatim as `narrativeSegment`.
  - **Quote starts directly on the protagonist's move:** Reproduce only the **brief immediately preceding beat** from `### {{narrativeBodyHeader}}` verbatim (1–2 sentences or the short lead-in paragraph—no synthetic filler) and stop right before the move.
  - **Quote is at the very opening of `### {{narrativeBodyHeader}}` with no preceding prose:** Establish the immediate setting in 1–2 concise sentences (using `### {{backgroundHeader}}` or prior canon strictly as setting reference—never inventing events) and stop right before the move.
- **Quote contains no protagonist decision** (e.g., NPC dialogue, an event, or setup): Start Turn 1 directly at the quoted passage, reproduce it verbatim (plus at most brief untouched lead-in up to the pause, within 1–3 short paragraphs), and stop immediately before the **nearest upcoming protagonist decision point**—or at the end of the quoted passage if no later decision remains in the scene.

After Turn 1, continue chronologically beat by beat through the rest of `### {{narrativeBodyHeader}}` (or to a divergent ending), following all Role Specific Instructions above.

Begin Turn 1 now anchored to the quoted passage above. Keep Turn 1 to 1–3 short paragraphs, stop immediately before the target protagonist decision point without pre-narrating it, and respond exclusively by calling `present_turn` with `narrativeSegment` and 4 distinct, unmarked choices.
