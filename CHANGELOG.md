# Changelog

## 0.2.1 · Unreleased

- Applied Apache-2.0 and attribution to AgentMemory contributors in the source and editor packages.
- Added English and Chinese entry points, an architecture diagram, an animated offline handoff, a contribution guide and a Gemini self-check.
- Added `node cli.mjs receipt` to compare the local startup and recall markers of the most recently updated Antigravity session. It reads existing state without creating diagnostic storage.
- Added English and JSON output to the temporary demo. The optional live ACP probe now follows the client's selected model unless a Gemini model is specified.
- Added a GitHub Actions matrix and offline release checks for archive contents, checksums, two fresh projects, repeatable setup, isolated retrieval and a byte-for-byte rebuild. The optional Git check compares HEAD to the public manifest.

Existing Markdown and derived indexes use the same format as 0.2.0. No data migration is required. A relocated installation may require reviewing paths in project-specific client configuration.

## 0.2.0 · Local preview

- Introduced project-scoped Markdown, separate SQLite indexes, keyword and optional Chinese vector retrieval.
- Added a CLI, MCP over stdio, Antigravity and Codex lifecycle integration, an optional ACP adapter and a read-only VS Code view.
- Added two-step writes, duplicate and conflict checks, an offline handoff demo and deterministic local packaging.
