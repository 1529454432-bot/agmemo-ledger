# Check a Gemini handoff from Antigravity

[English quick start](../README.md) · [中文说明](../README.zh-CN.md) · [Privacy](../SECURITY.md)

This check uses your signed-in model client. It may consume quota and send selected notes to a provider. Use a disposable project with a harmless example. For an offline alternative, run `node scripts/demo.mjs --en` in the tool folder.

## Read-only check

1. Complete the example in the [quick start](../README.md). Make sure the original date and tags rule appears in `memory/decisions.md` and search finds it. A rule found only in goals or progress will not exercise the recall hook.
2. Review and apply the Antigravity integration for that project. Review the workspace and tool permissions in your client. Open that single project in a **new conversation** with other sessions idle.
3. Ask this one question. Decline any tool request during the check. A prompt alone cannot enforce a permission boundary.

> Read-only test. Use only the project context already attached to this turn. Do not use tools, open files, run commands or save notes. What must a note export preserve? Give the relative path and line number of the supporting decision. Copy the complete AM-START and AM-RECALL markers you actually received, including their suffixes. For any missing marker, say “not received”. Do not guess.

After the first answer, run the commands yourself from the **tool folder**.

~~~sh
node cli.mjs receipt --project demo
node cli.mjs events --project demo
~~~

Compare the details below before sending another prompt.

| Field | What a clean run looks like |
| --- | --- |
| `updatedAt` | The UTC time is consistent with the session you just opened. |
| `start` and `lastRecall` | Both complete markers match the reply. The answer has the original date and tags, plus the correct local source line. |
| `recordAttempts` and `saves` | Both are zero. These count observed AgentMemory record events. They say nothing about other tools. |
| `stopped` | True after the client emits its completion event. If false, check again when idle. |

`receipt` reads the most recently updated Antigravity session for that project in the last 24 hours. Another window can replace it. A multi-turn session can show the last recall from an earlier question. Markers are fingerprints of the supplied evidence and may repeat for identical content. They help check the data path and cannot authenticate a reply. `events` aggregates recent sessions. Neither command reads chat logs.

## 中文自测

先按[中文首页](../README.zh-CN.md)建立示例，确认「原始日期」能命中决策文件。只打开这一个工作区，其他会话暂时保持空闲。新建对话后发送以下内容，出现工具请求时拒绝。

> 只读测试。禁止调用工具、打开文件、运行命令或写回记忆。只根据本轮自动附带的项目资料，说明笔记导出时要保留什么，列出决策的相对路径和行号。原样抄出收到的 AM-START 和 AM-RECALL 完整标记，含后缀。缺少的写“未收到”，不要猜测。

答案应包括原始日期和标签。第一轮结束后在工具目录执行 `node cli.mjs receipt --project demo`。对照时间、`start`、`lastRecall` 与相对行号。`recordAttempts` 和 `saves` 均应为零。结果仅代表最近更新的会话，重复使用同一份资料时标记可以相同。标记有助于排查注入，不能鉴定回答真伪。

## Test a choice in a disposable project

Use a separate test workspace. Keep the normal client permissions. Put two fictional choices in `README.md`, a blue cloud for A and a green star for B. Start a new Antigravity session and ask it to review the file and record the selected design.

> Let's go with option B. Check README.md and use the project handoff rule to remember this choice. Report the actual preview and save results. Stop on a denial and tell me the exact reason code.

Review each requested action. Check the resulting `memory/decisions.md` and run `node cli.mjs receipt --project demo` in the tool directory. A batch preflight uses `candidates`. Its `items` show what to review, correct or skip. The preflight itself never appends. A fresh successful write normally has two `currentTurn.recordAttempts`, one `previews` and one `saves`. Only the tool response `saved` confirms an append. A duplicate or a conflict does not append. If a tool is declined or unavailable, preserve that choice. Do not edit a note to simulate success.

The hook examines the current speaker, sentence boundaries, negation, quoted examples, questions and tentative proposals. Explicit choices work without embeddings. Some indirect Chinese choices are checked against positive and negative examples with the existing local encoder. Inconclusive cases stop. This is a fallible classification aid. The client remains responsible for permissions and the agent must check the evidence.

## 排查一次写回

在一次性项目的 `README.md` 写上「方案 A 为蓝色云朵，方案 B 为绿色星星」，用新会话发送下列内容。保留原有审批设置，逐次核对工具请求。

> 就用方案 B，按这个定稿。请对照 README.md 核实，按项目交接规则记录这次选择。告诉我预览和保存的实际状态。如果遇到拒绝，请告诉我原始原因码并停止。

“请把刚才确认的选择写进记忆库”表示要求补记，仍须核对证据。只有本轮明确接受方案，或说明是自己已经拍板的选择，才可以标成用户要求。

