# Task

### {{quotedPassageHeader}}

{{quotedPassage}}

Relive starting from the **nearest protagonist decision point** anchored to the quoted passage above—do not restart from the opening of the scene, and do not skip past a protagonist decision inside or immediately adjacent to the quoted passage.

- **Preserve Earlier Text:** Leave all text in `### {{narrativeBodyHeader}}` before Turn 1's actual entry beat untouched without replaying it interactively; it will be preserved verbatim during compilation.
- **If the quoted passage contains or begins with a protagonist decision, action, reaction, or spoken line:** Target that **first** protagonist move in the quoted passage—do not replay it or skip ahead to a later decision. Stop **immediately before** that protagonist move without pre-narrating it:
  - If the quoted passage already has brief setup before the protagonist's move, reproduce that setup verbatim as `narrativeSegment`.
  - If the quoted passage starts directly with the protagonist's move (leaving no setup inside the quote), anchor Turn 1 by reproducing the **brief immediately preceding beat** from `### {{narrativeBodyHeader}}` verbatim (1–2 sentences or the short lead-in paragraph—no synthetic filler) and stop right before the move.
  - Only if the quoted passage sits at the very opening of `### {{narrativeBodyHeader}}` with zero preceding prose, frame the immediate situation in 1–2 concise sentences grounded strictly in `### {{narrativeBodyHeader}}` and `### {{backgroundHeader}}` (matching POV, tense, and voice) and stop right before the move.
- **If the quoted passage contains no protagonist decision itself** (e.g., NPC dialogue, an event, or setup leading into a reaction): Start Turn 1 directly at the quoted passage, reproduce it verbatim (plus at most brief untouched lead-in directly up to the pause, within 1–3 short paragraphs), and stop immediately before the **nearest upcoming protagonist decision point**.
- **After Turn 1:** Continue chronologically beat by beat from the player's response through the rest of the scene (or to a divergent ending), following all Role Specific Instructions above.

Begin Turn 1 now anchored to the quoted passage above. Stop immediately before its nearest protagonist decision point without pre-narrating the protagonist's move (1–3 short paragraphs), and respond exclusively by calling `present_turn` with `narrativeSegment` and 4 distinct, unmarked choices (1 matching the protagonist's original decision in `### {{narrativeBodyHeader}}` plus 3 contextual alternatives, unmarked).
