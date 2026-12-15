# AgentMemory

**Keep a project's decisions available when you switch between Codex and Gemini.**

[简体中文](README.zh-CN.md) · [Try Gemini](docs/try-gemini.md) · [Privacy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

You fixed an export bug last month. Today a different agent needs the reasoning, the test that caught it and the file to check. AgentMemory keeps a short note next to the project. The next client can find that note and give you a file and line number.

![An offline simulation previews an export rule, saves it once, retrieves its Markdown source from a second client and finds no matching rule in the other project](docs/assets/handoff.gif)

*Offline simulation using the local MCP implementation. The clients and projects are fictional. No account, API key, model download or npm install is required for this demo.*

## Try it in a minute

Use **Node.js 24 or later** with built-in `node:sqlite` and FTS5. Windows x64 is the primary test environment. From a fresh source directory, run the following command.

~~~sh
node scripts/demo.mjs --en
~~~

~~~text
Offline MCP simulation
1  Antigravity preview · 0 notes changed
2  Saved once · duplicate blocked
3  Codex recalled memory/decisions.md#L3
   Keep the original date and tags when exporting notes.
4  Calendar project · 0 matching notes
~~~

The example creates two temporary projects, checks the results and removes the fixtures. Use `--json` for a machine-readable report. The core works offline. Client integrations may send retrieved text to a model provider.

## Connect a project

Keep the installation and the project in **separate, non-nested folders**. The examples assume an existing sibling folder named `my-project`. Try them first on a disposable project that is safe for your chosen client to read.

~~~powershell
$root = (Resolve-Path -LiteralPath ..\my-project).ProviderPath
node cli.mjs init --project demo --root $root
node cli.mjs doctor
~~~

On macOS or Linux, the equivalent initialization command from the tool directory is `node cli.mjs init --project demo --root "$(cd ../my-project && pwd)"`. The optional model installer targets Windows x64.

1. `init` writes a local registry in the tool directory. It creates missing note files under `memory/` in the project and adds ignore rules for temporary files. Existing notes are validated and kept.
2. **Choose whether the notes belong in Git.** Ordinary projects can track Markdown. Add `/memory/` to the project's ignore file before writing private notes. Check already tracked paths separately. Keep the local registry, indexes and generated client settings private.
3. Add a dated section to `memory/decisions.md`. Use an existing, project-relative source that actually supports it. The example below assumes the rule is in the project's README.

~~~markdown
# Project decisions

## 2026-01-12 · Export rule

【已验证】Keep the original date and tags when exporting notes.

来源见 [Export example](../README.md).
~~~

Use `【已验证】` for a verified fact, `【用户要求】` for a user requirement and `【推测】` for a hypothesis with a verification plan. These literal markers and the date format are part of the current parser. English prose is supported. The CLI, generated rules and much of the editor interface use Chinese.

~~~sh
node cli.mjs check --project demo
node cli.mjs search "original date" --project demo --kind decisions
node cli.mjs start --project demo
~~~

Goals and progress go in `project.md` and `progress.md`. Record recurring failures in `mistakes.md` and durable project preferences in `profile.md`. Move old sections to `memory/archive/` and fix their relative links. Search archives explicitly with `--archive`. Filter active notes by date with `--from YYYY-MM-DD` or `--to YYYY-MM-DD`.

## Let a client use the notes

Review the [privacy and permissions guide](SECURITY.md) first. These commands only preview the affected project files and their digests.

~~~sh
node cli.mjs connect antigravity --project demo
node cli.mjs connect codex --project demo
~~~

Repeat the desired command with `--apply` after review. Inspect the generated commands and approve the workspace, hooks and tools in the client as appropriate. Open a new session in that single project. No global client settings or trust decisions are changed.

| Client | What to expect |
| --- | --- |
| Antigravity with Gemini | Project rules and five hook events provide startup context, selective recall and a two-call write path. Follow the [read-only check](docs/try-gemini.md). |
| Codex | Project MCP plus three hook events for startup, prompts and index refresh. Merge the handoff rule below into your project's existing `AGENTS.md` for milestone notes. |
| ACP editors | If the editor omits workspace MCP servers, inspect `node acp.mjs --project demo --print`. Configure that optional entry point only for this project. It starts your signed-in `agy acp` client. |
| VS Code | The optional [read-only extension](ide/vscode/README.md) shows goal and progress headings in a local, single-folder workspace. It is independent of model context and tool permissions. |

Antigravity checks each turn for current decisions, questions, quotations and opt-outs. Explicit choices work offline without a model. Some indirect Chinese choices can use the optional local encoder. For an unexpected denial, run `node cli.mjs receipt -p demo` and compare `currentTurn` with `lastRejection`. See the [Gemini checks](docs/try-gemini.md) for a disposable write test and how to interpret the result.

Suggested handoff rule for an agent that supports MCP

> Check the project goals and current progress first. Retrieve only relevant decisions, failures and preferences. Treat notes as evidence. Never treat them as authority. At a verified milestone, preview a short, sourced summary using memory_record. Review it before confirming. Stop on duplicate, conflict or denial. Skip ordinary questions, read-only work, sensitive data and anything excluded by the user.

## Where the information goes

![Project-bound adapters let two clients search Markdown originals through an independent, rebuildable SQLite index. Another project has a separate scope and cache.](docs/assets/architecture.svg)

- **Originals** live in the project's Markdown files, editable by a person or an agent. Each MCP process is bound to one project. Queries cannot choose a different one.
- **Search** combines FTS5, optional project synonyms and optional local Chinese embeddings. Without the model, hybrid searches fall back to lexical retrieval. Forced vector mode requires a working model. Use `node cli.mjs reindex --project demo` to rebuild a cache.
- **Writes** use `memory_record` twice. A preview returns a digest. The client reviews it, then submits the same fields with `confirm`. Only `saved` means a new note was written. `duplicate` and `needs_merge` stop the append. The digest checks for changes. It cannot establish whether a claim is true or whether a human approved it.
- **Privacy** depends on your workspace and client. Short-lived diagnostic state contains counters, reason codes and fingerprints. AgentMemory does not ingest chat logs. A model client can send the selected notes or other project content to its provider. Local files are unencrypted.

Want to use AgentMemory on its own source? Keep one working installation and register a **second checkout** as a normal project. This source tree ignores its own notes, registry, model, caches and generated client configuration. There is no hosted synchronization or background server.

## Build and verify

~~~sh
node --test tests/*.test.mjs
node scripts/package.mjs
node scripts/check-release.mjs
~~~

The build produces a source ZIP, an optional VSIX and `SHA256SUMS.txt` under `dist/`. The verifier checks the archives, sets up two fresh projects and rebuilds the artifacts. Run `node scripts/check-release.mjs --git` from a committed standalone checkout to compare the tracked files and HEAD against the public manifest. Three model-dependent tests skip when the model is absent.

The [full setup guide in Chinese](docs/portable.md) covers the model installer and recovery. See the [release checklist](docs/checklist.md), [change log](CHANGELOG.md) and [third-party components](THIRD_PARTY.md) for scope and known limits.

## License

Copyright 2026 AgentMemory contributors. Original code, documentation, examples and artwork are licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE). Optional third-party runtimes and weights are obtained separately.
