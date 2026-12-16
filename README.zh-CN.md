# Agmemo Ledger

**让 AI 智能体记住项目决策、实验结果和核对依据。**

[English](README.md) · [快速体验](#一分钟看效果) · [完整使用指南](docs/portable.md) · [写回诊断](docs/writeback.md) · [Gemini 自测](docs/try-gemini.md) · [隐私与权限](SECURITY.md) · [参与贡献](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

上个月你在 Antigravity 修好了导出错误，记下了为什么要保留原日期，并附上对应的测试。今天换 Codex 改同一段逻辑，它能查到当初的决定和测试文件。切换到另一个项目，相同的搜索只会查那个项目的资料。

Agmemo Ledger 把决策、研究成果和失败经验保存在各项目自己的 Markdown 文件里。每个项目都有独立、可重建的 SQLite 索引。为兼容已有安装，命令行、启动器和客户端集成仍沿用 **AgentMemory** 名称。

![模拟两个 MCP 客户端依次预览、确认、查回同一条导出规则，再切换项目核验隔离](docs/assets/handoff.gif)

上图来自本地 MCP 实现的离线演示。两个客户端和项目都是模拟的。演示无需账号、联网、模型或 npm 安装。

## 交接时能看到什么

| 本轮工作 | 下次接手时 |
| --- | --- |
| 常温实验通过，低温工况还没测。 | 结论和适用范围一起呈现。上下文放不下时，提示查看完整记录。 |
| 问题已经复现，修复尝试失败。 | 可以单独记录复现条件和依据，保留已查明的事实。 |
| 引用的文件发生变化。 | 下次[来源复核](docs/organize.md#来源复核)时标记为待核对，保留原文。 |

[写回指南](docs/writeback.md)介绍了每条记忆的预览、确认和回执。收到 `saved` 回执表示记录已经写入，结论是否成立仍要核对原始依据。

## 一分钟看效果

使用内置 `node:sqlite` 和 FTS5 的 Node.js 24 或更高版本。主要验证环境为 Windows x64。在解压后的工具目录执行下列命令。

~~~powershell
node scripts/demo.mjs
~~~

演示创建两个临时项目。第一个客户端先预览，确认没有写入后提交。第二个客户端检索到 `memory/decisions.md#L3`，重复提交被拦截。切到另一个项目后查不到这条规则。结束后临时文件自动清理。加 `--en` 查看英文步骤，`--json` 查看结构化结果。

## 试用管理台

用 `node cli.mjs manage --all` 打开**记忆中心**，也可在 Windows 启动菜单输入 `/hub`。搜索项目名称或 ID，点卡片进入该项目的管理台，点左上角「记忆中心」返回。首页在前台时每 5 秒检查一次新登记，切回页面时也会检查。此入口可管理本次安装登记的所有项目，完整链接仅供本人使用。

运行 `node cli.mjs manage --demo`，用本机浏览器打开终端给出的完整链接。演示使用虚构的城市步行地图项目。可以切换短期话题、阶段摘要和长期笔记，试用检索、编辑预览和压缩。按 Ctrl+C 关闭。真实项目用 `node cli.mjs manage -p demo`，也可双击 `Open-AgentMemory.cmd` 选择项目后输入 `/manage`。管理链接含本机操作凭证，请勿分享。

## 定期整理与回滚

打开**记忆中心 → 项目卡片 → 整理与回顾**。用「本机扫描」免费比较长期笔记，或点「加入队列」，在下一轮符合条件的项目任务里邀请当前客户端。要定期整理，进入「整理设置」，选择「现有客户端」并预览确认。缓存保持原设置。

新安装默认手动整理。要让以后新登记的项目使用现有客户端并同时配置 Codex 和 Antigravity，在工具目录运行 `node cli.mjs organize defaults session` 并按[新项目整理设置](docs/organize.md#新项目整理设置)确认。此选择只在首次登记时生效，已有项目仍可单独调整。客户端的信任和权限需要分别审阅。

「待审核」可以并排核对原文、合并重复项或标记替代关系。「知识图谱」显示项目内的关联与决策变化。「阶段交接」可复制有依据的草案。「版本记录」支持预览和回滚新版工具写入的长期笔记。管理台删除后仍会保留可恢复的版本副本，直至清空历史。

独立模型和持续运行默认关闭。详见[整理规则、隐私边界和命令行](docs/organize.md)。

## 让 Codex 发现新项目

在独立的工具安装目录选择一种方式。默认不安装用户级启动钩子。

- **自动接入**　用 `node cli.mjs discover install --auto` 预览，加 `--apply` 安装。在 Codex 审阅并信任该钩子。在已信任的本地项目里开启新对话时，AgentMemory 会登记项目、创建缺少的记忆文件、配置 Codex 并补充 `AGENTS.md` 与 `.gitignore`。首次登记时沿用本机的新项目缓存设置，自动接入还会将 `/memory/` 加入忽略规则。
- **仅提示**　用 `node cli.mjs discover install --apply` 安装提示钩子。审阅后，新建或恢复对话时会提示如何接入，等待你手动执行。

用 `node cli.mjs discover status` 查看配置模式，用 `node cli.mjs discover remove --apply` 移除该入口。更换模式后请重新审阅。项目级钩子和工具权限单独审阅，另开会话加载新配置。详见[接入条件和冲突处理](docs/portable.md)。

Windows 用户也可以直接把项目文件夹拖到 `Open-AgentMemory.cmd` 上，看完文件清单后输入 Y。它会初始化项目、配置 Codex 并将协作约定附加到 `AGENTS.md`。在客户端核对信任和工具权限，再创建新会话。遇到自定义配置冲突，请保留原设置并手动核对。[接入与升级步骤](docs/portable.md)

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

Codex 的 `Interrupt` 钩子使用 3 秒超时。旧项目若提示 `clamping Interrupt hook timeout`，可用上面的 Codex 命令预览，核对后加 `--apply` 升级。工具只会更新完全匹配旧模板的钩子配置。自定义配置请手动核对。

| 入口 | 使用方式 |
| --- | --- |
| Antigravity 与 Gemini | 工作区规则、MCP 和五类事件负责启动、召回和写回复核。可按[只读自测](docs/try-gemini.md)检查。 |
| Codex | 启动和提问时提供背景，写回前后核对轮次和回执，结束时刷新索引并按需提醒一次。使用 `connect` 单独配置时，手动合并[协作约定](docs/portable.md)到 `AGENTS.md`。 |
| 支持 ACP 的编辑器 | 如果已有启动资料却找不到 MCP 工具，可用 `node acp.mjs --project demo --print` 查看可选的项目级启动入口。 |
| VS Code | [只读扩展](ide/vscode/README.md)在人看的资源管理器展示目标和进度。模型的上下文仍由客户端接入。 |

Antigravity 的写回检查会区分当前用户的决定、提问、转述和暂定想法。明确选项无需模型，部分间接的中文表态可用本机向量模型辅助判断。拒绝时会返回原因码。用 `node cli.mjs receipt -p demo` 查看本轮统计和最近一次拒绝，详见[Gemini 写回自测与原因表](docs/try-gemini.md)。

## 检查成果与写回

在**记忆中心 → 项目 → 写回诊断**查看待复核成果和近期回执。一次任务可分别记录进展和已复现的故障。问题、研究追问或“继续”产生了新成果时，先核对项目文件和适用条件。普通解释、推测和没有依据的失败不会自动升级成事实。缺少回调时请先核实实际笔记。

Codex 和 Antigravity 可先用 `memory_record` 的 `candidates` 数组预检最多 8 项。某项未确认是个人偏好时，其他合格成果仍可逐项预览。只有 `revise` 可让当前智能体核对依据后修正，默认每项一次。已拒绝的请求不会自动重试。

遇到 `AM_UNCONFIRMED_REQUEST`，先看原因和涉及的字段。若有「选择适用范围」入口，可选择仅本次、项目约定或本项目个人偏好。「隐私与写入设置」支持本机默认和项目覆盖。「原因与趋势」显示修正、人工介入和正式拒绝的近期统计。

同一份证据可以分项记录实测结果、局限、推测和未解决问题。用词和相关性检查会提示复核。自动召回跳过纯推测，混合记录保留边界。进入「近期回执」可抽评误拦截、漏记和低价值记忆。在「整理与回顾 → 来源复核」查看引用变动和到期提示。

默认每轮最多保存 3 项独立成果。研究项目默认可在同一会话空闲 24 小时，其他项目默认 60 分钟。超时后重新判断任务。点「复核设置」可按项目调整，或指定只人工复核某类成果。单次独立模型复核默认关闭。详见[写回诊断与成果复核](docs/writeback.md)。

从旧版本升级时请分别预览两个客户端的 `connect` 变更、复核新增的项目钩子并重连。已配置的客户端若缺少写回前置检查，服务会拒绝写回。

## 为研究项目选择写回规则

新项目与未设置类别的旧项目都使用通用规则。在管理台左侧打开「写回规则」，选择「研究项目」，预览后确认。命令行可用 `node cli.mjs category research -p demo` 预览，确认后加 `--apply`。用 `category status` 查看，用 `category general` 恢复。类别与临时缓存相互独立。

研究项目会识别“这个命题成立吗？”“请给出一个反例”等任务。有新成果时，先核实项目内依据，再把方法、结论和适用范围写入进展或失败与修复。研究提问本身不能作为用户决定。普通讨论、只读和禁止记录的要求仍按原规则处理。详见[类别与证据检查](docs/portable.md)。

## 要让下次对话接上讨论吗

全新安装采用严格模式。可在安装目录用 `node cli.mjs cache defaults standard` 预览，再加 `--confirm DIGEST` 确认[新项目默认使用标准缓存](docs/portable.md#新项目缓存设置)。`cache defaults status` 可查看当前选择，已登记项目保留各自设置。普通问答不会自动写成长期笔记。可在管理台选择标准模式，或运行以下命令。

~~~powershell
node cli.mjs cache mode standard -p demo --apply
node cli.mjs cache status -p demo
node cli.mjs cache search 地图配色 -p demo
node cli.mjs receipt -p demo
~~~

标准模式在本机提取话题、任务进度、结果线索和有限的回复关键词。简短追问、未完成工作和失败尝试也可保留。短期记忆默认保留 7 天、最多 400 条，阶段摘要默认保留 14 天、最多 200 条。达到上限会淘汰较早记录。标准缓存的临时摘要默认参与[现有客户端整理](docs/organize.md)，可按项目关闭。整理只能提出建议。切换到严格模式会清空临时内容。可选的加密模式会额外保留过滤后的原文，请先读[隐私说明](SECURITY.md)和[缓存操作指南](docs/portable.md)。

在管理台右上角点「缓存设置」，可以按项目分别调整天数和条数上限。也可运行 `node cli.mjs cache retention --short-days 7 --stage-days 14 --short-limit 400 --stage-limit 200 -p demo` 预览，确认后加 `--apply`。仅修改这些设置不会开启缓存。

研究项目可在「实验记录」里按任务回顾参数、过程和观察结果，搜索 `h=0.025` 或选择两组对比。拟用参数、报告值与推测分开显示。请回到项目文件核实结果。详见[研究记录示例与限制](docs/writeback.md#研究记录)。

## 记忆在哪里

![同一项目的两个客户端共用 Markdown 和派生索引。另一个项目有单独的目录、作用域与索引](docs/assets/architecture.svg)

- **项目里有原文。** `project.md` 保存目标，`progress.md` 保存进展，`decisions.md` 保存取舍，`mistakes.md` 保存失败与复验方法，`profile.md` 保存稳定偏好。分类使用【已验证】【用户要求】【推测】【局限性】【未解决】，推测附验证办法。
- **工具里有索引。** 每个项目使用独立的 SQLite 缓存。FTS5 与项目近义词可以离线使用。可选的中文向量模型在项目间共享，当前安装器面向 Windows x64。没有模型时混合检索回退到关键词。原文恢复后用 `node cli.mjs reindex --project demo` 重建索引。
- **模型按需加载。** 同一用户、同一安装下的多个连接复用本机推理服务。最后一次计算结束后默认空闲 60 秒就卸载并退出。用 `node cli.mjs inference status` 查看状态，不会唤醒模型。调整超时和关闭共享的方法见[安装指南](docs/portable.md#语义检索与恢复)。
- **每项写入都要预览和确认。** 预检不写入。客户端使用 `memory_record` 和 `ready` 项凭证预览，再带相同内容、凭证和确认摘要提交。预览提示风险时须逐项核对后附 `review="checked"`，证据不足时停止。`saved` 表示写入成功，`duplicate` 表示已有相同内容，`needs_merge` 需要人工复核。确认摘要用于发现变动，不能判断事实真伪或证明人已审阅。
- **检索可以只在本机运行。** 启用模型后，检索片段可能进入模型提供方的服务。工具不读取聊天日志。长期原文与索引未加密。每个 MCP 进程绑定单个项目，无法通过查询参数切换到另一个项目。

也可以让 AgentMemory 记住自己的开发过程。保留一个独立运行目录，把另一份源码作为普通项目登记。本源码仓库已忽略自己的笔记、客户端配置、模型和缓存。

## 本地构建与验证

~~~powershell
node --test tests/*.test.mjs
node scripts/package.mjs
node scripts/check-release.mjs
~~~

`dist/` 下生成源码 ZIP、可选扩展 VSIX 和 `SHA256SUMS.txt`。校验命令会从空目录安装、复验双项目并重新打包比对。已经提交的独立源码仓库还可加 `--git` 对照 Git 文件清单与提交内容。未装模型时跳过四项依赖模型的测试。

[发布检查表](docs/checklist.md) · [变更记录](CHANGELOG.md) · [第三方组件](THIRD_PARTY.md)

## 许可

原创代码、文档、示例和演示素材使用 [Apache-2.0](LICENSE)，署名为 AgentMemory contributors。详见 [NOTICE](NOTICE)。可选模型和第三方运行库单独获取，适用各自的许可。
