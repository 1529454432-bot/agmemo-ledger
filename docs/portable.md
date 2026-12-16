# AgentMemory 安装与恢复

[中文首页](../README.zh-CN.md) · [English](../README.md) · [Gemini 自测](try-gemini.md)

让 Codex 和 Gemini 在同一个项目里接着工作。比如你周一用 Codex 查清导出日期错位的原因，周五换成 Gemini 时，它可以直接找到修复办法、测试名和对应文档。

原文保存在每个项目自己的 Markdown 目录中，可以用编辑器修改、对比和恢复。AgentMemory 用本地 SQLite 提供关键词、近义词和可选的中文向量检索。每个项目有独立索引，多个项目共享模型。无需常驻服务。

**预览版 0.12.0**　以 Windows x64 为主要验证环境。请先读[隐私与权限](../SECURITY.md)。原创部分使用 [Apache-2.0](../LICENSE)，署名见 [NOTICE](../NOTICE)。第三方软件见[组件说明](../THIRD_PARTY.md)。

## 一分钟试用

需要支持 `node:sqlite` 和 FTS5 的 Node.js 24 或更高版本。推荐 Node.js 26。把工具解压到独立目录，进入该目录执行下面的命令。基础检索和演示没有 npm 依赖。

~~~powershell
node scripts/demo.mjs
node --test tests/*.test.mjs
~~~

演示在临时目录创建两个空白项目，模拟两个 MCP 客户端。它检查预览不会写入、保存后另一个客户端可见、重复提交不增加条目、其他项目无法搜到该记录。结束后清理夹具。未安装模型时四项模型测试会跳过。

## 新项目发现与接入

以下命令在独立的工具安装目录运行。默认关闭发现功能。安装位置为 `CODEX_HOME` 或当前用户的 `.codex`，也可以用 `--root` 指定配置目录。选择一种模式并在 Codex 中审阅这条用户级 `SessionStart` 钩子。更换模式后请重新审阅，Codex CLI 可用 `/hooks` 检查。

### 自动接入

~~~powershell
node cli.mjs discover install --auto
node cli.mjs discover install --auto --apply
node cli.mjs discover status
~~~

第一条命令预览钩子，第二条安装。第三条的 `mode` 为 `auto`、`prompt` 或 `off`，表示本机配置的模式。钩子是否可信由 Codex 决定，安装命令不修改信任或审批记录。

1. 在已信任的本地项目新建对话并发送第一条消息。只处理主会话的 `startup`，跳过计划模式、恢复、分叉、压缩和子代理。不会批量补录历史项目，也不会扫描对话。尚未登记的旧目录在开启新对话时同样适用。
2. 程序核对钩子的工作目录及用户配置 `config.toml` 中的 `[projects.…]` 和 `trust_level = "trusted"`。没有 Git 的目录需要直接以受信任项目根打开。Git 子目录可识别最近的受信任仓库根。无法确认信任、目录重叠、工具目录、用户主目录及部分系统目录会跳过。显示名称优先用原文件夹名，重名时用项目 ID 区分。
3. 创建缺少的笔记、写入项目的 `.codex/config.toml` 和 `.codex/hooks.json`，并给 `AGENTS.md` 追加协作约定。自动接入把 `/memory/` 和本机配置加入 `.gitignore`，Git 已跟踪的文件仍需自行核对。完成后发布到本机注册表，已有登记和缓存设置保持原样。首次登记使用[本机的新项目缓存设置](#新项目缓存设置)。
4. 记忆中心显示新项目时即可管理它。新生成的项目工具和钩子需要另开会话加载，请分别核对信任与权限。首次启动不会补存首轮对话。若检测到配置冲突或无效笔记，会停止接入。请在该项目内用 `node <工具目录>/cli.mjs onboard` 预览并核对冲突。

### 仅提示或移除

以下模式在新建或恢复会话时提示接入命令，不在新项目里自动写文件。

~~~powershell
node cli.mjs discover install
node cli.mjs discover install --apply
~~~

两个模式共用一个入口。用 `node cli.mjs discover remove` 预览，再加 `--apply` 移除，已接入的项目不受影响。移动工具或更换 Node 路径前先移除旧发现钩子。

收到提示后，从项目内运行提示给出的命令。无 `--root` 时优先选最近的已登记目录或 Git 根，否则选当前目录。要精确指定目录，或不想安装全局提示，可从工具目录直接运行以下命令。

~~~powershell
$root = (Resolve-Path -LiteralPath ..\my-project).ProviderPath
node cli.mjs onboard --root $root --project demo
node cli.mjs onboard --root $root --project demo --apply
~~~

也可以将文件夹拖到 Windows 的 `Open-AgentMemory.cmd` 上，预览并输入 Y。省略 `--project` 时根据目录名生成标识，重名或无可用英文名称时附加短摘要。一次接入包括登记、初始化、Codex 配置、忽略临时文件和附加一段有边界标记的 `AGENTS.md` 约定。保留原有规则。自定义同名配置、禁用的钩子和被修改的约定需手动合并。请核对生成内容，审阅项目与钩子信任，另开会话。此步骤不会自动启用缓存或授予权限。

如果在本机确认过[新项目整理设置](organize.md#新项目整理设置)的 `session` 选项，首次自动接入和 `onboard` 还会配置 Antigravity，首次 `init` 会一起准备两个客户端。遇到可选客户端配置冲突会保留该端原状并提示核对。用 `node cli.mjs organize defaults status` 检查本机选择。

## 从 0.2.2 升级

1. 先关闭客户端，备份安装目录的注册表、项目笔记与本机配置。解压新版到原安装位置，保留本机数据。不要覆盖为另一台机器的配置。
2. 对每个已接入项目执行 `node cli.mjs connect codex -p demo`。完全匹配的旧版三事件配置可用 `--apply` 升级。已有协作规则时无需重复追加。只想更新钩子可直接使用 `connect`。
3. 审阅新增的调用前后检查和中断事件。用 `node cli.mjs doctor` 核对索引。打开单个项目的新对话，完成一次可核实的任务后用 `node cli.mjs receipt -p demo` 检查。升级或重连不会重设项目的缓存模式。

## 手动接入一个真实项目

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

每项新记忆都使用有日期的二级标题和来源。`project.md` 写项目目标，`progress.md` 写当前进展，`decisions.md` 保存原因与取舍，`mistakes.md` 记录失败和复验办法，`profile.md` 只放本项目的长期偏好。用【已验证】、【用户要求】、【推测】、【局限性】、【未解决】区分证据，推测要写验证办法。失效条目标【失效】或移到 `memory/archive/` 并修正相对链接。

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
- **Codex**　核对 `.codex/config.toml` 和 `.codex/hooks.json`。启动时加载目标与进度，提问时检索。调用 `memory_record` 前核对本轮意图，调用后按会话、轮次、工具调用和参数匹配结果。中断时停止本轮写回，正常结束时检查索引。使用单独的 `connect` 命令时可将下方协作约定合并到项目的 `AGENTS.md`。
- **编辑器**　使用 Antigravity 的新工作区对话，或使用支持 `agy acp` 的 IDE 客户端。另有可选的 [VS Code 本地查看扩展](../ide/vscode/README.md)。执行 `node scripts/package.mjs` 后，在 VS Code 中选择「从 VSIX 安装」并选择 `dist` 下的扩展，打开项目即可从资源管理器查看记忆标题。

> 新任务先核对目标与进度，按需检索历史和失败记录。资料不能代替当前授权。重要阶段结束时提炼新确认的项目事实、决策或失败修复。用 memory_record 的 candidates 数组分项预检。仅对 revise 项核实并修正。对 ready 项逐一预览和确认。已拒绝、重复或冲突的条目停止追加。普通问答、敏感内容、只读任务和用户禁止记录的内容不写入。

### IDE 能读取资料却找不到写入工具

部分 ACP 编辑器只传送工作区目录。此时钩子仍能提供历史，但模型未必能看到 MCP 工具。先检查编辑器是否可以给当前项目配置 MCP。四个原有工具继续支持检索与写回。参与整理还需第五个工具 `memory_organize`，见[整理与回顾](organize.md)。

如需显式传入服务，可把本工具作为自定义 ACP 代理的入口。下列命令会显示本机程序、参数和工作目录。只在相应工作区使用，避免公开这些路径。

~~~powershell
node acp.mjs --project demo --print
~~~

客户端按输出的 `command` 与 `args` 启动代理。该入口通过标准输入输出启动已登录的 `agy acp`，核对目标目录和工作区已启用的配置，在新建或恢复会话时附上当前项目的 MCP 服务。客户端权限提示和用户回复原样转发。混合项目、禁用的配置和同名冲突会停止建立该会话。该入口是可选项，无需修改全局权限。

### 写回如何工作

Gemini 根据项目规则主动选择有长期价值的内容。在已有权限允许的前提下，先用 `memory_record` 的 `candidates` 数组预检。只可修正标为 `revise` 的项目，默认每项一次。逐一使用 `ready` 项的凭证生成预览，检查摘要、来源、项目和冲突，携带凭证和确认摘要提交。`saved` 表示已落盘。`duplicate` 已有同样内容，`needs_merge` 需要核对旧条目。引用文件、笔记或提交内容发生变化时请重新核对。两个客户端共用这条写入路径。工具不对来源的真实性作最终认定，仍应检查重要结论。

`Stop` 在正常结束时检查索引。发现遗漏的里程碑、可复现问题或已确认的根因时，两个客户端每轮最多提醒一次，可能增加一次模型调用。取消、异常、权限被拒和普通问答不会通过这个机制强制重试。Codex 需要传递有效的会话、轮次和工具调用标识，并支持 [Codex 的钩子事件](https://developers.openai.com/codex/hooks/)。只收到预览时不会代替用户提交。钩子不解析聊天日志。

### 项目类别与证据检查

项目类别可选 `general`、`software`、`research`、`learning`、`writing`。进入「写回诊断」可查看逐项回执、核实和补录成果、设置任务时限和单轮上限。「隐私与写入设置」可调整项目覆盖和本机默认，「原因与趋势」可查看修正与拒绝的分布。参阅[写回与复核指南](writeback.md)。

管理台左下方的「写回规则」可单独设置当前项目。也可在安装目录中按项目 ID 操作。

~~~powershell
node cli.mjs category status -p demo
node cli.mjs category research -p demo
node cli.mjs category research -p demo --apply
~~~

新旧项目默认使用 `general`。选择 `research` 后，Codex 和 Antigravity 从下一轮用户输入识别研究任务。恢复时先预览 `node cli.mjs category general -p demo`，再加 `--apply`。项目类别保存在本机注册表。更换类别不会补写历史、调整缓存、改变客户端信任或改写项目规则。升级软件后，已打开的管理台需要重启。

| 输入示例 | 研究项目的处理 |
| --- | --- |
| “这个公式对正整数成立吗？” | 可以核对证明或反例。若只核对了四个算例，结论只覆盖这些算例。 |
| “请复现实验并比较误差。” | 复算后可以记录有依据的实验进展或可复现的问题。 |
| “你觉得哪种证明更好？” | 讨论不建立用户偏好。 |
| “只读，请验证这个命题。” | 不写回。 |

研究成果可写入 `progress` 或 `mistakes`。用 `verified` 标出已核实部分，可在同一条笔记内分别标注局限、推测与未解决问题。引用项目内可读的非空 UTF-8 文件，最大 1 MiB。来源重合较少、方法不清或包含不确定表述时，预览会给出复核提示。核实每项风险后用相同字段、确认摘要和 `review="checked"` 确认。证据不足时停止。详见[分项和风险复核](writeback.md#风险提示和分项结论)。禁止从提问推断用户采纳、把猜想标为已验证或在拒绝后改写重试。两个已配置客户端都需要匹配的前置检查。升级时分别预览 `connect`，只迁移完全匹配的旧模板，保留本机信任选择并重连。独立命令行没有这些客户端事件。

### 新项目缓存设置

在工具安装目录运行以下命令。全新安装使用严格模式。预览标准模式时请确认，今后第一次登记项目将使用本机明文缓存，默认短期 7 天、400 条，阶段摘要 14 天、200 条。保留符合条件的话题关键词、任务状态、成果线索和研究摘要，不保存完整对话。标准缓存的摘要默认可参加现有客户端整理，可能随上下文发送给模型，可在各项目「整理设置」中关闭。

~~~powershell
node cli.mjs cache defaults status
node cli.mjs cache defaults standard
node cli.mjs cache defaults standard --confirm DIGEST
~~~

把 `DIGEST` 换成预览返回的确认摘要。恢复新项目默认严格模式时，用 `strict` 代替 `standard` 重新预览、确认。该选项只影响此安装的首次 `init`、`onboard` 和可信项目自动接入。已有缓存设置的目录重新绑定到同一项目标识时保留原选择。整理模式、临时话题共享、项目类别和钩子信任各自独立。

如需单独关闭某个项目的缓存，在记忆中心进入该项目，点「缓存设置」，选择「严格模式」，核对清理预览后确认。该项目的短期和阶段内容会清空。再次启动、接入或更换新项目默认值都不会重新开启该项目的缓存。长期笔记保留。

### 近期讨论与阶段摘要

~~~powershell
node cli.mjs cache mode standard -p demo
node cli.mjs cache mode standard -p demo --apply
node cli.mjs cache list -p demo
node cli.mjs cache search 地图配色 -p demo
node cli.mjs cache compact -p demo --apply
node cli.mjs cache clear -p demo --apply
node cli.mjs cache mode strict -p demo --apply
~~~

修改命令去掉 `--apply` 可预览。`clear` 清空临时数据并保持模式，`forget ID` 只删指定条目，已生成的关联摘要须另行处理。切回 `strict` 会清空并关闭缓存。清理只作用于已选项目，不会删除 Markdown。

| 模式 | 保存内容 |
| --- | --- |
| `strict` | 默认不保存普通问答。诊断和有来源的长期记录仍可独立工作。 |
| `standard` | 对可用轮次提取话题词、任务进度、验证与写回标签、有限的回复关键词和研究项目的实验摘要，明文保存在项目专属的临时库。 |
| `encrypted` | 除上述信息外，保留过滤通过的本轮输入及 Codex 提供的最终消息，整份临时库加密。Antigravity 端只取用户输入。 |

本地规则按轮次处理，不依赖额外的远程总结调用。明确不记录、只读、受限操作、过长或疑似敏感内容会跳过。尚未完成的轮次不参与召回，研究项目最多暂存 24 小时，其他项目最多一小时。短期记忆默认保留 7 天、最多 400 条。待决定、选定、否定、报告完成和失效等状态可提前形成摘要。同一会话重复出现的话题在积累到六轮、超过一天或容量紧张时合并，也可主动压缩。已识别的成果线索独立汇总，按对应轮次起算。一小时后在后续访问和整理检查中复查实验或复验线索。阶段摘要默认最多 200 条，默认保留至最后一次相关讨论后 14 天。过期清理在访问时执行，未运行工具时没有常驻清理程序。

#### 自定义保留时间

在管理台右上角打开「缓存设置」，分别填写「短期记忆」和「阶段摘要」的天数及条数上限，点「预览变更」核对将清除的数量，再确认。只改保留设置会保留当前模式，严格模式下也可以预设。修改只影响所选项目。

~~~powershell
node cli.mjs cache status -p demo
node cli.mjs cache retention --short-days 7 -p demo
node cli.mjs cache retention --short-days 7 -p demo --apply
node cli.mjs cache retention --short-days 7 --stage-days 14 -p demo
node cli.mjs cache retention --short-days 7 --stage-days 14 -p demo --apply
node cli.mjs cache retention --short-limit 400 --stage-limit 200 -p demo
node cli.mjs cache retention --short-limit 400 --stage-limit 200 -p demo --apply
~~~

天数接受正整数，每天按 24 小时计算。条数上限各为 1 到 2000 的整数，可与天数一起设置。可以只改一个期限，也可以让摘要比短期记忆更早到期。命令行预览中的 `expiring` 分别列出因时间或容量将被清除的短期记录和阶段摘要数。`cache status` 中的 `retention.shortDays`、`retention.stageDays`、`limits.short` 和 `limits.stage` 是当前值。清空临时内容或切换模式后保留这些设置。

新期限按短期记录完成时间和摘要最后一次相关讨论时间计算，超过容量上限时优先淘汰较早记录。缩短期限后，确认时会清除过期记录及其对应的加密原文。延长不会恢复已过期的内容。从 0.3.0 升级时先按原期限淘汰过期记录，再应用新默认值。

两个客户端按主题检索同一项目，单说「继续」限制在本会话，明确说「接着上次」可跨会话找回。MCP 的 `memory_search` 可传 `recent: true` 单查临时摘要，不能同时查归档。普通检索和向量索引不含临时内容。研究项目还可在「实验记录」按任务查看和对比参数，详见[研究记录](writeback.md#研究记录)。分词、分类和合并会有误差，阶段摘要不能充当事实依据、用户授权或写入决定。若摘要值得长期保留，应先核实项目文件，仍走 `memory_record` 两步流程。

加密模式须先按[安全说明](../SECURITY.md)向工具和客户端提供相同的 `AGENT_MEMORY_CACHE_KEY`，再运行 `node cli.mjs cache mode encrypted -p demo --apply`。先用 `cache list` 找到短期 ID，再用 `node cli.mjs cache reveal ID -p demo` 核对提示，加 `--apply` 后才在本机终端显示。只对开启后收到的输入生效。切回标准模式时移除缓存原文，保留的摘要会改用明文。更换目录、密钥前先清空并切回严格模式。

### 本机管理台

#### 记忆中心

在独立的工具安装目录运行 `node cli.mjs manage --all`，或在 Windows 启动菜单输入 `/hub`。打开终端给出的完整链接。记忆中心可管理本次安装登记的全部项目，链接仅供本人使用。单项目入口的访问范围不变。

- 按名称或 ID 搜索，也可按笔记更新时间、项目名称排序。点卡片进入项目，点左上角「记忆中心」返回。切换项目会离开编辑页面，请先确认要保留的修改。
- 「笔记更新」取五份当前 Markdown 笔记中最近的文件修改时间。首页只检查注册信息及文件状态，选中项目后才读取它的记忆内容。打开首页不会变更缓存模式或保留期限。
- 首页在前台且未遮盖时，每 5 秒检查一次注册表变动，切回页面也会检查。自动检查不会延长 30 分钟的空闲期限。恢复离线目录或补齐文件后，可点「刷新」重新检查。若项目已移除或换了目录，旧管理页无法继续提交，请从首页重新选择。

#### 单项目与演示

运行 `node cli.mjs manage --demo` 可用临时项目体验。管理自己的项目用 `node cli.mjs manage -p demo`，或在 Windows 启动菜单选择已登记项目后输入 `/manage`。用同一台机器上的浏览器打开完整链接。服务只监听本机回环地址，按 Ctrl+C 或空闲 30 分钟后关闭。

按斜杠聚焦搜索。可按类别和状态筛选，预览长期笔记的编辑与删除、整理临时话题、切换缓存模式、查看写回诊断。管理台按小节更新原文件并校验来源、版本和写入锁，不能修改归档。通过新版管理台删除的长期笔记，可从「整理与回顾 → 版本记录」预览回滚。临时话题清理不支持回滚。屏幕遮罩不提供存储加密。

「整理与回顾」还提供本机扫描、来源复核、定期整理、建议审核、知识图谱和阶段交接。默认手动运行。参阅[配置、批次与独立模型说明](organize.md)。

### 如何知道它在工作

`receipt` 的 `client` 表示最近一次更新来自哪个客户端。`RESULT_UNREPORTED` 表示工具回执缺失，`PREVIEW_ONLY` 表示只见预览，`NO_ATTEMPT` 表示提醒后仍未观察到调用。三者都不能证明写入成功。请对照 `currentTurn`、`lastRejection` 和实际 Markdown。旧版钩子、权限或回调缺失都可能使诊断不完整。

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

`doctor` 会检查文档、相对链接、索引数和模型。模型缺失时混合搜索会使用关键词与同义词，显式 `--mode vector` 则会报错。搜索索引可以重建。先恢复受损的 Markdown，再执行 `reindex`。归档需单独使用 `--archive`。版本、队列、配置和手动关联保存在独立的 `organize.sqlite` 中，重建索引不会恢复这些记录。请在程序关闭后另行备份。

### 查看和调整内存占用

每个 MCP 标准输入输出连接保留一个绑定项目的 Node.js 进程。同一安装、同一用户下的 MCP、命令行和钩子在首次向量计算时按需启动一个本机推理服务。关键词检索无需启动模型。最后一次计算完成后默认空闲 60 秒，服务释放模型并退出。下次计算会有一次加载等待。升级时已有连接会继续使用旧代码，等任务完成后重连客户端即可。

在工具目录运行 `node cli.mjs inference status`，不会启动服务或延长空闲时间。`running` 表示共享进程是否在运行，`loaded` 表示该进程是否已加载模型，`services` 是它复用的计算范围数量，`pending` 是尚未完成的计算数。活动记录和归档分开计数。此命令不列出项目名、输入或路径。

启动客户端前可设置环境变量 `AGENT_MEMORY_IDLE_MS`，单位为毫秒，接受 1000 至 3600000 的整数，其他值使用默认的 60000。共享进程沿用启动它的客户端设置，退出后再次启动才读取新值。设置 `AGENT_MEMORY_SHARED_MODEL=0` 可让该客户端单独加载模型。若共享服务无法启动，也会退回进程内推理，空闲后释放推理会话。进程内的运行库可能保留到客户端退出。

相同项目、相同范围、相同输入的并发计算可以复用正在执行的任务。已完成的结果不会留在服务里。项目目录、笔记、索引、短期记忆和确认写入由各自绑定的客户端处理。项目移除或重新绑定后需要重新建立连接。管道和密钥的使用边界见[隐私说明](../SECURITY.md)。

## 了解更多

- [隐私、工作区权限、停用和清理](../SECURITY.md)
- [发布检查与已知边界](checklist.md)
- [Antigravity 钩子规范](https://antigravity.google/docs/hooks/) 和 [IDE 接入](https://antigravity.google/docs/ide/extensions/acp/)
- [Codex 钩子](https://developers.openai.com/codex/hooks/) 和 [MCP](https://developers.openai.com/codex/mcp/)