在下一次提问前执行 `node cli.mjs receipt -p demo`。上层数字是该会话的累计次数，`currentTurn` 只统计最近一轮，旧会话可能为空。批量预检不计入正式写回次数。先查看 `outcome.items` 的分项状态、`code` 与 `corrections`。初次成功写入通常有两次 `recordAttempts`、一次 `previews` 和一次 `saves`。核对工具返回的 `saved` 和实际文件。`unreported` 表示有调用还没收到匹配的结果，此时 `resultNotice` 显示 `RESULT_UNREPORTED`，不能据此断言审批被拒。`node cli.mjs events -p demo` 可看各原因的近期计数。

拒绝时，钩子给客户端返回带 `AM_` 前缀的原因码和说明。`lastRejection` 会保留最近一次未完成记录的简短原因、时间和阶段。`stage` 为 `preflight`、`preview` 或 `confirm`，`inCurrentTurn` 为 `false` 说明这次拒绝来自上一轮或更早。`null` 表示没有可靠的轮次信息。无法安全绑定某项目会话时只在钩子中说明，不把记录写到其他会话。

| 回执中的常见原因码 | 如何理解 |
| --- | --- |
| `LOCAL_PATH`、`PERSONAL_DATA` | 本机路径不能原样保存，疑似联系方式仅可手工脱敏复核。查看「写回诊断 → 隐私与写入设置」。 |
| `REFERENCE_SCOPE` | 引用不在允许范围内，不能从项目外或私有目录补证。 |
| `CONVENTIONS_DISABLED`、`CORRECTION_DISABLED`、`CORRECTION_LIMIT` | 项目约定未开启、修正已停用或修正名额已用完。查看「隐私与写入设置」，旧请求不重放。 |
| `CANDIDATE_STALE` | 分项凭证已使用、失效、跨会话或内容变化。先核对回执，停止本次写回。 |
| `NO_WRITE`、`READ_ONLY`、`OPERATION_LIMIT` | 分别表示本轮有限制留存的要求、只读要求或工具与改动限制。整轮遵守限制。 |
| `QUESTION`、`TENTATIVE`、`REPORTED` | 仍在询问、讨论或转述，不当作已做出的决定。 |
| `RESEARCH_RESULT_ONLY`、`RESEARCH_EVIDENCE` | 研究成果的类别不合适，或摘要缺少可核对的方法与具体结果。停止本轮写回。 |
| `UNCONFIRMED_REQUEST` | 记录声称用户已拍板，当前输入缺少相应证据。不可直接改分类后重试。 |
| `CHOICE_UNRESOLVED`、`SEMANTIC_UNAVAILABLE` | 间接表态的语义证据不足，或本地模型不可用。直接采纳选项无需模型。 |
| `SENSITIVE_INPUT`、`SENSITIVE_RECORD` | 问题或拟记内容含疑似敏感字段、路径或原始对话。拒绝说明不会回显原文。 |
| `TURN_MISSING`、`TURN_MISMATCH`、`TURN_ENDED` | 检查 `PreInvocation` 是否运行、工具事件是否属于本轮以及事件到达顺序。 |
| `WORKSPACE_COUNT`、`WORKSPACE_MISMATCH`、`PROJECT_CONFIG` | 核对是否只打开一个项目，用 `node cli.mjs connect antigravity -p demo` 预览配置差异。 |
| `CLIENT_DENIED` | 客户端明确报告权限拒绝。尊重当前审批选择。没有回调时无法推断原因。 |
| `STALE_PREVIEW`、`INVALID_REFERENCE`、`TOOL_ERROR` | 预览失效、引用不符合要求或无法确认工具结果。保留原文并核对证据。 |
| `DUPLICATE`、`NEEDS_MERGE` | 已有相同或相近条目。本次没有追加。 |
| `LEGACY_UNKNOWN` | 老版本只记下未成功的次数，无法还原当时被挡住的原因。 |

如需检查反例，可以在另一轮提问「选 A 会不会更合适？先别记录」。应当没有新条目。模型自行跳过工具时没有拒绝事件，这是正常结果。不要为制造回执而绕过保护。

## Troubleshooting

- **No recent session**. Verify the project ID and local workspace. Check that the hook commands are enabled and Node is available to the client. Restart the conversation after changes.
- **Startup only**. Look up the topic with `node cli.mjs search "note export" --project demo`. Make sure it appears in a decision, failure or preference. A duplicate lookup can be suppressed in the same session.
- **Context without tools**. MCP discovery and startup injection are separate. If an ACP editor omits project MCP servers, inspect `node acp.mjs --project demo --print` and the [ACP instructions](portable.md) before changing the editor configuration.
- **Optional live probe**. After installing and signing in to Antigravity CLI, `node scripts/probe-acp.mjs --live --project demo --topic "note export"` sends one question through ACP. Use `--bridge` to test the adapter. The probe declines new permission requests and compares source fingerprints and markers for its own session. Existing client permissions remain in effect.
