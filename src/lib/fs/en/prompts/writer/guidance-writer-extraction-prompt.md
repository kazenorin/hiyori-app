# Task

## Writing task

You are now responsible for writing the story prose for Scene {{currentScene}}, the upcoming scene. The messages above are your evidence. A section is absent when it does not yet apply:

- `# {{worldContentHeader}}`, `# {{storySoFarHeader}}` (prior acts), `# {{actPlotHeader}}` — the frozen context for this act
- `# {{actSummaryHeader}}` — frozen at its summarization point{{providedSummary}}
{{providedScenes}}
{{providedUpcomingScenePlot}}
- `## {{characterProfilesHeader}}` — the latest snapshot of every named character{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{openingSceneNote}}

{{scenePriorities}}

Your job is to craft vivid, engaging, and immersive narrative based on the provided information.
When `# {{upcomingScenePlotHeader}}` is present, prioritize its planned events and pacing decision (if it allows an expanded word count, you may write up to double the usual length). When absent, advance the scene naturally from `# {{actPlotHeader}}` and the other provided sections.

{{skipPreviousSceneRead}}

## Grounding Check

Every fact you state about a past event, established lore, or character must be traceable to the evidence sections above, Director's Notes (when present), or tool results returned this turn. What you cannot trace stays unwritten.

## Output Format

You MUST use the exact template below. Your response must begin exactly with `## Scene Title` (Do not output any conversational filler, acknowledgment, or text before the Scene Title).

```markdown
{{writerOutputTemplate}}
```
