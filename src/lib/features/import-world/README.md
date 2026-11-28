# Import World Feature

> **Last updated:** 2026-06-13 | **Version:** 0.5.0

Import existing stories from world-building documents, chat transcripts, and character cards into the app's narrative database. Supports multiple transcript formats, extracts structured narrative variables via the Template Fitter pipeline phase, and produces a preview before transcript messages are saved.

---

## Architecture Overview

```
 +page.svelte
      │
      ▼
 import-state.svelte.ts          Form + UI state (Svelte 5 runes)
      │
      ▼
 validators.ts                   Validate form before processing
      │
      ▼
 import-orchestrator.ts          Two-phase coordinator
      ├──── transcript-parsers.ts      Parse JSON → ParsedMessage[]
      ├──── narrative-filler.ts        Extract NarrativeVariables via LLM
      │      └── pipeline-context.ts   Build PipelineRunContext for import
      │             └── ← #lib/ai/pipeline/runners.ts (runEditorTemplateFitter)
      └──── world-generator.ts        Generate world.md from cards (no world file)
```

---

## Two-Phase Import Flow

The import is split into **prepare** and **confirm** so the user can review and edit transcript messages before they are saved to the database.

### Phase 1 — `prepareImport(formData, onProgress) → ImportPreviewData | null`

1. Create story in DB, resolve story folder on disk, and save `world.md` if provided
2. Load character card files, extract names via `parseContent()`, and build `retryConfig`
3. Create every supplied Act + main ActLine in DB via `createActStructure()` before writing act-line-scoped cards; an import with a world file and no acts gets one synthetic empty act so it can enter the act plot interview
4. Save character cards to the first act's `main-line/characters/` directory (or the story root when there are no acts); read and save act cards to `act-{N}/act-card.md`
5. If no world content was supplied and a non-empty act card or at least one character card is available, generate `world.md` via `generateWorldFromCards()` using the supplied character cards and the last supplied non-empty act card when present; without cards, no world document is produced and the import still succeeds
6. Parse each supplied transcript and run `narrative-filler.ts` on assistant messages missing `sceneTitle` via `enrichActTranscripts()`; build `ImportPreviewMessage[]` with `id` and `removed` flag
7. Return `ImportPreviewData` (includes `createdResources` for rollback on failure)

On any error, `cleanupImport()` deletes all created resources in reverse order.

### Phase 2 — `confirmImport(preview, onProgress) → ImportResult`

1. Filter out `system` messages and messages marked `removed`
2. Assign scene numbers via the shared `assignSceneNumbers()` helper
3. Create DB message records + link to act lines with sequence numbers
4. Seed character profiles for the last act line from the supplied cards; seeding failures are isolated from import rollback
5. Determine `needsInterview`: true when a last act exists and has no visible messages (i.e., no non-removed user or assistant messages)
6. Return `ImportResult` with `needsInterview`, `worldContent`, and `interviewContext`

