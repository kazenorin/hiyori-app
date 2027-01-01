<div align="center">
  <!--suppress HtmlDeprecatedAttribute, CheckImageSize -->
  <img src="docs/hiyori-logo.png" alt="Hiyori Logo" width="180">

  <h1>Hiyori (日和)</h1>

  <p>
    <strong>A completely local interactive storytelling and roleplaying app.</strong><br>
    Play guided or reactive narratives with tight state tracking, customizable prompts, and shareable worlds and plots.<br>
    Zero server storage — bring your own AI provider.
  </p>

  <p>
    <a href="https://github.com/kazenorin/hiyori-app/releases/latest"><img src="https://img.shields.io/github/v/release/kazenorin/hiyori-app?label=release" alt="Latest Release"></a>
    <a href="https://kazenorin.github.io/hiyori-app/"><img src="https://img.shields.io/badge/web%20app-try%20online-2563eb" alt="Try Online"></a>
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-4b5563" alt="Platforms">
    <a href="LICENSE"><img src="https://img.shields.io/github/license/kazenorin/hiyori-app" alt="License"></a>
  </p>

  <p>
    <a href="https://kazenorin.github.io/hiyori-app/"><strong>Try Online (No Server)</strong></a> ·
    <a href="https://github.com/kazenorin/hiyori-app/releases/latest"><strong>Download (Windows / Android)</strong></a> ·
    <a href="https://github.com/kazenorin/hiyori-app/wiki"><strong>Wiki &amp; Screenshots</strong></a>
  </p>

  <p>
    <strong>English</strong> | <a href="README.zh-Hant.md">繁體中文</a>
  </p>
</div>

<div align="center">
  <img src="docs/main-chat-wide.png" alt="Hiyori desktop workspace showing the story and act-fork sidebar, Phase Strip, reading view with dialogue and character highlighting, Active Plot Threads, and structured Decisions">
  <br>
  <sub><em>Desktop workspace — stories &amp; act forks, reading view with dialogue &amp; character highlighting, Active Plot Threads, and structured Decisions</em></sub>
</div>

---

## Table of Contents

