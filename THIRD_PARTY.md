# Third-party components · 第三方组件

The original code is available under [Apache-2.0](LICENSE). Node.js is provided by the user. Core commands use its built-in modules. The ZIP and VSIX exclude client applications, model weights, native libraries and development dependencies. Installing the optional Windows model downloads separate components from Hugging Face and the npm registry. Review their licenses before redistributing any of them.

下列组件与本工具的原创代码分别管理。请勿公开本机 runtime、项目资料或含目录信息的注册表。

| 组件 | 版本或固定来源 | 用途 |
| --- | --- | --- |
| [Node.js](https://nodejs.org/) | 24 或更高版本 | JavaScript、node:sqlite、FTS5 与中文分词 |
| [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) | [Xenova 的 ONNX 转换](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781) | 中文语义检索。使用量化模型及其词表 |
| [onnxruntime-node](https://www.npmjs.com/package/onnxruntime-node/v/1.31.1) 与 [onnxruntime-common](https://www.npmjs.com/package/onnxruntime-common/v/1.31.1) | 1.31.1 | 仅提取 Windows x64 CPU 运行所需的模块、绑定和动态库 |
| [Codex](https://developers.openai.com/codex/) | 单独安装 | 可选的 MCP 与钩子客户端 |
| [Antigravity](https://antigravity.google/docs/hooks/) 与 [VS Code](https://code.visualstudio.com/) | 单独安装 | 可选的客户端或扩展宿主 |
| [sharp](https://github.com/lovell/sharp) | 0.35.6，仅制作演示图时使用 | 发布包已经包含 GIF，使用、测试与打包均无需安装此模块 |

安装器核对模型与词表 SHA-256、两个 npm 压缩包 SHA-512。启动本地推理前再次核对模型、词表和两个原生二进制文件。校验值见 [安装器](scripts/runtime.ps1) 和 [模型加载器](lib/embed.mjs)。

模型说明页及 ONNX Runtime 软件包标明 MIT。可查阅 [ONNX Runtime 许可](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) 与 [第三方声明](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt)。运行时按 [ONNX Runtime 隐私说明](https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md) 在加载库之前设置进程变量 `ORT_DISABLE_TELEMETRY=1`。程序不启动网络服务器，不为推理下载文件。

协议实现参考 [MCP 初始化与生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)、[工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 和 [Codex 应用服务器](https://developers.openai.com/codex/app-server/)。
