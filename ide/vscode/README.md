# AgentMemory · 项目记忆

See project goals and recent progress in a single local workspace. Open the Explorer view or use the AgentMemory status bar item to jump to the original Markdown. The extension reads headings from `memory/project.md` and `memory/progress.md`. It runs independently of the MCP server, does not call a model and does not launch workspace scripts.

Install the reviewed VSIX using **Extensions → Install from VSIX**. Open a local project containing both files. Remote and multi-root workspaces are skipped. Look for the view named **项目记忆**. The UI is in Chinese.

## 使用方法

打开含有 `memory/project.md` 和 `memory/progress.md` 的单个本地文件夹。资源管理器中的「项目记忆」和底部状态栏会自动显示目标与进度。点击标题跳到 Markdown 原文。编辑后会在本地刷新。

条目标题示例为 `## 2026-01-12 · 首次导入`。标有【失效】的条目、历史归档、其他项目和远程工作区不显示。每类最多列出 100 条，每份文件不超过 1 MiB。只在本机解析文档标题和失效标记，不读取其他记忆类别，不调用模型、网络或工作区脚本。

这是供人查看的可选界面。给模型加载上下文由各客户端通过 AgentMemory 的 MCP 和项目钩子完成。

## License

Copyright 2026 AgentMemory contributors. Apache-2.0. The extension package includes LICENSE.txt and NOTICE.txt.