1. [At a Glance](#at-a-glance)
2. [Why Hiyori?](#why-hiyori)
3. [Quick Start](#quick-start)
4. [Gameplay & Worldbuilding Features](#gameplay--worldbuilding-features)
5. [Trade-offs & Limitations](#trade-offs--limitations)
6. [Documentation](#documentation)
7. [For Developers](#for-developers)

---

## At a Glance

- **Completely local, zero server:** Runs as a static web app (browser OPFS + SQLite WASM) or as a standalone Windows / Android app (Tauri + SQLite). No cloud backend and no local server daemon to run — just connect your own AI provider (OpenAI, OpenRouter, Ollama, OpenAI-compatible endpoints, or the built-in `models.dev` catalog), tested down to **cloud flash models** and **30B-class local models** (50k+ context).
- **Tight long-story state tracking:** Stories unfold in **Acts** — readable chapters that also act as context boundaries — backed by automatic summarization, compressed character profiles, opt-in inventory tracking, and scene/state recall tools so long stories stay grounded without flooding the context window.
- **Guided or reactive play:** Choose **Guidance mode** for turn-by-turn scene direction, **Phase-Event mode** for reactive storytelling that tracks story milestones dynamically across narrative phases, or turn off the Plot Planner altogether for looser steering.
- **Portable & shareable worlds and plots:** Worlds, act plots, and cards are plain Markdown bundled into `.zip` story archives (with selective act-line loading), paired with **S3 / WebDAV Cloud Sync** (with fork-safe conflict handling) to carry saves across Windows, Android, and Web.
- **Customizable prompts & roles:** Edit bundled global or per-story prompts and reading templates directly inside the app, and mix-and-match models across roles with reusable **Role Profiles**.

---

## Why Hiyori?

You don't strictly need a dedicated app to play AI interactive fiction — any chat interface can roleplay with a good system prompt. Hiyori exists for the places where plain chat and server-based frontends fall short:

| Compared to…                                  | What Hiyori does differently                                                                                                                                                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloud Chats** (ChatGPT, Claude, Gemini)     | **Zero cloud storage**; **act-based state tracking** (summaries, character profiles, inventory, distant scene lookup) so long stories don't lose the thread; **optional plot planning** so stories don't drift aimlessly; and a UI built specifically for reading, choices, and branching.      |
| **Local Frontends** (SillyTavern, Open WebUI) | **No local server** to install or maintain — open the web app or install on Windows/Android and add an API key or Ollama endpoint. Built as an opinionated **AI storytelling harness** (planning, tool-based grounding, optional review/edit feedback loop) rather than a general chat wrapper. |

---

## Quick Start

Get Hiyori running in three steps:

1. **Launch or install:**
   - **Web (no install):** Open **[GitHub Pages](https://kazenorin.github.io/hiyori-app/)**. All data stays in your browser — nothing is stored on a server.
   - **Windows:** Download and run `Hiyori_<version>_x64-setup.exe` from the [Releases](https://github.com/kazenorin/hiyori-app/releases/latest) page.
   - **Android:** Download `Hiyori_<version>_aarch64.apk` (or `universal.apk`) from the [Releases](https://github.com/kazenorin/hiyori-app/releases/latest) page.
2. **Connect an AI provider:** Open **Settings → AI Providers** to select a provider and models from the built-in `models.dev` catalog (OpenRouter, OpenAI, Google, Anthropic, DeepSeek, etc.), or use **Settings → Custom Models** for Ollama, LM Studio, or other OpenAI-compatible endpoints.
3. **Play:** Click **New Story → World Builder** to create a universe through a guided interview, or import an existing world / JSON chat transcript.

<div align="center">
  <img src="docs/world-builder.png" alt="Guided World and Act Plot Interview shaping protagonist details, setting flavor, and tracked requirements" width="720">
  <br>
  <sub><em>Guided World &amp; Act Plot Interview — collaboratively shaping protagonist details, setting flavor, and tracked requirements</em></sub>
</div>

> **Works with Smaller Models:** Tested with cloud flash models (e.g. DeepSeek V4.1 Flash, GLM 5.3 Flash) and local models (e.g. Gemma 4 31B, Qwen4-35B-A3B, Muse Glimmer 1.5 30B). _(note: 50k+ context required, 100k recommended)_
>
> **Windows Note:** Use the NSIS installer rather than running a locally compiled executable directly, so local caches are updated cleanly between versions.
>
> **Web App Note:** `localhost` / `127.0.0.1` works over HTTP; other hosts, including other LAN hosts, require HTTPS and can only call HTTPS or localhost providers. If a provider blocks browser CORS requests, enable **Bypass CORS via Wisp proxy** in the provider settings — see [Getting Started](https://github.com/kazenorin/hiyori-app/wiki/Getting-Started) in the wiki. Note that the desktop and Android apps have no CORS limitations and do not require a proxy for any provider.

---

## Gameplay & Worldbuilding Features

- **First-Class Branching & Forking:** Fork a story at any point into visible, independently managed act lines — including cross-act continuations. Each fork maintains its own state and can launch a fork interview to take the Act Plot in a completely different direction.
- **Scene Relive:** Step inside the latest scene for interactive, beat-by-beat RPG-style replay. Pick choices or type custom actions, deviate from what originally happened, and compile the result back into canon.
- **Ask About This:** Highlight any passage to ask lore or continuity questions in a read-only side thread without advancing the story.
- **Director Notes & Risk Evaluation:** Steer upcoming scenes structurally with opt-in, scene-scoped **Director Notes**, and let the narrator run a figurative dice-roll **Risk Evaluation** check so risky actions can genuinely fail instead of succeeding by default.
- **World Builder, Import & Cards:** Create worlds through a genre-templated interview, import Open WebUI JSON transcripts alongside Markdown world, act, or character cards, generate Act and Character Cards, and export stories as clean Markdown.
- **Epilogue Generation:** Conclude a story at the end of an act with a dedicated epilogue matching how the arc resolved (`good`, `bad`, `bittersweet`, or `alternative`).
- **Character Name Suggestions:** Curated 13-culture analytic name database (plus an optional AI mode) to curb repetitive LLM naming.
- **Reading Experience and TTS:**
  - Local **Kokoro TTS** read-aloud in main chat and Scene Relive (English and Mandarin Chinese voices; runs on-device after a one-time ~300 MB model download).
  - **Ease of reading:** Color themes (Light / Dark / System), typography scaling, dialogue/character/important-phrase highlighting, and mobile swipe gestures.

<div align="center">
  <img src="docs/main-chat.png" alt="Selection action menu showing Ask about this and Relive on highlighted narrative prose, alongside important-phrase highlighting and Director's Notes" width="540">
  <br>
  <sub><em>Highlight any passage to open Ask about this or Scene Relive, with important-phrase highlighting and Director's Notes</em></sub>
</div>

<details>
<summary><strong>Under the Hood: How the AI Harness Works</strong></summary>

Hiyori operates as an **AI storytelling harness** with structured grounding, an optional self-feedback loop, and cache-friendly context layout:

- **Multi-phase pipeline:** Each turn runs `Writer → Reviewer → Editor → [Template Fitter] → Game Master ‖ Plot Planner → [Template Fitter]`, accompanied by a background `Summarizer → Character Profile Compressor` chain (configurable via `Parallel Run`). Reviewer/Editor, Plot Planner, Inventory, Director Notes, and Important Phrase Highlighting can all be toggled independently, and every role can be assigned its own model and parameters via **Role Profiles**.
- **Grounding tools & KV-cache prefix:** Pipeline phases share a byte-identical context prefix (World, Story So Far, Act Plot, Act Summary, recent raw scenes, Upcoming Scene Plot, Character Profiles) and expose tools (`read-scene`, `read-distant-scene`, `character-details`, `query-inventory` / `update-inventory`, `evaluate-risk`, `advance-phase`, `end-act`, `introduce-character`, `suggest-character-name`) behind a phase guard so prompt cache structure stays stable.
- **Why Acts exist:** Acts serve both as player-facing book chapters and as context checkpoints, letting the LLM stay aware of past events through summaries and recall tools without stuffing an entire long story into every request.
- **Reactive vs. guided pacing:** _Guidance mode_ runs the Plot Planner every turn for explicit scene direction; _Phase-Event mode_ achieves reactive pacing by tracking milestones across five narrative phases (`introduction → rising action → climax → falling action → resolution`) with configurable advancement thresholds.
- **Output format:** Main prose streams as Markdown sections parsed incrementally for broad model compatibility, while grounding queries, state mutations, and Scene Relive turns use structured tool calls.
- **Web CORS bypass:** The per-provider _Bypass CORS via Wisp proxy_ option routes browser requests over a user-configured WISP proxy via `libcurl.js` WASM; native Tauri builds use the native HTTP client directly.
- **Deprecated vector memory:** Desktop-only `sqlite-vec` memory remains opt-in for existing users, but is deprecated in favor of the cross-platform Inventory System (which requires no separate embedding model).

See [Pipeline Roles](https://github.com/kazenorin/hiyori-app/wiki/Pipeline-Roles), [Feature Internals](https://github.com/kazenorin/hiyori-app/wiki/Feature-Internals), and [`src/lib/ai/pipeline/README.md`](src/lib/ai/pipeline/README.md) for full details.

</details>

---

## Trade-offs & Limitations

- **Heavy token usage & turn latency:** Running a multi-phase harness with context management and tool calls easily consumes **4–5× more tokens** and takes longer per turn than a standard chat interface. You can dial this back substantially by disabling optional phases (Reviewer/Editor, Plot Planner, Inventory, Phrase Highlighting), tuning `Parallel Run`, or assigning faster/cheaper models to secondary roles via **Role Profiles**. _(Scene Relive still sends the shared story context, but runs a single tool-call turn per beat rather than the full multi-phase pipeline, making it more token-efficient per player message.)_
- **Pure text by design:** Hiyori has no image generation — even Visual Novel-style `CG` cues are single-line text descriptions. Generating consistent visuals requires separate image APIs, extra setup, and ongoing costs.
- **Output still depends on your model and input:** Hiyori's structure and grounding improve coherence, but prose and AI-generated plots remain bounded by your LLM's capabilities. Act Plot interviews and Director Notes help steer away from generic writing, with the trade-off that shaping the plot yourself spoils more of what happens next.
- **Platform coverage:** Official builds target **Windows**, **Android**, and **Web**. There are no official native **macOS**, **Linux**, or **iOS** builds yet (Linux users can build from source, and the Web build runs in modern browsers with S3/WebDAV Cloud Sync or ZIP export for moving between devices). The Android app is not yet on the Google Play Store due to its closed-testing requirement (not enough testers yet).

---

## Documentation

Detailed guides and screenshots live in the **[project wiki](https://github.com/kazenorin/hiyori-app/wiki)**. The wiki is also tracked in this repository as a git submodule at [`wiki/`](wiki) — run `git submodule update --init wiki` to browse it locally.

**Getting started**

- [Getting Started](https://github.com/kazenorin/hiyori-app/wiki/Getting-Started) — connect AI providers via the catalog or custom endpoints, WISP proxy and CORS workarounds
- [Pipeline Roles](https://github.com/kazenorin/hiyori-app/wiki/Pipeline-Roles) — assign models per role, Role Profiles, Parallel Run, and KV-cache notes

**Playing**

- [Playing the Story](https://github.com/kazenorin/hiyori-app/wiki/Playing-the-Story) — core loop, Ask About This, Scene Relive, acts and epilogues, forking, plot planner
- [Prompt Customization](https://github.com/kazenorin/hiyori-app/wiki/Prompt-Customization) — General Settings and Story Settings prompt editors, placeholder warnings, File Manager
- [Context & Export](https://github.com/kazenorin/hiyori-app/wiki/Context-and-Export) — Act/Character Cards, story `.zip` archives, Markdown export, config backups
- [Importing Content](https://github.com/kazenorin/hiyori-app/wiki/Importing-Content) — start a story from an existing JSON chat transcript or Markdown cards
- [Cloud Sync](https://github.com/kazenorin/hiyori-app/wiki/Cloud-Sync) — sync stories across Desktop, Web, and Android via S3 or WebDAV
- [Memory System](https://github.com/kazenorin/hiyori-app/wiki/Memory-System) — desktop-only vector memory _(deprecated; superseded by the Inventory System)_
- [UI & Accessibility](https://github.com/kazenorin/hiyori-app/wiki/UI-and-Accessibility) — typography, themes, localization, Character Names, TTS, mobile gestures

**Developing**

- [Development Setup](https://github.com/kazenorin/hiyori-app/wiki/Development-Setup) — prerequisites, Linux and Windows environment setup, building and running
- [Platform Builds](https://github.com/kazenorin/hiyori-app/wiki/Platform-Builds) — Android APKs and Windows cross-compilation
- [Feature Internals](https://github.com/kazenorin/hiyori-app/wiki/Feature-Internals) — dialogue preprocessor, phrase highlighting, `sqlite-vec` constraints

---

## For Developers

Built with **Tauri v2**, **Svelte 5**, **SvelteKit 3**, **Tailwind CSS 4**, **Skeleton 5**, **TypeScript 6**, **Vite 8**, and **AI SDK 7**.

### Prerequisites

- [Node.js](https://nodejs.org/) v24+
- [Rust](https://www.rust-lang.org/tools/install) 1.97.0+

Platform-specific setup — Linux system dependencies, the Windows `winget` walkthrough, and build troubleshooting — is covered in [Development Setup](https://github.com/kazenorin/hiyori-app/wiki/Development-Setup).

### Building and Running

```bash
npm install

npm run dev          # Vite dev server for the web app (http://localhost:1420)
npm run tauri dev    # desktop app with hot reload (requires Rust)
npm run build        # static web app (SPA) into build/
npm run tauri build  # standalone platform binaries
```

The `build/` directory can be deployed to any static host (Netlify, Vercel, GitHub Pages) or served locally. Web app data is stored in the browser via OPFS (Origin Private File System). PWA support is enabled automatically for root-hosted static builds (`BASE_PATH=""`) and disabled for subpath deployments (such as GitHub Pages) and Tauri builds.

For Android APKs and cross-compiling the Windows executable from Linux, see [Platform Builds](https://github.com/kazenorin/hiyori-app/wiki/Platform-Builds).

### License & Support

Licensed under **AGPL-3.0-or-later** — see [LICENSE](LICENSE) for details. Bug reports and feature suggestions are welcome on [GitHub Issues](https://github.com/kazenorin/hiyori-app/issues), and optional sponsorship links are available via the repository's **Sponsor** button.
