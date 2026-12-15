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

## Troubleshooting

- **No recent session**. Verify the project ID and local workspace. Check that the hook commands are enabled and Node is available to the client. Restart the conversation after changes.
- **Startup only**. Look up the topic with `node cli.mjs search "note export" --project demo`. Make sure it appears in a decision, failure or preference. A duplicate lookup can be suppressed in the same session.
- **Context without tools**. MCP discovery and startup injection are separate. If an ACP editor omits project MCP servers, inspect `node acp.mjs --project demo --print` and the [ACP instructions](portable.md) before changing the editor configuration.
- **Optional live probe**. After installing and signing in to Antigravity CLI, `node scripts/probe-acp.mjs --live --project demo --topic "note export"` sends one question through ACP. Use `--bridge` to test the adapter. The probe declines new permission requests and compares source fingerprints and markers for its own session. Existing client permissions remain in effect.
