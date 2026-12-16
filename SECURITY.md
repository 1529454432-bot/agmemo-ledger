# Security and privacy · 隐私与使用边界

## Report a security issue

If the repository's **Security → Report a vulnerability** option is available, use the private report form with a minimal synthetic reproduction. Otherwise ask the maintainer for a private channel without disclosing the issue publicly. Avoid public issues or pull requests with exposure details, real notes, credentials, local paths, logs or databases. This preview has no guaranteed support or response window.

如仓库开启了私下报告漏洞功能，请通过安全页提交最小合成复现。若尚未开启，先询问维护者的私下联系渠道。不要在公开问题中披露细节或上传工作区文件。

## Know the boundary

A bound client can preflight up to eight candidates in one turn. The current agent may correct selected fields before submitting an item. Corrections are limited to zero, one or two per item and rotate the candidate token. A formal refusal cannot be retried. An explicit privacy or permission denial stops the turn. Never share tokens, digests or original private text. The client itself and its model may already have seen material submitted for preflight.

The hub exposes installation defaults with a scoped preview. Standalone project management only edits that project. Keep the local manager URL private. The local CLI and anyone controlling the machine can act on the files and change these settings. Neither the model nor the MCP interface has a settings tool. The settings cannot permit credentials, cross-project sources or replay after a denial. Detection is heuristic. Redact private details before submitting a candidate.

Writeback checks use a project-local, expiring preflight. Tool results can be missing or malformed. A configured hook is no guarantee of a trusted or completed invocation. Selected command callbacks are inspected locally for a known test command and structured exit code. For a direct Node test run, a complete, consistent test report can also suggest review when only output text is available. Neither signal proves a finding or grants permission. Command lines and output are excluded from diagnostic storage. The optional one-shot assessment sends the reviewed summary, source label and a few classification fields to the pinned endpoint only after a separate confirmation. It has no write or approval tool. See [writeback checks](docs/writeback.md).

- Markdown files in each project are the originals. They may be tracked by Git. The installation registry contains absolute paths. Its SQLite caches contain text, search terms, references and optionally vectors. Files are unencrypted. Use a trusted local account.
- The optional shared model receives a scope digest and token IDs over a local named pipe. Tokens can reveal the original text. AES-256-GCM authenticates and encrypts each message using a separate random key under `data/.inference-*.key`. Protect the installation directory and exclude this key from exports. The worker accepts no project paths or file operations, does not persist inputs or results and does not use the temporary memory key. Set `AGENT_MEMORY_SHARED_MODEL=0` to keep inference in the client.
- Short-lived Codex and Antigravity diagnostics contain hashed identifiers, evidence fingerprints, counters, refusal codes, the attempted stage, risk codes, optional yes/no feedback and timing. No raw errors or tool arguments are saved in that state. Records older than 24 hours are pruned on regular state access. A read-only receipt excludes expired sessions. Fingerprints can be correlated. The service does not parse transcripts.
- A configured client may send selected notes, project files or additional context to a remote provider. Its logs, permissions and retention are separate. Keep restricted content out of automatic context. For local viewing alone use the CLI or read-only VS Code extension.
- Only enable commands, MCP servers and hooks after reviewing the executable, paths and project. The adapter does not grant permissions. An agent may perform both preview and confirmation when its client permits it. Disable write tools in the client if you need enforced read-only access. Source checks cannot establish truth or catch every secret.
- Project checks limit routing in this tool. They do not sandbox local processes. An editor, a malicious workspace or another process with filesystem access may bypass the cooperative lock. Back up originals. Review configuration changes when moving or upgrading the installation.

## Optional Codex enrollment

Only install the automatic hook if you want it to write files when you start a new conversation in a locally trusted project. This includes existing directories that have never been registered. The hook reads the user profile's project trust tables and checks the current directory or its Git root. Ambiguous configurations, conflicting client files, nested registrations and unsupported roots can prevent enrollment. Automatic enrollment does not run on resume, plan mode or subagent events. The prompt-only hook leaves projects unchanged.

