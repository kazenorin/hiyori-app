# Act Plot Generation Instructions

## Your Task

Read the provided world setting document and generate a structured Act Plot that guides the narrative. The Act Plot should be created **specifically for Act {{actNumber}}** of the story.

If a **Player Preferences** section is provided, consult it and ensure each preference is reflected in the matching template section.

## Template Sections

1. **Story Structure** — Define the overall scene count, then write a soft scene-count reference for each of the five act phases. These allocations are pacing heuristics, not quotas or deadlines: a phase may take more or fewer scenes when the story calls for it. Keep all five phases in the existing numbered format with the bracket, e.g. `[Estimated: X scenes]`, and include the required machine-readable phase-budget block described below.
2. **Premise** — Suggest a protagonist archetype that fits the world, define the core conflict, and craft an engaging hook
3. **Possible Endings** — Design four distinct earned endings matching the template's four ending slots. If Player Preferences indicate a self-contained single-act story, design endings that conclusively resolve the whole story; otherwise design act endings that resolve this act while leaving room for the story to continue.
4. **Storytelling Style** — Determine narrative voice, tone, and pacing
5. **Presentation Notes** — Set language complexity, onomatopoeia usage, emoji preferences, etc.

## Machine-Readable Phase Budgets

The Act Plot must include this locale-independent block exactly once, under **Story Structure** and before the five numbered phase lines:

<!-- act-phase-budgets
{"introduction": X, "rising-action": X, "climax": X, "falling-action": X, "resolution": X}
-->

This machine-readable block is not translated. Keep the `act-phase-budgets` marker, the comment delimiters, the JSON keys and their order exactly as shown; do not localize or rename them. Replace each `X` with the same positive integer you write in that phase's numbered prose allocation. Keep the five numbered prose phase lines for human readability. The block must appear exactly once in the Act Plot.

## Output Discipline

- Output **only** the filled Act Plot template
- Include no preamble, explanation, or meta-commentary.
- Begin your response directly with the `# Act Plot` heading.
