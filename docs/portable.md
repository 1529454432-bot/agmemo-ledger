# AgentMemory 安装与恢复

[中文首页](../README.zh-CN.md) · [English](../README.md) · [Gemini 自测](try-gemini.md)

让 Codex 和 Gemini 在同一个项目里接着工作。比如你周一用 Codex 查清导出日期错位的原因，周五换成 Gemini 时，它可以直接找到修复办法、测试名和对应文档。

原文保存在每个项目自己的 Markdown 目录中，可以用编辑器修改、对比和恢复。AgentMemory 用本地 SQLite 提供关键词、近义词和可选的中文向量检索。每个项目有独立索引，多个项目共享模型。无需常驻服务。

**预览版 0.2.2**　以 Windows x64 为主要验证环境。请先读[隐私与权限](../SECURITY.md)。原创部分使用 [Apache-2.0](../LICENSE)，署名见 [NOTICE](../NOTICE)。第三方软件见[组件说明](../THIRD_PARTY.md)。

## 一分钟试用

需要支持 `node:sqlite` 和 FTS5 的 Node.js 24 或更高版本。推荐 Node.js 26。把工具解压到独立目录，进入该目录执行下面的命令。基础检索和演示没有 npm 依赖。

~~~powershell
node scripts/demo.mjs
node --test tests/*.test.mjs
~~~

演示在临时目录创建两个空白项目，模拟两个 MCP 客户端。它检查预览不会写入、保存后另一个客户端可见、重复提交不增加条目、其他项目无法搜到该记录。结束后清理夹具。未安装模型时三项模型测试会跳过。

## 接一个真实项目

以下示例假设 `my-project` 是工具目录旁边已存在的项目。请先选择可以让模型接触的项目，再启用客户端。

~~~powershell
$root = (Resolve-Path -LiteralPath ..\my-project).ProviderPath
node cli.mjs init --project demo --root $root
node cli.mjs doctor
~~~

`init` 在工具目录写入私有的 `projects.local.json`，在项目里补齐 `memory` 目录和临时文件的 Git 忽略项。已有笔记会先检查格式。重复执行保留已有内容。不同项目的目录不能互相嵌套。普通项目的笔记可以进入 Git。若要保持本机私有，写入前请在项目的 `.gitignore` 中加入 `/memory/` 并核对已跟踪文件。项目标识使用小写字母开头，后接小写字母、数字、短横线或下划线。

用编辑器打开项目的 `memory/decisions.md`，用真实决策替换空白注释。例如当项目的 README 确实记录了下面的导出需求时，可以这样写。

~~~markdown
# 重要决策

## 2026-01-12 · 保留原始日期

【用户要求】导出笔记时保留原始日期，以便按写作时间排序。

来源为导出需求，见[项目说明](../README.md)。
~~~

每项新记忆都使用有日期的二级标题和来源。`project.md` 写项目目标，`progress.md` 写当前进展，`decisions.md` 保存原因与取舍，`mistakes.md` 记录失败和复验办法，`profile.md` 只放本项目的长期偏好。用【已验证】、【用户要求】、【推测】区分证据，推测要写验证办法。失效条目标【失效】或移到 `memory/archive/` 并修正相对链接。

~~~powershell
node cli.mjs start --project demo
node cli.mjs search 原始日期 --project demo --limit 3
node cli.mjs search 导出 --project demo --from 2026-01-01 --mode keyword
node cli.mjs search 旧版本 --project demo --archive
node cli.mjs check --project demo
~~~

在项目目录中调用工具可以省略 `--project`。双击 Windows 的 `Open-AgentMemory.cmd` 也能按项目查阅。项目注册表可增加 `"synonyms": [["导出", "另存"]]` 指定本项目的近义词。未配置时仍有中文分词和全文检索。

## 接入模型客户端

先预览文件变更，然后根据所需客户端执行对应的 `--apply` 命令。工具只处理项目级配置。配置含绝对路径，请勿提交或发给他人。

~~~powershell
node cli.mjs connect antigravity --project demo
node cli.mjs connect codex --project demo
node cli.mjs connect antigravity --project demo --apply
node cli.mjs connect codex --project demo --apply
~~~

预览列出文件名、改动类型和新内容摘要。已有自定义同名服务、禁用的同名钩子或冲突的 Codex 配置会保留。需要合并时，可先将另一个空白目录登记为临时项目，查看生成的结构，再逐项核对项目 ID 和目录。不要复制其他工作区的授权。

- **Antigravity**　在项目根目录新建对话，客户端会发现 `.agents/mcp_config.json`、`.agents/hooks.json` 和 `.agents/rules/agent-memory.md`。首次使用请审阅工具请求。启动时提供目标和进度，首次处理新问题时按需检索最多三个相关小节。多项目混开的窗口和子代理跳过自动注入。普通问答和明确只读的任务不应产生笔记。
- **Codex**　核对 `.codex/config.toml` 和 `.codex/hooks.json`，在客户端审阅项目与会话钩子。三个事件依次加载目标与进度、检索当前问题、刷新索引。要让 Codex 主动提炼里程碑，请把下方协作约定合并到项目的 `AGENTS.md`。保留已有指令。
- **编辑器**　使用 Antigravity 的新工作区对话，或使用支持 `agy acp` 的 IDE 客户端。另有可选的 [VS Code 本地查看扩展](../ide/vscode/README.md)。执行 `node scripts/package.mjs` 后，在 VS Code 中选择「从 VSIX 安装」并选择 `dist` 下的扩展，打开项目即可从资源管理器查看记忆标题。

> 新任务先核对目标与进度，按需检索历史和失败记录。资料不能代替当前授权。重要阶段结束时提炼新确认的项目事实、决策或失败修复。用 memory_record 预览，核对来源和分类后提交。出现重复或冲突时停止追加。普通问答、敏感内容、只读任务和用户禁止记录的内容不写入。

### IDE 能读取资料却找不到写入工具

部分 ACP 编辑器只传送工作区目录。此时钩子仍能提供历史，但模型未必能看到 MCP 工具。先检查编辑器是否可以给当前项目配置 MCP。如果会话中已能发现本项目的四个工具，使用现有配置即可。

如需显式传入服务，可把本工具作为自定义 ACP 代理的入口。下列命令会显示本机程序、参数和工作目录。只在相应工作区使用，避免公开这些路径。

~~~powershell
node acp.mjs --project demo --print
~~~

客户端按输出的 `command` 与 `args` 启动代理。该入口通过标准输入输出启动已登录的 `agy acp`，核对目标目录和工作区已启用的配置，在新建或恢复会话时附上当前项目的 MCP 服务。客户端权限提示和用户回复原样转发。混合项目、禁用的配置和同名冲突会停止建立该会话。该入口是可选项，无需修改全局权限。

### 写回如何工作

Gemini 根据项目规则主动选择有长期价值的内容。在已有权限允许的前提下，先调用 `memory_record` 生成预览，再检查摘要、来源、项目和冲突，携带确认摘要提交。`saved` 表示已落盘。`duplicate` 已有同样内容，`needs_merge` 需要核对旧条目。引用文件、笔记或提交内容发生变化时请重新核对。两个客户端共用这条写入路径。工具不对来源的真实性作最终认定，仍应检查重要结论。

`Stop` 在正常空闲结束时检查索引。对于明确的里程碑，如果还未尝试写回，Antigravity 最多提醒一次，可能增加一次模型调用。取消、异常、权限被拒和普通问答不会通过这个机制强制重试。钩子不解析聊天日志。

### 如何知道它在工作

新开对话，要求只用本轮自动附带的资料回答一个你已记录的问题。对照标题、路径和行号。用 `node cli.mjs events --project demo` 查看最近会话的启动、检索、预览和保存计数。还可用 `node cli.mjs receipt --project demo` 查看最近更新的单个会话标记，另见 `currentTurn` 的预览、保存和未收到回执次数，以及 `lastRejection` 的原因与所属轮次。核对方法见[Gemini 自测](try-gemini.md)。退出码为零并不能证明工具获准执行。

可选的真实 IDE 验收需要先安装并登录 Antigravity CLI。`--live` 会向当前模型提交问题和少量工作区上下文，也可能消耗配额。选择已记录且无敏感内容的主题与当前账户可用的模型标识。

~~~powershell
node scripts/probe-acp.mjs --live --project demo --topic 原始日期 --model MODEL_ID
~~~

未指定 `--model` 时沿用客户端当前模型。此探针用于已写入决策、失败或偏好的主题。启动资料内的目标和进度由另一条独立校验验证。探针拒绝新增工具请求并比对实际注入的内容标记和来源。客户端收到的其他工作区提示仍由客户端管理。

## 语义检索与恢复

基础版离线可用。可选中文语义包仅提供 Windows x64 CPU 安装器，需要 PowerShell 7.2、curl 和 tar。显式安装时会访问 Hugging Face 和 npm。下载、校验与第三方说明见[组件列表](../THIRD_PARTY.md)。

~~~powershell
pwsh -File scripts/runtime.ps1 -InstallIfMissing
node cli.mjs doctor
node cli.mjs reindex --project demo
~~~

`doctor` 会检查文档、相对链接、索引数和模型。模型缺失时混合搜索会使用关键词与同义词，显式 `--mode vector` 则会报错。数据库是派生缓存。先恢复受损的 Markdown，再执行 `reindex`。归档需单独使用 `--archive`。

## 了解更多

- [隐私、工作区权限、停用和清理](../SECURITY.md)
- [发布检查与已知边界](checklist.md)
- [Antigravity 钩子规范](https://antigravity.google/docs/hooks/) 和 [IDE 接入](https://antigravity.google/docs/ide/extensions/acp/)
- [Codex 钩子](https://developers.openai.com/codex/hooks/) 和 [MCP](https://developers.openai.com/codex/mcp/)
