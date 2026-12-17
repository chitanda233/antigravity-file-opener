# 本地文件与目录快捷打开约定（File Opener）

- 当本轮任务生成、导出、拆包或交付了**需要用户在本地实际查看的文件夹、二进制/媒体资产（如 `.spine`、PNG 图集目录、压缩包、PDF/Office、构建产物目录）**，或用户希望方便地在本地打开目标文件时，调用 `file-opener_opener` MCP 服务的 `show_local_files` 工具，将关键产物目录与文件的绝对路径传入，直接在聊天气泡内嵌渲染支持 Codex 同款右键菜单（在资源管理器中定位、VS Code、Visual Studio、Antigravity、Terminal、Git Bash、另存为、复制路径/内容）的交互卡片。
- 当用户明确要求“帮我打开这个文件夹/文件”“在资源管理器定位 xxx”或“用 VS Code / 终端打开 xxx”时，优先直接调用 `file-opener_opener` 的 `open_local_path` 工具执行打开，无需绕道终端 shell 命令。
- 常规纯文本问答或仅做小幅代码编辑且无需用户打开本地目录时，不必每轮都调用 `show_local_files`（用户随时可在右侧 `File Opener` 侧边栏面板零 Token 查看当前对话的所有文件与目录）。
