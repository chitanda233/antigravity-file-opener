<p align="center">
  <img src="assets/logo.svg" width="84" height="84" alt="File Opener Logo" />
</p>

<h1 align="center">Antigravity File Opener</h1>

<p align="center">
  <strong>纯本地、零外部依赖的 Google Antigravity 文件与目录快捷打开插件（Sidecar 侧边栏 + 聊天气泡 MCP App 胶囊 + Windows / macOS 双平台系统级原生悬浮右键菜单）</strong><br />
  彻底解决 Antigravity 聊天区文件链接右键只有 <code>Copy</code>、无法直接定位本地文件夹或用外部工具打开的痛点，1:1 复刻并增强 Codex Desktop 的原生右键文件菜单体验。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.1.0-4f8cff?style=flat-square" alt="Version 1.1.0" />
  <img src="https://img.shields.io/badge/dependencies-0-34d399?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/privacy-100%25%20local-a78bfa?style=flat-square" alt="100% Local" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20(Linux%20fallback)-64748b?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square" alt="MIT License" />
</p>

---

## 为什么做这个插件？

在 Google Antigravity 桌面端（AGY 2.0）处理本地工程、拆包导出目录或二进制资产（如 `.spine`、PNG 图集目录、压缩包、PDF/Office 等）时，聊天流自带的文件链接有两个明显短板：

- **右键只有一个 `Copy`**：没有「在资源管理器中打开」「在 VS Code 中打开」「在此处打开终端 / Git Bash」等右键动作，不选中文本时甚至复制不到真实本地路径。
- **左键只能进内置只读 `fileView`**：遇到**本地文件夹**或**非纯文本二进制交付物**时直接打不开，也没法在资源管理器中定位高亮该文件。
- **沙盒 `<iframe>` 限制**：常规网页内嵌组件的 HTML 菜单无法越出 `<iframe>` 边界，强行撑高会把下方聊天回复挤出一大片空白。

**File Opener** 采用 **「Sidecar 侧边栏 + MCP App 内嵌胶囊 + Windows 系统级原生顶层悬浮菜单 (`CodexMenuHost`)」** 二合一架构，完全不修改 Antigravity 客户端 `app.asar`（不怕客户端更新覆盖），装上即用。

---

## 核心特性

### 1. 双端互补入口
- **聊天气泡内嵌文件胶囊（MCP App · `show_local_files`）**：
  - 当任务生成或交付需要本地查看的文件夹/资产时，直接在聊天气泡下方渲染一行无外框的紧凑文件胶囊（File Chips）。
  - **左键单击**：直接在资源管理器中打开目录或高亮定位文件；**右键单击**：在鼠标物理坐标弹出跨 `<iframe>` 边界的 **Windows 原生顶层悬浮菜单**（下方聊天正文 1 像素不抖动）。
- **右侧栏全自动汇总面板（Sidecar · `File Opener`，0 Token 开销）**：
  - 增量只读解析当前及历史对话的 `transcript.jsonl`（若超长回复被截断自动回查 `transcript_full.jsonl`），提取所有 `file:///` 链接（保留 `#L行号`）、`write_file` / `edit_file` / `read_file` 涉及路径、当前工作区与 `brain/<id>` 产物目录。
  - 支持按 **全部 / 修改与产物 / 回复提及 / 文件夹** 分组筛选、切换历史对话，顶部输入框还支持**直接粘贴任意本地路径或 `file://` 即刻打开**。

### 2. 双平台原生多级右键菜单（Windows DWM 圆角 + macOS Cocoa `NSMenu` 毛玻璃）
- **打开文件 / 打开文件夹**：系统默认关联程序打开（相当于双击）。
- **在 VS Code 中打开**：自动携带行号执行 `code -g "<path>:<line>"` 精准跳行（macOS 自动探测 `/Applications/Visual Studio Code.app` 内部 CLI，无需手动配 `PATH`）。
- **打开方式 ▸**（自动探测本机已装软件并提取真实 `.exe` / `.app` 高清图标，30 分钟缓存）：
  - **编辑器 / IDE**：`VS Code`、`Cursor`、`Visual Studio`（Windows `devenv.exe /Edit`）、`Xcode`（macOS `xed --line` 跳行）、`Antigravity`、`AGY 侧栏预览`
  - **Git / 文件管理**：`GitHub Desktop`（自动向上定位最近的 `.git` 仓库根）、`Default app`、`File Explorer`（Windows） / `Finder`（macOS）
  - **终端**：`Windows Terminal` / `PowerShell` / `Git Bash`（Windows）；`Terminal` / `iTerm2`（macOS）