Post-import selection and interview behavior are described under [After import](#after-import).

### Cancel — `cancelImport(preview)`

Calls `cleanupImport()` to roll back everything created in Phase 1.

---

## Core Modules

### `types.ts`

Canonical type definitions imported by every other module in the feature.

| Type                                                         | Purpose                                                                                                                                                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TranscriptFormat`                                           | `'openai-api' \| 'openwebui' \| 'unknown'`                                                                                                                           |
| `ImportFormData`                                             | Top-level form state: story name, world file, acts, characters, retry config                                                                                         |
| `ImportActInput`                                             | Single act: `id`, `name`, `actFile` (.md/.txt), `transcript` (.json)                                                                                                 |
| `ImportCharacterInput`                                       | Character: `id`, `name`, `cardFile` (.md/.txt)                                                                                                                       |
| `ParsedTranscript`                                           | Result of parsing: `{ format, messages: ParsedMessage[] }`                                                                                                           |
| `ParsedMessage`                                              | Unified message: `role`, `content`, `reasoning?`, `metadata?`, `variables?` (NarrativeVariables)                                                                     |
| `NarrativeExtractionResult`                                  | Template Fitter result per message: `messageIndex`, `variables`, `source`                                                                                            |
| `ImportPreviewMessage`                                       | Preview table row: extends ParsedMessage with `id` and `removed`                                                                                                     |
| `ImportPreviewAct`                                           | Preview act: `actId`, `actLineId`, `actName`, `actNumber`, messages                                                                                                  |
| `ImportPreviewData`                                          | Full preview: story info, acts, cards, `createdResources`                                                                                                            |
| `CreatedResources`                                           | Tracks all created DB IDs for rollback: `storyId?`, `storyFolder?`, `actIds[]`, `actLineIds[]`, `messageIds[]`                                                       |
| `ImportResult`                                               | Final outcome: `success`, `storyId`, act IDs, `needsInterview`, `worldContent`, `interviewContext`                                                                   |
| `ImportProgressUpdate`                                       | Progress event: `phase`, `message`, `errorMessage?`, `consoleOutput?`                                                                                                |
| `ImportPhase`                                                | `'validating' \| 'creating-story' \| 'processing-act' \| 'generating-world' \| 'saving-messages' \| 'finalizing' \| 'complete' \| 'error'` |
| `ValidationResult` / `ValidationError` / `ValidationWarning` | Validation output with field-level errors and warnings                                                                                                               |

### `transcript-parsers.ts`

Parses uploaded JSON files into `ParsedMessage[]`. Auto-detects format and delegates:

| Format         | Detection signal                                             | Notes                                                                         |
| -------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| **OpenAI API** | `messages[]` whose first message has string `role`/`content` | Supports `reasoning`, `reasoning_content`, and `metadata`                     |
| **Open WebUI** | Array with `chat.history.messages` tree                      | DFS with cycle detection, extracts `output[]` arrays into content + reasoning |

**Entry point:** `parseTranscriptFile(file)`

Key internals:

- `detectTranscriptFormat(json)` — inspects structure to identify format
- `parseSimpleOpenAIFormat()` — accepts basic role/content plus optional `reasoning`, `reasoning_content`, and `metadata`
- `parseOpenWebUIFormat()` — tree traversal (`buildSequence()`) to find longest message chain; `convertOpenWebUIMessage()` separates content from reasoning in `output[]`

Legacy messages carrying `game_data` still detect and parse as `openai-api`: `reasoning` and `metadata` are preserved, while `game_data` is ignored. Hiyori-to-Hiyori transfer uses the v7 story archive through the separate `/load-story` route.

### `validators.ts`

`validateImportForm(formData) → ValidationResult`

Validation rules:

- All acts except the last **must** have a transcript (blocking error)
- The last act must have a transcript OR act file OR world file OR character cards (blocking error)
- Empty story name → warning (auto-generated if missing)
- Empty act names → warning
- Missing character card files → warning
- Missing character names → warning (derived from card content)
- File type validation: act/character files must be `.md`/`.txt`, transcripts must be `.json`
- File size limit: 50 MB per file (`MAX_FILE_SIZE`)
- `retryCount` must be in `[0, 20]`; `backoffIntervalSeconds` in `[1, 60]`
- At least one piece of content must be provided (world file, acts, or characters)

### `narrative-filler.ts`

Runs the **Template Fitter** pipeline phase against assistant messages that lack structured `NarrativeVariables` (specifically, messages missing `sceneTitle`). This enriches raw imported text with scene title, background, narrative body, etc. — extracting structure from unstructured transcripts via LLM.

**Entry point:** `runNarrativeFilling(messages, retryConfig, storyId, storyName, log, onProgress, onError)`

The writer output template is loaded with `writerOutputTemplateLoader.loadByStory(storyId, storyName)`, not the default loader.

Flow:

1. Scan for assistant messages where `editorHasTemplateMetadata(message.variables)` is false
2. For each, sequentially:
   - Build `PipelineRunContext` via `buildImportRunContext()` with `writerOutputTemplate`
   - Run `runEditorTemplateFitter(ctx, state, trackPhase)` — the same `TEMPLATE_FITTER` phase used in the main narrative pipeline
   - If fitter produces `narrativeBody`, mark `source: 'template-fitter'`; otherwise wrap raw content in `emptyVariables()` with `source: 'none'`
   - 100 ms delay between messages (rate limiting)

This is the key integration point where import-world **reuses the pipeline infrastructure** rather than implementing its own LLM extraction.

### `pipeline-context.ts`

Builds a `PipelineRunContext` suitable for import-world operations. This is the bridge between the import feature and the narrative generation pipeline — it provides the pipeline with the context it needs without requiring a real story/act/assistant setup.

| Export                                                                            | Purpose                                                                                                                                                                |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMPTY_PIPELINE_CONTEXT`                                                          | A `PipelineContext` with all fields empty/zeroed — the default prompt-prefix context when importing has no prior story state                                           |
| `buildImportRunContext(retryConfig, abortSignal, callbacks, prompts, overrides?)` | Constructs a full `PipelineRunContext` with zeroed scalars/story/assistant/`PipelineContext`, `buildPipelineProviderConfigs()`, and partial prompt + context overrides |

The `prompts` parameter is a `Partial<PipelineRunContext['prompts']>`, so callers only need to provide the specific prompt overrides (e.g., `writerOutputTemplate` for narrative filling). All other prompt fields default to empty strings.

The hand-listed empty prompt literal is intentional and compiler-guarded: `prompts` is typed as `PipelinePrompts`, so adding a required pipeline prompt makes this file fail to compile rather than silently drift. Callers needing real prompts load them with `loadPrompts` and pass selected overrides; `game-data-regenerator.ts` establishes this pattern while keeping the builder synchronous and free of load-time filesystem I/O.

**Used by:**

- `narrative-filler.ts` — to run the Template Fitter on parsed messages
- `game-data-regenerator.ts` — to re-run the GM phase for an existing message outside a full pipeline run

### `scene-numbering.ts`

`assignSceneNumbers()` returns a message-index-to-scene map shared by persistence and preview; it ignores system/removed messages and increments on assistants, producing `0, 1, 1, 2, 2, 3` for three user/assistant pairs.

### `post-import.ts`

`resolvePostImportPlan()` decides whether to select the imported story/act/line, start the act plot interview, or keep the page mounted to show a missing-world warning.

### `card-storage.ts`

Saves character cards with collision handling at `act-1/main-line/characters/{kebab-name}.md` on the first act's main line (falling back to the story root for actless imports), and saves act cards at `act-{N}/act-card.md`.

### `profile-seeder.ts`

Seeds the last act line's character profiles from supplied cards with one LLM call per card through the existing `introduce-character` tools, isolating per-card streaming failures.

### `import-orchestrator.ts`

Main coordinator. See [Two-Phase Import Flow](#two-phase-import-flow) above for the overall flow. Key internal helpers:

| Function                     | Purpose                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createActStructure()`       | Create every Act + main ActLine in DB and return preview act shells with localized fallback names                                                                  |
| `enrichActTranscripts()`     | Parse transcripts, run narrative filling, and populate the preview act messages                                                                                    |
| `createActAndLine()`         | Create Act and main ActLine in DB with `actWithNumberLabel()` / `mainLineNameLabel()` fallback names; track created IDs                                            |
| `enrichTranscriptAct()`      | Parse transcript file, detect missing `sceneTitle`, call `runNarrativeFilling()`, merge results back                                                               |
| `regenerateWorldFromCards()` | Generate `world.md` from the supplied character cards and the last supplied non-empty act card when present, if world content is absent and cards are available; otherwise return `null` |
| `readAndSaveActCards()`      | Read act card files and save to `act-{N}/act-card.md` via `card-storage.ts`                                                                                        |
| `loadCharacterCards()`       | Read character card files, extract names via `parseContent()`                                                                                                      |
| `createMessagesFromParsed()` | Create DB message records + link to act line with sequence numbers                                                                                                 |
| `extractCharacterName()`     | Uses `parseContent()` to extract name from "Core Identity" section of character card                                                                               |
| `cleanupImport()`            | Rollback: delete messages → line entries → act lines → acts → story folder → story (reverse creation order)                                                        |

### After import

For a successful import with acts, the page always selects the imported story, last act, and last act line before any interview navigation. A world-file import with no acts is normalized to one empty act during preparation, so it follows the same selection and interview path as a manually added empty act. Other actless imports have no act or act line to select and skip this selection.

The act plot interview starts only when the last act has no visible messages and a world document exists. If an interview is needed but no world document exists, a warning is added to the progress log and the page stays mounted so the warning remains readable; the progress log is route-local and navigation would unmount it. Transcript-only imports have no cards, so no world document is generated. In all other cases the page navigates to the main chat after selection.

During `confirmImport()`, after messages are saved, character profiles are seeded for the last act line from the supplied cards. Seeding is failure-isolated at two layers: per-card streaming failures are caught inside `profile-seeder.ts`, and the entire post-save seeding block—including its act-line, scene-number, story, and act DB lookups—is caught by the orchestrator. An enrichment failure in this block therefore cannot trigger `cleanupImport()` on an already-committed import.

---

## Connection to the Narrative Pipeline

The import-world feature reuses the pipeline's `runEditorTemplateFitter` from `runners.ts` to extract structured narrative variables from raw text. This avoids duplicating LLM extraction logic.

```
import-world                      pipeline
────────────                      ────────
narrative-filler.ts
  └── buildImportRunContext()
        ├── EMPTY_PIPELINE_CONTEXT      ←   types.ts (PipelineContext)
        ├── buildPipelineProviderConfigs()  ←   chat/pipeline-config.ts
        └── PipelineRunContext           ←   runners.ts
              │
  └── runEditorTemplateFitter()         ←   runners.ts
        └── executeStreamingPhase()      ←   phase-executor.ts
              └── streamWithRetry()      ←   chat-stream.ts
```

The `buildImportRunContext()` function creates an "empty" run context with:

- `context` (`PipelineContext`) and the narrative scalars (`completedScenes`, `directorNotes`, `previousScenePlot`, `previousTurnOfEvents`): all zeroed/empty
- `story` / `assistant`: Empty IDs (no real story or message sequence)
- `prompts`: All empty strings except for the specific overrides passed by the caller
- `effectiveTargetWordCount`: `'400'` (default)
- `currentScene`: `'1'` (default)

This allows single pipeline phases to be executed in isolation without a full story session.

---

## UI Layer

### `+page.svelte` (`src/routes/import-world/`)

Import World page. Three-step flow:

1. **Form phase** — user fills in story name, world file, acts (with transcript + act card), characters, retry settings
2. **Preview phase** — after `prepareImport()`, shows `ImportPreviewTable` with expandable acts, scene numbers, message excerpts; user can remove/restore individual messages
3. **Saving phase** — after `confirmImport()`, shows completion or error

Key handlers:

- `handleImport()` → validate form → `prepareImport()` → show preview or error
- `handleConfirmImport()` → `confirmImport()` → resolve the post-import plan → select the story/last act/last line when present → conditionally enter act plot interview mode, show a missing-world warning, surface post-import setup failures, or navigate to the main chat
- `handleCancelImport()` → `cancelImport()` → clear preview
- `handleImportAnother()` → reset all form, preview, progress and completion state → return to the form

### `import-state.svelte.ts` (`src/routes/import-world/`)

Svelte 5 runes-based state management. Form state (`storyName`, `worldFile`, `acts[]`, `characters[]`, `retryCount`, `backoffIntervalSeconds`) and UI state (`isImporting`, `importComplete`, `progressUpdates[]`, `importPhase`, `previewData`). Exposed via `getImportWorldStore()`.

`addProgressUpdate()` includes deduplication: consecutive updates with the same phase + message increment a `repeatedMessageCounter` instead of appending new entries. Console output is capped at 50 lines.

### `ImportPreviewTable.svelte` (`src/routes/import-world/`)

Renders expandable/collapsible acts using Skeleton Accordion. Imports `assignSceneNumbers()` from `scene-numbering.ts`, keyed by message index, and shows scene numbers, scene titles, truncated excerpts, role badges, and remove/restore toggles per message.

---

## Data Flow Example

**Scenario: Import with an OpenAI API transcript and character cards (no world file)**

```
User fills form:
  Story: "My Adventure"
  World file: (none)
  Act 1: transcript.json (OpenAI API format), act-1.md
  Character: alice.md

1. validateImportForm()
   → isValid: true, warnings: [act name empty, character name empty]

2. prepareImport()
   → Create story "My Adventure" (uuid: abc123)
   → Resolve story folder → "My-Adventure-abc123"
   → Load alice.md → extractCharacterName() → "Alice"
   → Create Act + main ActLine
   → Save act-1/main-line/characters/alice.md
   → Save act-1/act-card.md
   → No world file → generate from act card + alice.md via generateWorldFromCards()
   → Parse transcript.json → 30 messages (openai-api format)
   → 15 assistant messages lack sceneTitle
   → runNarrativeFilling() → runEditorTemplateFitter() × 15
   → Merge extracted variables back into messages
   → Return ImportPreviewData

3. User reviews preview table, removes 2 messages

4. confirmImport()
   → Save 28 messages to DB with scene numbers
   → Seed Alice's character profile on the last act line
   → needsInterview: false (last act has messages)
   → Return ImportResult { success: true }
   → UI selects the story, last act and last act line, then navigates to the main chat
```

---

## Progress Phases

| Phase              | When                                                |
| ------------------ | --------------------------------------------------- |
| `validating`       | Before import starts                                |
| `creating-story`   | Creating story, folder, world file, character cards |
| `processing-act`   | Parsing transcript, running narrative filler        |
| `generating-world` | Generating world.md from cards                      |
| `saving-messages`  | Persisting messages to DB                           |
| `finalizing`       | Post-import cleanup                                 |
| `complete`         | Import finished successfully                        |
| `error`            | Import failed (with `errorMessage`)                 |

---

## Error Handling

| Error                                            | Handling                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Validation errors                                | Shown in UI before processing starts                                                                                     |
| Invalid JSON                                     | Throw `"File is not valid JSON"`                                                                                         |
| Unknown transcript format                        | Throw `"Unable to detect transcript format"`                                                                             |
| Malformed `metadata`                             | Passed through unvalidated                                                                                               |
| File too large                                   | Reject with size limit message (50 MB)                                                                                   |
| LLM retry exhaustion                             | Warning logged; per-message failure recorded                                                                             |
| DB failure during import                         | `cleanupImport()` rolls back created resources unless the failure is inside the isolated post-save profile-seeding block |
| Any Phase 1 failure                              | `cleanupImport()` + error progress event + return `null`                                                                 |
| Phase 2 failure outside isolated profile seeding | `cleanupImport()` + `ImportResult { success: false }`                                                                    |

`cleanupImport()` iterates in reverse creation order: messages → line entries → act lines → acts → story folder → story. Individual deletion failures are logged as warnings rather than aborting the remaining cleanup.

---

## File Layout on Disk

After an import with acts, a story folder contains:

```
stories/{StoryName-uuid}/
  world.md                        ← World document (if provided or generated)
  act-1/
    act-card.md                   ← Act card (if provided)
    main-line/
      characters/
        alice.md                  ← Character cards (kebab-cased names)
        bob-2.md                  ← Collision handling with numeric suffix
  act-2/
    act-card.md
```

Imports without acts store character cards in the story-root `characters/` directory instead.

---

## Testing

Test files in `src/lib/__tests__/import-world/`:

- `transcript-parsers.test.ts` — Covers both supported formats, unknown-format detection, edge cases, and malformed input
- `validators.test.ts` — Validation rules and boundary conditions

Run tests: `npm test`
