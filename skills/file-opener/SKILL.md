---
name: file-opener
description: Open the local File Opener side panel or render an inline interactive file/folder opener card with a Codex-style right-click context menu (Reveal in File Explorer, Open File, VS Code, Visual Studio, Antigravity, GitHub Desktop, Terminal, Git Bash, Save As, Copy Path/Content).
---

# File Opener

File Opener provides two complementary ways to open local files and directories from Antigravity with a full Codex-style right-click menu:

1. **Sidecar Aux Pane (`File Opener`)** — Zero-token, live incremental panel that automatically extracts every `file:///` link, modified/read file, brain artifact, and parent directory from `transcript.jsonl`.
2. **Inline Chat Card (`show_local_files` MCP App)** — Interactive file/folder card rendered directly inside the chat bubble via the `file-opener_opener` MCP server.

## Open the Side Panel

When the plugin is enabled and running, emit the sidecar pill link so the user can toggle the panel in one click:

```markdown
[File Opener](sidecar://file-opener/file_opener/)
```

## Render an Inline File Opener Card in Chat

Call `show_local_files` on MCP server `file-opener_opener` with `paths` (array of absolute file or folder paths) and an optional `title`.

## Manage the Plugin

To open the plugin settings page in Customizations (to enable, disable, or configure):

```markdown
[File Opener](customization://file-opener)
```