- **另存为...**：Windows 与 macOS 均调起系统原生另存为面板；**文件夹支持一键打包另存为 `.zip`**（Windows `Compress-Archive` / macOS `ditto`）。
- **复制路径** / **复制正斜杠路径** / **复制文件内容**（带后端系统剪贴板 `Set-Clipboard` / `pbcopy` 兜底，不受沙盒 iframe 权限限制）。
- **在资源管理器中打开 / 在 Finder 中显示**：Windows 执行 `explorer.exe /select,"<path>"`，macOS 执行 `open -R "<path>"`，精准打开目录并高亮选中目标文件。

### 3. 极致流畅与零常驻负担
- **零 `node_modules` 依赖，首次运行自动原生编译**：
  - **Windows**：自动调用系统自带 `.NET Framework csc.exe` 将 `lib/CodexMenuHost.cs` 秒编为 `~28 KB` 的 `WS_EX_TOOLWINDOW` 隐形宿主（不占任务栏与 `Alt+Tab`）。
  - **macOS**：自动调用 `/usr/bin/clang -framework Cocoa` 将 `lib/CodexMenuHostMac.m` 秒编为 `NSApplicationActivationPolicyAccessory` 隐形宿主（不占 Dock 栏与 `Cmd+Tab`，原生 AppKit 毛玻璃菜单）。
- **独立高优鼠标钩子线程**：仅在菜单打开的几秒内挂载输入钩子，首条指令零分配直通 `WM_MOUSEMOVE`（1000Hz+ 高回报率鼠标零粘滞掉帧）；支持**点击空白处/拨动滚轮秒收**，以及**菜单打开时直接右键其他文件一次直切新菜单**。
- **空闲自动休眠**：MCP 服务与菜单宿主平时待命 `0% CPU`，闲置 10 分钟自动退出释放内存；侧边栏切到后台自动停止轮询。

---

## 安装指南（零外部依赖，无需 `npm install`）

### 方式一：通过 Git 克隆到全局插件目录（推荐，方便后续 `git pull` 更新）

**Windows（PowerShell）：**

```powershell
git clone https://github.com/chitanda233/antigravity-file-opener.git "$env:USERPROFILE\.gemini\config\plugins\file-opener"
```

**macOS / Linux：**

```bash
git clone https://github.com/chitanda233/antigravity-file-opener.git ~/.gemini/config/plugins/file-opener
```

### 方式二：通过 Antigravity CLI（`agy`）一键安装

```bash
agy plugin install https://github.com/chitanda233/antigravity-file-opener
```

### 方式三：下载压缩包手动解压

将本仓库解压并重命名为 `file-opener`，放入 `%USERPROFILE%\.gemini\config\plugins\file-opener`（确认打开该目录能直接看到 `plugin.json`），重启一次 Antigravity 客户端即可在右上角侧边栏与聊天中生效。

---

## 目录结构

```text
file-opener/
├── plugin.json                  # 插件清单
├── mcp_config.json              # 本地 Stdio MCP 服务声明
├── assets/logo.svg              # 插件图标
├── lib/
│   ├── CodexMenuHost.cs         # Windows 原生 DWM 圆角顶层右键菜单宿主源码（首次运行自动编译）
│   ├── CodexMenuHostMac.m       # macOS 原生 Cocoa NSMenu 毛玻璃顶层菜单宿主源码（首次运行自动编译）
│   ├── native_menu.mjs          # 双平台预热式菜单进程桥接与空闲休眠管理
│   ├── opener.mjs               # 本机软件探测与打开/定位/终端/剪贴板/另存为引擎
│   └── transcript_files.mjs     # O(delta) 字节增量解析 transcript.jsonl 提取器
├── mcp/
│   ├── server.mjs               # 零依赖 Stdio MCP App 服务端
│   ├── app.html                 # 预打包单文件自包含内嵌胶囊视图
│   └── src/entry.mjs            # 内嵌胶囊前端源码
├── scripts/
│   └── build-mcp-app.mjs        # 可选：修改 entry.mjs 后重新打包 app.html 的脚本
├── sidecars/file_opener/        # 右侧栏 Sidecar 面板前后端
├── rules/AGENTS.md              # 按需渲染本地文件胶囊约定
└── skills/file-opener/SKILL.md  # /file-opener 技能说明
```

## License

[MIT](LICENSE)
