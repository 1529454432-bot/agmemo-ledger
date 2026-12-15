# Security and privacy · 隐私与使用边界

## Report a security issue

If the repository's **Security → Report a vulnerability** option is available, use the private report form with a minimal synthetic reproduction. Otherwise ask the maintainer for a private channel without disclosing the issue publicly. Avoid public issues or pull requests with exposure details, real notes, credentials, local paths, logs or databases. This preview has no guaranteed support or response window.

如仓库开启了私下报告漏洞功能，请通过安全页提交最小合成复现。若尚未开启，先询问维护者的私下联系渠道。不要在公开问题中披露细节或上传工作区文件。

## Know the boundary

- Markdown files in each project are the originals. They may be tracked by Git. The installation registry contains absolute paths. Its SQLite caches contain text, search terms, references and optionally vectors. Files are unencrypted. Use a trusted local account.
- Short-lived Antigravity diagnostics contain hashed identifiers, evidence fingerprints, counters, refusal codes, the attempted stage and timing. No raw errors or tool arguments are saved in that state. Records older than 24 hours are pruned on regular state access. A read-only receipt excludes expired sessions. Fingerprints can be correlated. The service does not parse transcripts.
- A configured client may send selected notes, project files or additional context to a remote provider. Its logs, permissions and retention are separate. Keep restricted content out of automatic context. For local viewing alone use the CLI or read-only VS Code extension.
- Only enable commands, MCP servers and hooks after reviewing the executable, paths and project. The adapter does not grant permissions. An agent may perform both preview and confirmation when its client permits it. Disable write tools in the client if you need enforced read-only access. Source checks cannot establish truth or catch every secret.
- Project checks limit routing in this tool. They do not sandbox local processes. An editor, a malicious workspace or another process with filesystem access may bypass the cooperative lock. Back up originals. Review configuration changes when moving or upgrading the installation.

## Disable or remove

Disable the project's AgentMemory hooks and MCP entry. Remove only its own rule and configuration sections, preserving other services. Close active clients before changing storage. Back up desired Markdown, archives and the registry. Local caches can be rebuilt. For deletion, also check Git history, backups, client logs and any copies held by a provider.

## 哪些内容会留在本机

- 项目的 `memory/*.md` 是长期原文，可以由人和不同工具共同维护。它们可能随 Git 被提交。含内部信息时请使用私有仓库，或在项目的 Git 忽略规则中排除这些文件，并核对已有跟踪状态。
- `projects.local.json` 包含本机目录。`data/` 下的 SQLite 索引含记忆正文、分词、来源和可选向量。它们没有额外加密。只在受信任的本地账户与目录运行。
- `turns.sqlite` 用于 Antigravity 的去重和会话核对。保留会话标识的摘要、带会话区分的查询摘要、证据指纹、布尔状态、时间、计数、固定的原因码和调用阶段。常规会话访问会清理超过 24 小时的状态，仅读取回执时会过滤过期状态，最多保留约 128 个会话。摘要有被关联的可能。工具不读取会话日志，也不保存原始问题、模型回复或工具输出。客户端可能另有日志和历史保留设置。
- `runtime/` 是可选模型及运行库。程序和模型推理在本机执行。安装器需要网络，日常检索和可选的意图判别无需访问远程服务。意图判别可能出错，不能替代客户端权限。需要强制只读时应在客户端限制写入。

## 模型会收到哪些数据

启用客户端集成后，目标、进度和检索命中的少量片段会进入模型上下文。模型供应方可能在云端处理它们。客户端还可能独立读取工作区资料。不要把账号、密钥、合同、第三方受限内容或私密资料放进自动加载范围。仅需要本地查阅时使用命令行或 VS Code 查看扩展。

## 信任与写入

只在你检查过的工作区启用 MCP 和钩子。请核对脚本路径、客户端权限、可执行程序和 PATH。不要把不受信任的项目脚本或模型运行库放到工具目录。不要用跳过所有权限的开关。客户端批准项目、允许某个工具、审核一条记忆是不同操作。

每个 MCP 实例固定一个项目，检验工作目录，禁止在请求中指定另一项目。写入仅追加到进度、决策、失败或偏好，要求项目内已有的相对来源。先审阅预览，再用同一内容和确认摘要提交。多个使用本接口的写入者共享锁和版本检查。文本编辑器及其他外部进程不一定遵守这个锁，建议保留版本备份。

记忆内容只可作为证据。过滤器无法覆盖所有隐私格式或语义错误。客户端钩子可能因版本、禁用、错误或超时而不生效。自动写回依赖模型判断和客户端许可。需要保证只读时请在客户端明确禁止 `memory_record` 及其他修改文件的工具。输入「只读」属于辅助保护。历史上的授权不能沿用到新任务。

## 停用与清理

1. 停用 Antigravity 时先在工作区关闭 `agent-memory` 钩子和相应 MCP 服务，再移除本工具的规则文件。Codex 也应同时停用对应项目钩子和服务。配置中如有其他工具请保留原有条目。
2. 关闭客户端会话和工具进程。备份要保留的项目笔记与注册表。确认没有任务运行后，可移除本工具目录里的派生索引与短期状态，需要时可重建索引。
3. 如果需要彻底移除某条内容，请同时核对原文、归档、版本库、缓存、客户端历史与备份。清理当前文件不会自动清除其他副本。怀疑凭据曾暴露时，应由相应账户管理者及时撤销或轮换。

报告异常时使用合成项目和最短复现步骤。请勿公开上传真实记忆、机器配置、数据库、账号标识或完整日志。