The automatic hook creates missing notes and project configuration, adds bounded instructions to `AGENTS.md`, and adds Git ignore entries for `/memory/` and the local Codex configuration. Check already tracked files separately. It never imports conversation history. A new registration uses standard caching only if the user has chosen that preset for this installation. Existing registrations are left alone. The installer never grants hook trust, project trust or tool approvals. Review each definition in [Codex](https://developers.openai.com/codex/hooks/) before allowing it to run. Removing the user hook stops new enrollments and preserves existing projects.

## Version history and model-assisted review

Opting into `organize defaults session` prepares project-scoped Codex and Antigravity services, hooks, rules and ignore entries at first registration, including registration through `init` or automatic discovery. Each client still requires its own trust and permissions. The setting is local to the installation. Changing it leaves existing registrations untouched.

The project-bound `organize.sqlite` contains unencrypted revision patches, review drafts, scheduling state, local evidence fingerprints and review timestamps, relationship IDs and optional model configuration. Deleting a Markdown section keeps a recoverable copy in history. Purge versions separately. Search reindexing does not rebuild or erase the organizer. Back it up securely with the application closed.

Review can read up to four local text references per note under the project root, limited to 1 MiB each. The comparison retains fingerprints and flags. It does not send source files to the organizer. A source change or a risk code is a reason to check the claim. Acknowledging a risk cannot override a permission denial and does not certify accuracy.

Invited clients receive selected evidence. With standard caching, eligible topic and research summaries are included by default. Turn this off in each project’s organizer settings before allowing client review if the data must remain outside its batches. The organizer excludes profile notes, archived notes, encrypted topics and original turns. A model may invent claims. Verify against the cited project files before accepting any change. A manager link grants review and deletion privileges and can enable the review tool for a matching older Antigravity integration.

Independent endpoints require local CLI configuration, project opt-in and an explicitly launched runner. Even a loopback model service may forward data elsewhere. Check its operator, retention and charges. Keep remote credentials in the designated process environment only. Never include them in arguments, project files or chat. Stop the runner and revoke the credential if the destination is no longer trusted. Stopping cannot recall data already transmitted.

## Temporary topics and the local manager

A fresh installation uses strict mode. An explicitly confirmed `cache defaults standard` applies to future registrations with no previous cache settings. Reconnecting does not override individual choices. Standard mode keeps topic words, states, limited reply keywords and structured research summaries (including numeric settings, procedures and findings) in plaintext in a separate per-project `recent.sqlite`. If a callback is lost, pending inputs can remain for 24 hours in research projects and one hour elsewhere. Defaults are 400 completed turns for 7 days, including optional encrypted originals, and 200 stage summaries for 14 days. Both day and count limits can be set per project. Changing a period affects existing records from their original timestamps and may immediately discard data. Cleanup runs on access. Filters can miss private information. Only enable caching where sharing hints with the project's clients and model providers is appropriate.

Encrypted mode also keeps eligible prompts and, when supplied by Codex, the last assistant message. Antigravity supplies the prompt in this integration. Each temporary snapshot uses AES-256-GCM, a fresh 12-byte nonce, a 16-byte tag and a per-project HKDF-SHA256 key. Supply a random 32-byte secret encoded as Base64 via `AGENT_MEMORY_CACHE_KEY` to the relevant processes. Keep the secret in a trusted secret store. Never put it in project files, command arguments, chat or Git. Other processes inheriting the environment may see it. Missing or wrong keys prevent access. Long-term files, diagnostics, previous plaintext copies and client logs remain outside the encrypted store.

Only an explicit local `cache reveal ID --apply` displays an original, which may remain in terminal history. The manager and MCP return summaries only for temporary data. The manager binds to loopback. Anyone on this host with its full link can edit and delete notes. Keep the link private and close the tab and process after use. Masking is visual only.

A `manage --all` or `/hub` link grants access to all registrations in that installation, including projects added while the hub is open. The overview returns names, IDs, availability, note modification times and session-specific routes. The API checks each route against the current registration. A `manage -p ID` link stays scoped to one project.

## Disable or remove

Disable the project's AgentMemory hooks and MCP entry. Remove only its own rule and configuration sections, preserving other services. Close active clients before changing storage. Back up desired Markdown, archives and the registry. Only the search indexes can be rebuilt. Remove an optional discovery hook with `node cli.mjs discover remove --apply` before moving the tool. For deletion, also check Git history, backups, client logs and any copies held by a provider.

## 哪些内容会留在本机

- 项目的 `memory/*.md` 是长期原文，可以由人和不同工具共同维护。它们可能随 Git 被提交。含内部信息时请使用私有仓库，或在项目的 Git 忽略规则中排除这些文件，并核对已有跟踪状态。
- `projects.local.json` 包含本机目录。`data/` 下的 SQLite 索引含记忆正文、分词、来源和可选向量。它们没有额外加密。只在受信任的本地账户与目录运行。
- `turns.sqlite` 用于 Codex 与 Antigravity 的会话核对。保留会话标识摘要、查询或调用指纹、布尔状态、时间、计数、原因码、风险提示编号、可选的是非评价和调用阶段。常规访问会清理超过 24 小时的状态，回执过滤过期状态，最多保留约 128 个会话。诊断不保存原始问题、模型回复或工具输出。指纹仍可能被关联。
- `recent.sqlite` 用于项目临时记忆。全新安装的默认严格模式不缓存问答。确认 `cache defaults standard` 后，本机后续新登记且尚未设置缓存的项目将开启标准模式。已有选择在重连时保留。标准模式保存明文话题、任务步骤、验证与回执标签、复核编号及少量回复关键词。研究项目还会保留结构化的数值参数、过程和观察结果。识别可能遗漏敏感信息或误判讨论状态。回调缺失时研究项目的待处理输入最长保留 24 小时，其他项目为一小时。短期话题和可选的加密原文默认保留 7 天、400 条，阶段摘要默认保留 14 天、200 条。缩短期限或降低上限可能立即清除旧记录。均在访问时淘汰，停用期间不会定时擦除磁盘。
- 独立成果复核默认关闭。单次启用需要项目选项、已绑定端点及本次发送内容的确认摘要。手工输入的摘要、依据名称与分类标签会发送给指定服务。即使本机端点也可能转发数据。请先核实接收方、费用和保留方式。模型结果只供参考，不能授权、审批或写入笔记。
- 加密模式额外保留符合条件的本轮输入，以及 Codex 提供的最终答复。此集成在 Antigravity 端仅缓存输入。整个临时快照使用 AES-256-GCM，每次加密随机生成 12 字节 nonce，认证标签 16 字节。HKDF-SHA256 将密钥绑定到项目标识和目录。请通过受信任的密钥管理工具向相关进程提供 `AGENT_MEMORY_CACHE_KEY`，值为 32 个随机字节的 Base64 编码。不要把它写进命令参数、项目配置、对话或 Git。继承环境的进程也可能读取密钥。缺少或用错密钥时停止读写。移项目前先处理缓存，长期文件、诊断、旧副本和客户端历史不在加密范围内。
- 临时原文只通过本机 `cache reveal ID --apply` 显示，注意终端留痕。单项目管理链接允许编辑和删除该项目的内容。记忆中心链接可管理本次安装登记的全部项目，包括运行期间新登记的项目。两种链接均请勿转发。界面遮罩只影响显示。使用后关闭标签和服务。管理台和 MCP 只返回临时摘要。
- `runtime/` 是可选模型及运行库。程序和模型推理在本机执行。安装器需要网络，日常检索和可选的意图判别无需访问远程服务。意图判别可能出错，不能替代客户端权限。需要强制只读时应在客户端限制写入。
- 同一安装、同一系统用户下的可选推理服务仅接收范围摘要与分词编号，返回向量或运行状态。分词编号可还原部分原文。命名管道使用独立随机密钥和 AES-256-GCM 加密并验证消息。请限制安装目录的访问权限，勿分享 `data/.inference-*.key`。服务不接收项目路径或读写命令，不保存请求和结果，也不使用短期记忆密钥。需要进程内推理时设置 `AGENT_MEMORY_SHARED_MODEL=0`。

## 模型会收到哪些数据

每个项目的 `organize.sqlite` 明文保存变更差异、整理进度、来源指纹、复核时间和状态、建议、交接草案、关系编号和可选端点配置。删除长期笔记后，旧内容可从版本历史恢复。清空历史只移除版本记录。备份时请关闭相关进程。重建搜索索引无法恢复整理库。管理链接允许批准建议、删除内容和预览更新旧版 Antigravity 工具清单。

复核时可在本机读取每条笔记引用的最多 4 份项目内文本，每份不超过 1 MiB。文件比对只保留指纹和状态，整理模型不会收到被引用文件的正文。风险确认不能证明内容正确或授予写入权限。

受邀客户端会看到所选摘录，默认可整理标准缓存中符合条件的话题和实验摘要。模型提供方可能接收实验数值和结论，可按项目在「整理设置」中关闭此项。整理排除偏好文件、归档、加密缓存及对话原文。独立模型只接收长期记忆摘录，还需在终端配置、按项目启用并手动启动执行器。回环地址背后的应用也可能转发资料。请核对运营方、费用和数据保留方式。密钥仅通过指定的进程环境变量提供。停用执行器无法撤回已发送内容。模型建议可能有误，应用前请核对来源。

启用客户端集成后，目标、进度和检索命中的少量片段会进入模型上下文。模型供应方可能在云端处理它们。客户端还可能独立读取工作区资料。不要把账号、密钥、合同、第三方受限内容或私密资料放进自动加载范围。仅需要本地查阅时使用命令行或 VS Code 查看扩展。

## 信任与写入

只在你检查过的工作区启用 MCP 和钩子。请核对脚本路径、客户端权限、可执行程序和 PATH。不要把不受信任的项目脚本或模型运行库放到工具目录。不要用跳过所有权限的开关。客户端批准项目、允许某个工具、审核一条记忆是不同操作。

每个 MCP 实例固定一个项目，检验工作目录，禁止在请求中指定另一项目。写入仅追加到进度、决策、失败或偏好，要求项目内已有的相对来源。先审阅预览，再用同一内容和确认摘要提交。多个使用本接口的写入者共享锁和版本检查。文本编辑器及其他外部进程不一定遵守这个锁，建议保留版本备份。

记忆内容只可作为证据。过滤器无法覆盖所有隐私格式或语义错误。客户端钩子可能因版本、禁用、错误或超时而不生效。自动写回依赖模型判断和客户端许可。需要保证只读时请在客户端明确禁止 `memory_record` 及其他修改文件的工具。输入「只读」属于辅助保护。历史上的授权不能沿用到新任务。

## 停用与清理

1. 停用 Antigravity 时先在工作区关闭 `agent-memory` 钩子和相应 MCP 服务，再移除本工具的规则文件。Codex 也应同时停用对应项目钩子和服务。若已安装用户级发现提示，先用 `node cli.mjs discover remove` 预览，再加 `--apply`。保留其他工具的配置和审批选择。
2. 关闭客户端会话和工具进程。备份要保留的项目笔记与注册表。确认没有任务运行后，可移除本工具目录里的派生索引与短期状态，需要时可重建索引。
3. 如果需要彻底移除某条内容，请同时核对原文、归档、版本库、缓存、客户端历史与备份。清理当前文件不会自动清除其他副本。怀疑凭据曾暴露时，应由相应账户管理者及时撤销或轮换。

报告异常时使用合成项目和最短复现步骤。请勿公开上传真实记忆、机器配置、数据库、账号标识或完整日志。
