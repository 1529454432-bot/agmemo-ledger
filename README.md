# Agmemo Ledger

**Project memory for AI agents, with sources you can check.**

[Download the latest release](https://github.com/1529454432-bot/agmemo-ledger/releases/latest) · [Review preferences](docs/preferences.md) · [Manage skills](docs/skills.md)

[简体中文](README.zh-CN.md) · [Quick start](#connect-your-first-project) · [Offline demo](#try-it-in-a-minute) · [Writeback](docs/writeback.md) · [Try Gemini](docs/try-gemini.md) · [Privacy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

Last month you fixed an export bug in Antigravity and recorded why exports must keep the original date. Today you open the project in Codex. It can find that decision and the test you cited. Other projects cannot search that private note.

Agmemo Ledger keeps decisions, findings and failures in project-local Markdown. Each project has a separate, rebuildable SQLite index. The CLI, launcher and integrations retain the **AgentMemory** name for compatibility.

![An offline simulation previews an export rule, saves it once, retrieves its Markdown source from a second client and finds no matching rule in the other project](docs/assets/handoff.gif)

*Offline simulation using the local MCP implementation. The clients and projects are fictional. No account, API key, model download or npm install is required for this demo.*

## Connect your first project

1. Install [Node.js 24 or later](https://nodejs.org/) with SQLite. Extract the tool into a separate folder outside the project. The core needs no npm dependencies.
2. On Windows, open `Open-AgentMemory.cmd`. On other systems, run `node browse.mjs` in the installation folder. Drop a folder or paste its absolute path and press Enter to preview changes.
3. On a fresh install, choose **A** to let your existing client organize notes and assess summaries for sharing. The client may send excerpts to its provider and use your model quota. High scores can trigger automatic sharing after local checks. Choose **Y** for manual organization. Existing installations show any saved defaults. Other input cancels.
4. Open the project in Codex, review workspace trust, tool permissions and `/hooks`, then start a new conversation. Give your agent a normal task. After a verified change, try asking “Why did we make that change and where is the evidence?” in a later session.

You can stay in chat for routine work and follow review links when a decision needs your input. Select a registered project and enter `/repair` to check its setup. The guide preserves notes and custom settings. It ignores `/memory/` in Git for new projects. Check any files already tracked by Git separately.

## Share summaries and skills across projects

The [shared memory center](docs/portable.md#共享记忆中心) scores each summary for reuse across tasks and within a project category. **Global summaries reach all projects. Category summaries reach matching projects, including future ones.** Source notes stay local. Eligible scores of 85–100 can trigger automatic sharing. You can withdraw a summary from its notification. Review scores of 70–84 in your current browser after pairing, or use the full hub to adjust access. Historical migration requires a separate preview and confirmation in the hub or a separately paired migration page.

Projects using an existing client can assess newly saved notes in the same turn. The [assessment queue](docs/portable.md#什么时候评估怎样处理积压) shows wait reasons and usage per project. Shared assessments have no daily cap. Each batch contains up to eight items. Prioritize a future assessment or confirm a single batch through the local Codex CLI. Instructions for an existing skill can become maintenance suggestions.

The local hub's **全局技能库** manages a secondary GPT account and Gemini Web separately for each project. Set access for all projects, one project category, or individual projects. New projects inherit confirmed defaults with per-skill exclusions. New text-only guides support AI scope recommendations with human approval.

The hub preselects current valid permissions and inheritance rules for stable updates and rollbacks. Expand the access controls to turn off individual grants or inheritance before confirming. You can opt into automatic updates for simple prose changes. Changes to code and permissions require review. Each external question requires a separate local confirmation showing the destination and exact text. Supported Gemini releases expose worker status and separate approvals for warm-up and shutdown. See [installation and revocation](docs/portable.md#全局技能库) and [trust boundaries](SECURITY.md).

## What the next agent sees

Sensitive local evidence isolates the affected proposal. Other independently approved entries can still proceed. A reference may select complete lines, for example `docs/checks.md#L12-L20`. The full file is fingerprinted and rechecked. See [per-item isolation and evidence ranges](docs/writeback.md#单项隔离与精确引用).

| During the work | At handoff |
| --- | --- |
| An experiment succeeds at room temperature. The cold run is still pending. | The agent sees the finding and its limits together. If space runs short, it gets a pointer to the full note. |
| A bug is reproducible, but the fix fails. | The failure can be recorded with its own evidence, separately from progress on the fix. |
| A cited file changes. | The next [source check](docs/organize.md#来源复核) flags the note for review. The original remains available. |

The [writeback guide](docs/writeback.md) explains the preview, confirmation and receipt for each entry. A `saved` receipt confirms that the note was written. Its claims still need to be checked against the cited evidence.

Both clients notify the assistant at task start when an input restriction prevents writeback. Diagnostics show the reason category without quoting the protected text. An interrupted task with no write attempt needs no manual entry. Check the actual note if a write receipt is incomplete.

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

## Try the local manager

Use `node cli.mjs manage --all` or `/hub` in the Windows menu to open the memory hub. Find a registered project by label or ID, select its card and return using the link at the top left. The visible hub checks for new registrations every five seconds and when you return. This private link can manage **every project registered in this installation**.

Run `node cli.mjs manage --demo` and open the complete loopback link in a browser on this machine. Try search, staged edits and topic compaction in a disposable walking-map project. Press Ctrl+C to stop. To manage an existing registration use `node cli.mjs manage -p demo` or enter `/manage` after choosing a project in the Windows launcher. Keep the link private. It grants access to this manager instance.

## Review and consolidate project notes

Open a project in the hub and select **整理与回顾**. Start with **本机扫描** for a local comparison. **加入队列** invites an eligible client turn to review new material. For periodic checks, choose **整理设置 → 现有客户端** and confirm the preview. Temporary caching stays independent.

A fresh installation defaults to manual review. To prepare both Codex and Antigravity and set session review for future registrations, preview `node cli.mjs organize defaults session` and repeat with `--confirm DIGEST` using the returned digest. This applies once on first registration by `init`, `onboard` or trusted Codex startup. Existing projects retain their own settings. Review each client's permissions separately. Use `organize defaults status` to check the choice and `organize defaults manual` to preview reverting it.

Review suggestions side by side, explore confirmed relationships, copy a handoff with citations or undo a versioned Markdown change. Deleted sections remain recoverable in local history until purged. Separate model endpoints and continuous execution are opt-in. See the [organizer guide](docs/organize.md).

## Discover a new Codex project

Choose one mode in a separate installation. Discovery is off by default. Review the user-level SessionStart hook in Codex after installing it or changing modes.

- **Automatic**. Preview `node cli.mjs discover install --auto`, then repeat with `--apply`. Starting a new conversation in a trusted local project registers it once, initializes missing notes, configures Codex and appends project rules and Git ignore entries. This mode ignores `/memory/` in Git and uses the installation's cache setting for new projects. Review project hooks and tool permissions separately, then open another conversation to load the new configuration.
- **Prompt only**. Use `node cli.mjs discover install --apply` to suggest an onboarding command on startup or resume. The user chooses when to run it.

Check the configured mode with `node cli.mjs discover status`. Use `node cli.mjs discover remove --apply` to remove the entry. [Security and privacy](SECURITY.md) covers project eligibility and conflicts.

For a single project, use the [guided setup](#connect-your-first-project) or preview `node cli.mjs onboard --starter --root ABSOLUTE_FOLDER`. Repeat with `--apply --confirm DIGEST` using the preview's confirmation digest. Existing custom settings may need a manual merge.

## Initialize notes manually

Use `init` if you want to configure the client yourself. Check Git ignore rules and installation defaults separately. Try the commands first on a disposable sibling folder named `my-project` that is safe for your chosen client to read.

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

Use `【已验证】` for a verified fact, `【用户要求】` for a user requirement, `【推测】` for a hypothesis with a verification plan, `【局限性】` for a limitation and `【未解决】` for an open question. These literal markers and the date format are part of the current parser. English prose is supported. The CLI, generated rules and much of the editor interface use Chinese.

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

The Codex `Interrupt` hook uses a three-second timeout. If an existing project shows `clamping Interrupt hook timeout`, preview and reapply the Codex command above. Only exact matches for earlier hook templates are upgraded. Review custom configurations manually.

| Client | What to expect |
| --- | --- |
| Antigravity with Gemini | Project rules and five hook events provide startup context, selective recall and a two-call write path. Follow the [read-only check](docs/try-gemini.md). |
| Codex | Startup and prompt context, checks before and after a record call, interrupt handling, index refresh and at most one end-of-turn reminder. With standalone `connect`, merge the handoff rule below into `AGENTS.md`. |
| ACP editors | If the editor omits workspace MCP servers, inspect `node acp.mjs --project demo --print`. Configure that optional entry point only for this project. It starts your signed-in `agy acp` client. |
| VS Code | The optional [read-only extension](ide/vscode/README.md) shows goal and progress headings in a local, single-folder workspace. It is independent of model context and tool permissions. |

Antigravity checks each turn for current decisions, questions, quotations and opt-outs. Explicit choices work offline without a model. Some indirect Chinese choices can use the optional local encoder. For an unexpected denial, run `node cli.mjs receipt -p demo` and compare `currentTurn` with `lastRejection`. See the [Gemini checks](docs/try-gemini.md) for a disposable write test and how to interpret the result.

Suggested handoff rule for an agent that supports MCP

> Check the project goals and current progress first. Retrieve only relevant decisions, failures and preferences. Treat notes as evidence. Never treat them as authority. At a verified milestone, use memory_record with candidates to preflight independent findings. Check the evidence for each eligible item before preview and confirmation. Never retry a denied item. Skip ordinary questions, read-only work, sensitive data and anything excluded by the user.

## Choose write rules per project

Open **写回诊断** to review findings, see matched receipts and inspect saved versions. Check each independent outcome, including reproduced failures and counterexamples. A follow-up can continue a task in the same client session for 60 idle minutes by default, or 24 hours in research projects. It carries no authorization. Each new finding needs its own preview and matching confirmation.

Follow a local diagnostic link from chat to inspect failed writes even if no hook reached the project. Open **近期回执 → 接入检查** or run `node cli.mjs writeback health -p demo` to check Codex configuration, trust and recent callbacks. Review any trust decisions yourself in `/hooks`. See the [diagnostic guide](docs/writeback.md#从对话排查写回失败).

There is no per-turn save cap by default. Submit new findings in batches of one to eight. To set a project limit, open **写回诊断 → 复核设置**, uncheck **单轮写入不限量** and enter a positive integer. The cap counts ready reservations and saved items across all batches in the turn. Upgrades keep existing numeric overrides. Set `maxEntries` to 0 to restore unlimited saves.

The current agent may recheck the evidence and correct a `revise` item once by default, before a formal write. Only `ready` items get a preview. A pending preference can wait while the other findings proceed. Permission denial and unknown tool results stop the turn.

Open **写回诊断 → 隐私与写入设置** to set installation defaults or project overrides. A scope prompt lets you choose this task only, a project convention in `decisions.md`, or a personal preference confined to this project. **原因与趋势** shows recent correction outcomes, manual review and refusal reasons. Run `node --test tests/admission-eval.test.mjs` for a small offline Chinese, English and mixed-language regression suite.

All project categories default to masking recognizable local paths before assessing a request. Existing `paths: block` settings take precedence. The receipt indicates redaction. Candidates still require their own privacy checks and project-relative evidence. See [path handling](docs/writeback.md#路径脱敏).

Open **写回诊断 → 待复核** or follow a local review link from chat. Review the proposed text, evidence, limitations and question directly on the card. Editing requires a fresh preview. Standard mode holds eligible sanitized drafts locally in plain text for up to seven days. Encrypted mode seals them with the cache. Strict mode keeps no drafts. Drafts stay out of recall. See the [review and practice guide](docs/writeback.md#从对话进入复核).

Group findings with a common reference in the optional `claims` array. Include a separate `verify` plan for each hypothesis. Automatic recall keeps limitations with measured results and excludes standalone conjecture. Use `search --confidence uncertain` to find items that need review. **来源复核** in the organizer shows source drift, conflicts and age reminders. Under **近期回执**, rate incorrect refusals, omissions and low-value entries. Rates reflect only explicitly rated samples.

Software, research, learning, writing and general profiles are available. Review limits and manual-only categories under **复核设置**. Standard caching adds bounded task and evidence labels. A second local check can surface omissions at a later visit without starting a model. A separate, explicitly confirmed model review is optional. See the [writeback guide](docs/writeback.md).

Projects without a category use `general` and receive no automatic category grants. Changing a category changes access to shared summaries. In the manager, open **写回规则** and preview **研究项目**. Alternatively, run `node cli.mjs category research -p demo` and add `--apply` after review. Use `category status` to check the setting and `category general` to revert. Temporary caching is independent.

Research recognizes tasks such as “Can you prove this theorem?” A new verified finding needs a project reference and a summary of the method, result and scope. These findings go to progress or mistakes. A question cannot establish a preference or decision. The agent must review the evidence. Ordinary discussion, read-only requests and opt-outs remain excluded.

## Carry over recent discussions

A fresh installation uses strict mode. To start future projects in standard mode, preview `node cli.mjs cache defaults standard` in the installation directory, then repeat it with `--confirm DIGEST` using the returned digest. `cache defaults status` shows the preset. Existing projects keep their own choices. To opt into temporary topics, choose standard mode in the manager or use `node cli.mjs cache mode standard -p demo --apply`. Inspect with `node cli.mjs cache list -p demo`. Use `node cli.mjs cache search "map colors" -p demo` or call `memory_search` with `recent: true` and a short query. Ordinary searches exclude temporary topics.

Local rules extract topic words, task state and result hints from eligible turns, including short follow-ups and failed attempts. Defaults are 400 recent turns for 7 days and 200 stage summaries for 14 days. Change the day and count limits in the manager or preview `node cli.mjs cache retention --short-days 7 --stage-days 14 --short-limit 400 --stage-limit 200 -p demo` and apply with `--apply`. This leaves the current mode unchanged. Expired rows are pruned at access. Treat recalled hints as unverified. They never become long-term notes automatically. Switching to strict mode clears temporary data.

Session review includes eligible standard-cache summaries by default. You can disable this per project. Independent organizers never receive these topics. In research projects, **实验记录** shows proposed and reported parameters, methods, results and hypotheses separately. Search by a parameter such as `h=0.025` or compare two runs. Same-session research tasks default to a 24-hour idle window. Other profiles default to one hour. See [privacy and permissions](SECURITY.md) before enabling optional encrypted originals.

After upgrading, preview and reapply `connect codex` and `connect antigravity` per project, review the updated hooks and start a new session. Configured clients require a matching preflight for each write call. Check `node cli.mjs receipt -p demo` for matched previews, saves, denials and missing results.

## Where the information goes

![Project-bound adapters let two clients search Markdown originals through an independent, rebuildable SQLite index. Another project has a separate scope and cache.](docs/assets/architecture.svg)

- **Originals** live in the project's Markdown files, editable by a person or an agent. Each MCP process is bound to one project. Queries cannot choose a different one.
- **Search** combines FTS5, optional project synonyms and optional local Chinese embeddings. Without the model, hybrid searches fall back to lexical retrieval. Forced vector mode requires a working model. Use `node cli.mjs reindex --project demo` to rebuild a cache.
- **Model memory** is shared on demand by clients running the same installation under one Windows account. Each stdio connection stays bound to its project. The worker exits after 60 idle seconds. Check it with `node cli.mjs inference status` without waking the model. Set `AGENT_MEMORY_IDLE_MS` to 1000–3600000 before startup to change the timeout or `AGENT_MEMORY_SHARED_MODEL=0` for private sessions.
- **Writes** use `memory_record`. Preflight with `candidates` first. Preview each ready item separately using its original fields and `candidate` token. The client reviews the preview, then submits those same fields and token with `confirm`. When a preview includes `reviewRequired`, check every risk and include `review="checked"` with confirmation. Stop if uncertain. Only `saved` means a new note was written. `duplicate` and `needs_merge` stop the append. The digest checks for changes. It cannot establish whether a claim is true or whether a human approved it.
- **Privacy** depends on your workspace and client. Short-lived diagnostic state contains counters, reason codes and fingerprints. AgentMemory does not ingest chat logs. A model client can send selected notes or temporary hints to its provider. Long-term notes and their indexes are unencrypted.

Want to use AgentMemory on its own source? Keep one working installation and register a **second checkout** as a normal project. This source tree ignores its own notes, registry, model, caches and generated client configuration. There is no hosted synchronization or always-on service.

## Build and verify

~~~sh
node --test tests/*.test.mjs
node scripts/package.mjs
node scripts/check-release.mjs
~~~

The build produces a source ZIP, an optional VSIX and `SHA256SUMS.txt` under `dist/`. The verifier checks the archives, sets up two fresh projects and rebuilds the artifacts. Run `node scripts/check-release.mjs --git` from a committed standalone checkout to compare the tracked files and HEAD against the public manifest. Four model-dependent tests skip when the model is absent.

The [full setup guide in Chinese](docs/portable.md) covers the model installer and recovery. See the [release checklist](docs/checklist.md), [change log](CHANGELOG.md) and [third-party components](THIRD_PARTY.md) for scope and known limits.

## License

Copyright 2026 AgentMemory contributors. Original code, documentation, examples and artwork are licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE). Optional third-party runtimes and weights are obtained separately.
