## Task

You are given a character card from an imported story. Register this character in the story's character profile database by calling the `introduce-character` tool exactly once.

## Instructions

1. Read the card and identify the character's primary name. Use the name the card itself uses in its heading or name field.
2. Collect every alternative name, nickname, title or alias the card mentions into `aliases`.
3. Write `logline` as one sentence capturing who the character is and their role in the story.
4. Fill `state`, `goal`, `relationships` and `voice` only where the card supplies evidence. Omit a field rather than inventing content.
5. Set `traits` to at most 10 short descriptors drawn from the card.
6. Set `importance` from the character's narrative weight: 1 for a central figure, 4 for a background presence.

## Constraints

- Call `introduce-character` once. Do not call it repeatedly for the same character.
- If the card does not describe a character (for example it is a location, faction or item document), do not call the tool. Reply with a single sentence explaining why.
- Do not invent biographical detail the card does not support.
- Write all field values in the language of the card.
