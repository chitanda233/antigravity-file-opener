/**
 * Optional rebuild script for `mcp/app.html` from `mcp/src/entry.mjs`.
 *
 * Note: `mcp/app.html` is pre-bundled and checked into the repository so users
 * can install and run the plugin with ZERO `npm install` or external dependencies.
 * Run this script only when modifying `mcp/src/entry.mjs`:
 *   npm install --no-save @modelcontextprotocol/ext-apps esbuild
 *   node scripts/build-mcp-app.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const entryPath = join(rootDir, 'mcp', 'src', 'entry.mjs');
const outPath = join(rootDir, 'mcp', 'app.html');

const bundle = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
});

const jsCode = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>File Opener</title>
  <style>
    :root {
      --chip-bg: var(--color-background-secondary, rgba(127, 127, 127, 0.08));
      --chip-hover: rgba(127, 127, 127, 0.15);
      --fg: var(--color-text-primary, #1b1e23);
      --fg-muted: var(--color-text-secondary, #646e7a);
      --border: var(--color-border-primary, rgba(127, 127, 127, 0.2));
      --accent: #3b82f6;
      --font: var(--font-sans, "Google Sans Flex", "Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif);
      --mono: "Google Sans Code", "Cascadia Code", Consolas, ui-monospace, monospace;

      --bar-bg: #ffffff;
      --bar-fg: #181a1f;
      --bar-border: rgba(0, 0, 0, 0.13);
      --bar-hover: rgba(37, 99, 235, 0.09);
      --bar-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
    }
    :root[data-theme="dark"] {
      --fg: var(--color-text-primary, #e8ecf2);
      --fg-muted: var(--color-text-secondary, #8c96a6);
      --chip-bg: var(--color-background-secondary, rgba(255, 255, 255, 0.06));
      --chip-hover: rgba(255, 255, 255, 0.12);
      --border: var(--color-border-primary, rgba(255, 255, 255, 0.12));

      --bar-bg: #18191d;
      --bar-fg: #eceff4;
      --bar-border: rgba(255, 255, 255, 0.13);
      --bar-hover: rgba(255, 255, 255, 0.09);
      --bar-shadow: 0 6px 18px rgba(0, 0, 0, 0.38);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: transparent;
      color: var(--fg);
      font-family: var(--font);
      font-size: 12.5px;
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    .hidden { display: none !important; }
    button { font: inherit; color: inherit; background: none; border: none; padding: 0; cursor: pointer; }

    .stage {
      padding: 2px 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 5.5px;
      height: 27px;
      max-width: 280px;
      padding: 0 9px;
      border-radius: 7px;
      background: var(--chip-bg);
      border: 1px solid var(--border);
      color: var(--fg);
      outline: none;
      transition: background 0.1s, border-color 0.1s;
    }
    .chip:hover, .chip.active {
      background: var(--chip-hover);
      border-color: var(--accent);
    }
    .chip.ok-flash {
      border-color: #22c55e;
      color: #22c55e;
    }
    .chip.err-flash {
      border-color: #ef4444;
      color: #ef4444;
    }
    .chip.missing {
      opacity: 0.55;
      text-decoration: line-through;
    }
    .chip-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
    }
    .chip-name {
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .chip-line {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--fg-muted);
      flex: none;
    }

    /* Non-Windows fallback compact bar */
    .action-bar {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px 7px;
      border-radius: 9px;
      background: var(--bar-bg);
      color: var(--bar-fg);
      border: 1px solid var(--bar-border);
      box-shadow: var(--bar-shadow);
      width: fit-content;
      max-width: 100%;
    }
    .bar-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 3px;
    }
    .act-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 25px;
      padding: 0 8px;
      border-radius: 6px;
      font-size: 12px;
      color: var(--bar-fg);
      white-space: nowrap;
    }
    .act-pill:hover { background: var(--bar-hover); }
    .p-ico { display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .bar-close {
      width: 22px;
      height: 22px;
      margin-left: 2px;
      border-radius: 5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--fg-muted);
    }
    .bar-close:hover { background: var(--bar-hover); color: var(--bar-fg); }
  </style>
</head>
<body>
  <div id="stage" class="stage">
    <div id="chips" class="chips"></div>
    <div id="action-bar" class="action-bar hidden" role="toolbar" aria-label="文件打开方式"></div>
  </div>
  <script>${jsCode}</script>
</body>
</html>
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, 'utf-8');
console.log('Built MCP App single-file HTML:', outPath, 'bytes:', Buffer.byteLength(html));
