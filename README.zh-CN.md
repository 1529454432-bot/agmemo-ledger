# AgentMemory

**在 Codex 和 Gemini 之间切换时，让下一个会话知道这个项目做过什么、为什么，以及去哪里核对。**

[English](README.md) · [完整使用指南](docs/portable.md) · [Gemini 自测](docs/try-gemini.md) · [隐私与权限](SECURITY.md) · [参与贡献](CONTRIBUTING.md)

上个月你和 Gemini 修好了一次导出错误。今天换 Codex 改同一段逻辑时，你想知道当初为什么保留原日期、改坏后该跑哪个测试。把这条决定和来源写进项目的 Markdown，下个会话就能按问题找回对应文件和行号。

![模拟两个 MCP 客户端依次预览、确认、查回同一条导出规则，再切换项目核验隔离](docs/assets/handoff.gif)

上图来自本地 MCP 实现的离线演示。两个客户端和项目都是模拟的。演示无需账号、联网、模型或 npm 安装。

## 一分钟看效果

使用内置 `node:sqlite` 和 FTS5 的 Node.js 24 或更高版本。主要验证环境为 Windows x64。在解压后的工具目录执行下列命令。

~~~powershell
node scripts/demo.mjs
~~~

演示创建两个临时项目。第一个客户端先预览，确认没有写入后提交。第二个客户端检索到 `memory/decisions.md#L3`，重复提交被拦截。切到另一个项目后查不到这条规则。结束后临时文件自动清理。加 `--en` 查看英文步骤，`--json` 查看结构化结果。

## 接入自己的项目

把工具放在独立目录。下面假设旁边已有一个名为 `my-project` 的项目。先用可以公开给所选模型的空白项目练习。

~~~powershell
$root = (Resolve-Path -LiteralPath ..\my-project).ProviderPath
node cli.mjs init --project demo --root $root
node cli.mjs doctor
~~~

`init` 在工具目录生成本机注册表，在项目中新建缺少的 `memory/` 文件，保留已有笔记，并忽略临时文件。**普通项目的 Markdown 默认可以进入 Git。** 需要保密时请先给项目增加 `/memory/` 忽略规则，再检查已经跟踪的文件。

例如项目 README 确实规定了导出规则，可以把下面的内容放到项目的 `memory/decisions.md` 中。

~~~markdown
# 重要决策

## 2026-01-12 · 导出规则

【已验证】导出笔记时附上标签，并保留原始日期。

来源见[导出示例](../README.md)。
~~~

~~~powershell
node cli.mjs check --project demo
node cli.mjs search 原始日期 --project demo --kind decisions
node cli.mjs start --project demo
~~~

`start` 只取目标和当前进度，`search` 用于按需找决策、失败记录或偏好。可以按日期、分类筛选。只有显式传入 `--archive` 才会查历史归档。Windows 上也可以双击 `Open-AgentMemory.cmd`。

## 在两个客户端之间交接

先读[隐私与权限](SECURITY.md)。以下命令仅预览配置改动。按需选择客户端，核对文件清单后在相应命令末尾加 `--apply`。在客户端中审阅生成的命令、项目和工具权限，打开单个项目并新建会话。

~~~powershell
node cli.mjs connect antigravity --project demo
node cli.mjs connect codex --project demo
~~~

| 入口 | 使用方式 |
| --- | --- |
| Antigravity 与 Gemini | 工作区规则、MCP 和五类事件负责启动、召回和写回复核。可按[只读自测](docs/try-gemini.md)检查。 |
| Codex | 三类事件加载目标进度、检索问题、刷新索引。把[协作约定](docs/portable.md)合并进项目已有的 `AGENTS.md`，允许模型按任务主动提炼摘要。 |
| 支持 ACP 的编辑器 | 如果已有启动资料却找不到 MCP 工具，可用 `node acp.mjs --project demo --print` 查看可选的项目级启动入口。 |
| VS Code | [只读扩展](ide/vscode/README.md)在人看的资源管理器展示目标和进度。模型的上下文仍由客户端接入。 |

Antigravity 的写回检查会区分当前用户的决定、提问、转述和暂定想法。明确选项无需模型，部分间接的中文表态可用本机向量模型辅助判断。拒绝时会返回原因码。用 `node cli.mjs receipt -p demo` 查看本轮统计和最近一次拒绝，详见[Gemini 写回自测与原因表](docs/try-gemini.md)。

## 记忆在哪里

![同一项目的两个客户端共用 Markdown 和派生索引。另一个项目有单独的目录、作用域与索引](docs/assets/architecture.svg)

- **项目里有原文。** `project.md` 保存目标，`progress.md` 保存进展，`decisions.md` 保存取舍，`mistakes.md` 保存失败与复验方法，`profile.md` 保存稳定偏好。分类使用【已验证】【用户要求】【推测】，推测附验证办法。
- **工具里有索引。** 每个项目使用独立的 SQLite 缓存。FTS5 与项目近义词可以离线使用。可选的中文向量模型在项目间共享，当前安装器面向 Windows x64。没有模型时混合检索回退到关键词。原文恢复后用 `node cli.mjs reindex --project demo` 重建索引。
- **写入分两次。** 客户端先用 `memory_record` 提交有来源的短摘要，核对预览，再带相同内容和确认摘要提交。`saved` 表示写入成功，`duplicate` 表示已有相同内容，`needs_merge` 需要人工复核。确认摘要用于发现变动，不能判断事实真伪或证明人已审阅。
- **检索可以只在本机运行。** 启用模型后，检索片段可能进入模型提供方的服务。工具不读取聊天日志。本地文件没有额外加密。每个 MCP 进程绑定单个项目，无法通过查询参数切换到另一个项目。

也可以让 AgentMemory 记住自己的开发过程。保留一个独立运行目录，把另一份源码作为普通项目登记。本源码仓库已忽略自己的笔记、客户端配置、模型和缓存。

## 本地构建与验证

~~~powershell
node --test tests/*.test.mjs
node scripts/package.mjs
node scripts/check-release.mjs
~~~

`dist/` 下生成源码 ZIP、可选扩展 VSIX 和 `SHA256SUMS.txt`。校验命令会从空目录安装、复验双项目并重新打包比对。已经提交的独立源码仓库还可加 `--git` 对照 Git 文件清单与提交内容。未装模型时跳过三项依赖模型的测试。

[发布检查表](docs/checklist.md) · [变更记录](CHANGELOG.md) · [第三方组件](THIRD_PARTY.md)

## 许可

原创代码、文档、示例和演示素材使用 [Apache-2.0](LICENSE)，署名为 AgentMemory contributors。详见 [NOTICE](NOTICE)。可选模型和第三方运行库单独获取，适用各自的许可。
