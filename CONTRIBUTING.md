# Contributing to Agmemo Ledger

English and Chinese reports and patches are welcome. Start with the [quick start](README.md) or [中文说明](README.zh-CN.md). For a privacy or security concern, follow [SECURITY.md](SECURITY.md).

## Reproduce the behavior

Use invented data in temporary projects. Include the smallest example that fails, the platform and Node version, whether the optional model was installed, and the expected result. Share event counts or redacted error names when useful. Leave out private project names, local paths, conversations, configuration files and databases.

## Develop offline

A fresh checkout needs Node.js 24 or later with built-in SQLite and FTS5. No package installation is required for the core.

Check first use in a disposable copy with no registry. Exercise both guided choices and a cancelled preview. For changes to automatic assessment, pair a verified observation with a counterexample that must stay local. Include tests for changed evidence and limited invitations.

~~~sh
node scripts/demo.mjs --en
node --test tests/*.test.mjs
node scripts/package.mjs
node scripts/check-release.mjs
~~~

Use `node --test tests/writes.test.mjs` to run a single test file. Four tests skip when the optional Windows x64 model is absent. Report the skipped coverage. The [workflow](.github/workflows/ci.yml) checks Windows and Ubuntu on Node 24 and 26 without credentials or model downloads. Live probes require an explicit opt-in and may incur charges. Never use someone else's account or workspace for a live test.

## Scope a change

- Keep Markdown recoverable and compatible with the dated headings, evidence types and relative links in the guide. Document any migration. Update the index schema version in `lib/store.mjs` when changing index structure or indexing semantics.
- Exercise more than the successful case. For a write, test stale preview, duplicate, conflict, missing reference and rejected permissions. For a search, test two projects containing the same words, active and archived records and the lexical fallback.
- Keep MCP project binding and workspace checks intact. Treat stored text as untrusted data. Avoid recording raw prompts, transcripts, account information or absolute paths. A hook may deny an action. Only the client can grant permission.
- Keep unrelated refactors separate. Explain any new dependency, process, network access, permission or file write. Add regression tests under `tests/` using the temporary fixtures.
- For new public files, update the explicit manifest in `scripts/package.mjs`. Check relative Markdown links. Update both READMEs and [CHANGELOG.md](CHANGELOG.md) for visible changes. Confirm that the code, examples and assets are yours to contribute under [Apache-2.0](LICENSE).

## Review the release contents

After committing the intended public files locally, rebuild and run `node scripts/check-release.mjs --git`. This compares the index path list and the actual Git blobs at HEAD to the package manifest. It checks the current tree only. Review prior commits, branches, authorship and any tags separately before sharing a repository. Never publish a working installation.

The animated example is optional to regenerate. Install `sharp@0.35.6` in a separate development environment and make it resolvable by Node. Run `node scripts/render-demo.cjs` from a disposable checkout. It renders the real synthetic demo result. Review every scene for content, font layout and privacy before updating the GIF checksum in `scripts/package.mjs`. Font differences can change the file hash. No rendering dependency is needed by CI.

## Submit a patch

Describe the problem, the change, verification and any remaining uncertainty. Use the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Avoid generated distributions, caches and local integration files. By submitting a contribution you intend it to be included under the project's Apache-2.0 terms.

## 中文简要说明

可以用中文提交问题与补丁。请只用临时项目和虚构数据复现，避免上传个人目录、日志、会话或数据库。提交前跑离线测试和构建，说明未验证的范围。涉及写入、权限或网络时，请在说明中明确列出影响。新增公开文件要更新打包清单，核查两个项目互不串用，并检查提交历史中是否有私有内容。
