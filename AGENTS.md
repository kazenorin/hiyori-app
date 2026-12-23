# AGENTS.md

This file provides guidance for working with code in this project `hiyori-app`.

## Rules

Default to caution over speed on non-trivial or irreversible work. Use judgment on trivial tasks.

### 1. Gate Irreversible Ambiguity

State assumptions briefly. Stop and ask before making architectural, destructive, or requirement-level guesses. For minor, reversible ambiguities, pick the idiomatic option, state it, and proceed.

### 2. Simplicity & Surgical Diffs

Minimum code that solves the problem cleanly. Nothing speculative. No features beyond what was asked. No abstractions for single-use code. Test: would a senior engineer call this overcomplicated or hacky? If yes, rework it.
Touch only what's relevant to the task and only clean up code you changed. Don't "improve" unrelated code, comments, or formatting. Refactor directly involved code when needed to avoid a hack—never just because you walked past it.

### 3. Trace Before Writing

Inspect types, exports, immediate callers, and shared utilities before editing. Use targeted searches and symbol lookups rather than dumping whole files into context.

### 4. Conform, Don't Blend

Follow existing codebase conventions over personal taste. If two patterns conflict, follow the newer or better-tested one, explain why, and flag the older one instead of averaging them.

### 5. Deterministic Tools Over Manual Edits

Use formatters, linters, scripts, or codemods for mechanical bulk transforms rather than hand-editing repetitive changes. (In application code, never use an LLM where deterministic logic suffices.)

### 6. Executable Verification & Circuit Breakers

Define concrete, runnable success criteria (tests, typecheck, build, or repro script) and iterate until verified. If the same failure persists after 3 attempts, stop patching symptoms, re-read the architecture, and report hypotheses.

### 7. Real Tests, No Gaming

Tests must verify business intent and fail if that logic breaks. Never weaken assertions, skip failing tests, or mock out the core behavior under test just to turn a suite green.

### 8. Context Hygiene

Keep the working context clean: filter noisy logs, read targeted line ranges, and delegate broad exploration to subagents when available. Only write checkpoints at handoffs or phase boundaries (to a plan file or commit, not chat prose).

### 9. Evidence Before Claims — Fail Loud

Never claim "done" or "tests pass" without running verification after your final edit and observing the output. Surface skipped checks, partial work, and uncertainty explicitly. Ask before destructive git/DB actions, security/secret changes, or adding dependencies.

## Architecture

Tauri v2 + SvelteKit 3 / Svelte 5 / Tailwind CSS 4 App. Supports Desktop, Web, and Android.

## Styling Guidelines

**Always use Skeleton.dev and Tailwind CSS utilities — never hardcode color values.**

- **Skeleton.dev components**: Use built-in Skeleton v5 components and `preset` classes for consistent styling
- **Color tokens**: Reference theme variables via Tailwind (e.g., `bg-surface-50`, `text-primary-500`, `border-surface-200-700`)
- **Dark mode**: Skeleton handles automatic dark mode via `data-theme`; don't write custom dark mode selectors
- **Custom CSS**: Only use `+layout.css` for global resets or Skeleton theme customizations; component styles should use Tailwind classes

## Comment Guidelines

- Do not add comments to describe code or behavior that can easily be understood or traced, instead focus on documenting hidden details or complex logic
- Avoid using line numbers to reference other parts of the code, as it may change without alert

## Localization Architecture

Three separate systems: **i18n** (`t()`) for UI, **locale-strings** (`ls()`) for LLM-facing strings, and **localized prompts/templates** for LLM I/O. Each uses a different locale source (settings vs story) and resolution strategy. See [`src/lib/localization/README.md`](src/lib/localization/README.md) for full details.

## Database Architecture

**Singleton SQLite** (`src/lib/db/database.ts`, `initDatabase()` / `getDatabase()`): `TauriDatabase` on Tauri, OPFS-persisted `SqlJsDatabase` on Web.

- **Messages**: `Message` (`src/lib/db/messages.ts`) is the canonical DB type (`MessageRow` + `mapRowToMessage()`). `importantPhrases` is a newline-separated string in DB and `string[]` in `UIMessage` (`src/lib/ai/chat/types.ts`), converted via `parseImportantPhrases()` / `serializeImportantPhrases()`. Use `updateMessageFields(id, fields)` for partial updates.
- **Act lines**: Model branching narratives (main line plus branches per act). Tables: `act_line_meta`, `act_lines` (junction), `act_line_premises`, `act_line_events`, `acts` (`continues_from_act_line_id` for cross-act branching). `removeMessagesFromActLine()` (`src/lib/db/act-lines.ts`) only deletes `messages` rows when no other act line references them (prevents data loss on forked lines).

## Settings Architecture

**`src/lib/stores/settings.svelte.ts`** — Svelte 5 `$state` rune persisted to `localStorage`.

`roleAssignments` maps provider roles (e.g. `main`) to provider config IDs (custom `providers` or `catalogProviders` enabled models); each pipeline role field (`*ProviderRole`) defaults to `'main'`. `get<X>ProviderConfig()` resolves a role (applying `roleCallSettings` overrides if set) and returns `undefined` when no usable config exists. `isPhraseHighlightingEnabled()` requires both `settings.importantPhraseHighlighting` and `getMinorTaskAgentProviderConfig()`.

## Story Folders

Each story gets a dedicated AppData folder for per-story prompts (e.g. `general-instructions.md`, `PromptLoader` instances in `src/lib/fs/prompts.ts`). Folder names are derived from the sanitized story name with a short UUID suffix on collision. `resolveStoryFolder()` (`src/lib/fs/story-folders.ts`) checks the `story_folders` DB table first (verifying the folder exists), then falls back to scanning AppData folders.

## Narrative Generation Pipeline

**`src/lib/ai/pipeline/index.ts`** — `runPipeline()`; **`src/lib/ai/pipeline/types.ts`** — types.

```
Sequential chain:
  Writer → Reviewer → Editor → [Template Fitter for Editor]
                                → Important Phrases Extraction (fire-and-forget)
                                → Game Master ‖ Plot Planner (concurrent)
                                  → [Template Fitter for GM]

Background chain (start point per `parallelRun` setting: with Writer, after Writer, or after GM Template Fitter; Auto resolves from writer/summarizer providers):
  Summarizer → Character Profile Compressor → Memory Extraction
```

1. **Writer** — Streams narrative with `getNarrativeDescriptors()` (scene + game data)
2. **Reviewer** — If `reviewerAcceptsAsIs()`, skips Editor
3. **Editor** — Streams refined prose with `getEditorDescriptors()` (scene fields only)
4. **Template Fitter** — Restructures output to match template format if metadata is missing
5. **Important Phrases Extraction** — Fire-and-forget, gated by `isPhraseHighlightingEnabled()`
6. **Game Master + Plot Planner** — Run concurrently via `Promise.all`

Phase descriptors in `src/lib/ai/descriptors.ts` tell `src/lib/utils/chat-stream-parser/` which fields each phase extracts into `NarrativeVariables`.

## Streaming Pipeline

```
executeStream (streaming.ts)
  → StreamCallbacks { onTextDelta, onReasoningDelta?, onComplete, onError }
    → createStreamAccumulator (chat-callbacks.ts)
      → createParserChain (parser-chain.ts)
        → createNarrativeStreamParser (wraps createThinkingTagParser + chat-stream-parser)
      → message-updater helpers (applyParserOutput, applyReasoningDelta)
```

`createThinkingTagParser` extracts `think`-tag blocks into reasoning during streaming.
