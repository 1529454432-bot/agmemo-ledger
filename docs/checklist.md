# Release checklist · 发布检查表

Agmemo Ledger has a [license](../LICENSE) under Apache-2.0 and [attribution](../NOTICE) to AgentMemory contributors. These steps separate repeatable local checks from evidence that requires an actual release host or another machine. A checked box here denotes a file present in the candidate.

## Included in the candidate

- [x] [English](../README.md) and [Chinese](../README.zh-CN.md) entry points, offline demonstration and architecture diagram
- [x] [Contribution guide](../CONTRIBUTING.md), issue templates, [change log](../CHANGELOG.md), [privacy guide](../SECURITY.md) and [third-party inventory](../THIRD_PARTY.md)
- [x] [GitHub Actions workflow](../.github/workflows/ci.yml) and a reproducible offline packaging command
- [x] Apache-2.0 text and NOTICE in both the source ZIP and VSIX

## Run locally for each candidate

1. Start with a clean, committed checkout and no model or credentials. Run `node scripts/demo.mjs --en` and `node --test tests/*.test.mjs`. Expect four optional model tests to skip in this environment.
2. Run `node scripts/package.mjs` and `node scripts/check-release.mjs --git`. From a source ZIP run the latter without `--git`. Check the two file hashes in `dist/SHA256SUMS.txt` independently. The verifier compares ZIP contents, creates two disposable projects, checks client configuration previews, writes and isolation, and rebuilds from the archive. In a full Git checkout, also run `node scripts/check-upgrade.mjs`. It reads the pinned v0.12.0 and v0.13.0 trees locally and verifies notes, retention, isolation and both generated and custom settings after upgrading two disposable projects. CI runs this exercise on Windows and Ubuntu. A downloaded ZIP has no Git history.
3. Inspect the Git file list, commits and author information. Look for private paths, user names, real project data, local configuration, model weights and binaries. Review the GIF visually. The automated check covers the current tree only.
4. On Windows x64, optionally install the verified model into a separate test installation and run the tests again. Inspect an isolated VSIX installation. With explicit authorization and a safe workspace, check the [Gemini handoff](try-gemini.md) and client permissions.
5. Before upgrading, back up the local registry, notes and client settings. Review generated application paths. Confirm that a second initialization keeps existing Markdown and that an existing custom client setting is preserved.

## Before announcing a public release

- [ ] Verify fresh installation and upgrade from an earlier version on another computer. Record the OS, Node, editor and model variants actually covered.
- [ ] Choose the remote repository and review its visibility. Enable a private security reporting route and verify it works.
- [ ] Verify the hosted Windows and Ubuntu jobs and inspect the attached artifact. Local workflow checks alone cannot establish hosted results.
- [ ] Review the final diff and history, authorize the version tag, publish the approved packages and checksums, and link them from the release notes. A checksum is an integrity comparison. It does not identify the publisher.

## Known limits

The Windows x64 model installer and Chinese retrieval examples provide limited coverage. Optional vectors depend on a compatible local runtime. The editor view lists headings. Context loading depends on the host client. An agent can misclassify a note or miss a milestone. The MCP write tool only appends. Merging old notes requires review. Check the separate loopback manager on disposable data and verify that upgrading leaves topic caching disabled. Test private mode, lost or mismatched keys, stale confirmations and expiry before enabling temporary storage in a real workspace.

## 中文核对

本地测试应分别覆盖无模型和有模型环境。查看源码、扩展、校验文件和提交历史。发布前另做第二台机器的全新安装和升级验证，确认远端仓库权限、漏洞私报入口及真实 GitHub Actions 结果，获得授权后再打标签和对外发布。未完成的远端验收不要当作已通过。
