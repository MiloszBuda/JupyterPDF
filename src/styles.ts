import * as fs from 'fs';
import * as path from 'path';

let cachedKatexCss: string | null = null;

/**
 * Loads the pre-built self-contained KaTeX CSS (with embedded base64 WOFF2 fonts).
 * Falls back to building it on-the-fly from node_modules/katex if running directly from source.
 */
export function loadKatexCss(extensionRootDir?: string): string {
  if (cachedKatexCss !== null) {
    return cachedKatexCss;
  }

  const candidatePaths = [
    path.resolve(__dirname, 'assets', 'katex-inline.css'),
    extensionRootDir ? path.resolve(extensionRootDir, 'dist', 'assets', 'katex-inline.css') : '',
  ].filter(Boolean);

  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      cachedKatexCss = fs.readFileSync(p, 'utf8');
      return cachedKatexCss;
    }
  }

  // Fallback when running tests directly before build
  const rawKatexPath = path.resolve(
    extensionRootDir || process.cwd(),
    'node_modules',
    'katex',
    'dist',
    'katex.min.css'
  );
  if (fs.existsSync(rawKatexPath)) {
    const fontsDir = path.dirname(rawKatexPath);
    const rawCss = fs.readFileSync(rawKatexPath, 'utf8');
    cachedKatexCss = inlineKatexWoff2Fonts(rawCss, fontsDir);
    return cachedKatexCss;
  }

  return '';
}

export function inlineKatexWoff2Fonts(rawCss: string, katexDistDir: string): string {
  // Replace @font-face src lists (woff2, woff, ttf) with single embedded base64 woff2 data URI
  return rawCss.replace(
    /src:\s*url\((fonts\/[^)]+\.woff2)\)\s*format\(["']woff2["']\)(?:\s*,\s*url\([^)]+\)\s*format\(["'][^"']+["']\))*/g,
    (_full, relFontPath: string) => {
      const absFont = path.resolve(katexDistDir, relFontPath);
      if (fs.existsSync(absFont)) {
        const b64 = fs.readFileSync(absFont).toString('base64');
        return `src:url(data:font/woff2;base64,${b64}) format("woff2")`;
      }
      return _full;
    }
  );
}

export const CLASSIC_JUPYTER_CSS = `
*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background-color: #ffffff;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.55;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

/* Standalone HTML view wrapper (replaced by .pdf-sheet pages during PDF pagination) */
.jp-notebook-container {
  max-width: max-content;
  min-width: min(100%, 920px);
  margin: 0 auto;
  padding: 28px 32px;
}

body.jp-pdf-measuring .jp-notebook-container {
  max-width: none;
  min-width: 0;
  margin: 0;
  padding: 0;
}

/* Atomic unbreakable block — uses padding-bottom instead of margin so heights never collapse */
.nb-block {
  margin: 0;
  padding: 0 0 8px 0;
  width: 100%;
}

.nb-block.nb-block-code-input {
  padding-top: 4px;
  padding-bottom: 6px;
}

.nb-block.nb-block-output {
  padding-top: 0;
  padding-bottom: 8px;
}

.nb-block.nb-block-md-heading {
  padding-top: 10px;
  padding-bottom: 4px;
}

/* Classic two-column Jupyter row: left prompt gutter + right cell content */
.jp-row {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  width: 100%;
}

.jp-prompt {
  width: 74px;
  min-width: 74px;
  flex: 0 0 74px;
  padding-right: 10px;
  padding-top: 7px;
  text-align: right;
  font-family: Consolas, "SFMono-Regular", Menlo, Monaco, "Liberation Mono", "Courier New", monospace;
  font-size: 12px;
  line-height: 1.45;
  white-space: nowrap;
  user-select: none;
}

.jp-in-prompt {
  color: #303f9f;
  font-weight: 500;
}

.jp-out-prompt {
  color: #d84315;
  font-weight: 500;
  padding-top: 4px;
}

.jp-cell-body {
  flex: 1 1 auto;
  min-width: 0;
}

/* Classic Jupyter code input box */
.jp-code-box {
  background-color: #f7f7f7;
  border: 1px solid #cfcfcf;
  border-radius: 2px;
  padding: 7px 11px;
  width: 100%;
}

.jp-code-box pre,
.jp-raw-box pre {
  margin: 0;
  padding: 0;
  font-family: Consolas, "SFMono-Regular", Menlo, Monaco, "Liberation Mono", "Courier New", monospace;
  font-size: 12.5px;
  line-height: 1.45;
  white-space: pre;
  word-wrap: normal;
  overflow-wrap: normal;
  tab-size: 4;
  color: #1f2328;
  background: transparent;
}

.jp-raw-box {
  border: 1px dashed #d0d7de;
  background-color: #fafafa;
  padding: 7px 11px;
  border-radius: 2px;
}

/* Outputs */
.jp-output-body {
  flex: 1 1 auto;
  min-width: 0;
  padding-top: 2px;
}

pre.jp-stream,
pre.jp-plain-output,
pre.jp-error {
  margin: 0;
  font-family: Consolas, "SFMono-Regular", Menlo, Monaco, "Liberation Mono", "Courier New", monospace;
  font-size: 12.5px;
  line-height: 1.42;
  white-space: pre;
  word-wrap: normal;
  overflow-wrap: normal;
  tab-size: 4;
}

pre.jp-stdout,
pre.jp-plain-output {
  color: #1f2328;
  padding: 2px 4px;
}

pre.jp-stderr {
  background-color: #ffeef0;
  border-left: 3px solid #e57373;
  color: #3b1818;
  padding: 6px 10px;
  border-radius: 2px;
}

pre.jp-error {
  background-color: #fff5f5;
  border: 1px solid #f5c2c7;
  padding: 8px 11px;
  border-radius: 2px;
  color: #2b1111;
}

.jp-image-output img,
.jp-svg-output svg {
  display: block;
  max-width: none;
  height: auto;
}

.jp-image-output {
  padding: 2px 0;
}

/* Classic Jupyter Pandas DataFrame & HTML table styling (low specificity via :where so df.style works!) */
:where(.jp-html-output table, .jp-md-content table) {
  border-collapse: collapse;
  border-spacing: 0;
  border: none;
  font-size: 12.5px;
  line-height: 1.4;
  margin: 4px 0;
  color: #1f2328;
}

:where(.jp-html-output thead) {
  border-bottom: 1px solid #9e9e9e;
  vertical-align: bottom;
}

:where(.jp-html-output th, .jp-html-output td) {
  text-align: right;
  vertical-align: middle;
  padding: 4px 9px;
  border: none;
  white-space: nowrap;
}

:where(.jp-html-output th) {
  font-weight: 700;
}

:where(.jp-html-output tbody tr:nth-child(odd)) {
  background-color: #f5f5f5;
}

/* Markdown tables (GitHub / Jupyter clean grid borders) */
:where(.jp-md-content table) {
  border: 1px solid #d0d7de;
}

:where(.jp-md-content th, .jp-md-content td) {
  border: 1px solid #d0d7de;
  padding: 6px 12px;
  text-align: left;
}

:where(.jp-md-content thead tr) {
  background-color: #f6f8fa;
}

:where(.jp-md-content tbody tr:nth-child(even)) {
  background-color: #fafbfc;
}

/* Markdown Typography */
.jp-md-content {
  color: #1f2328;
  font-size: 14px;
  line-height: 1.6;
}

.jp-md-content > *:first-child {
  margin-top: 0 !important;
}

.jp-md-content > *:last-child {
  margin-bottom: 0 !important;
}

.jp-md-content h1,
.jp-md-content h2,
.jp-md-content h3,
.jp-md-content h4,
.jp-md-content h5,
.jp-md-content h6 {
  color: #111827;
  font-weight: 600;
  line-height: 1.3;
  margin: 0;
}

.jp-md-content h1 {
  font-size: 1.85em;
  padding-bottom: 0.22em;
  border-bottom: 1px solid #e5e7eb;
}

.jp-md-content h2 {
  font-size: 1.45em;
  padding-bottom: 0.18em;
  border-bottom: 1px solid #eef0f2;
}

.jp-md-content h3 { font-size: 1.22em; }
.jp-md-content h4 { font-size: 1.06em; }
.jp-md-content h5 { font-size: 0.96em; }
.jp-md-content h6 { font-size: 0.9em; color: #57606a; }

.jp-md-content p,
.jp-md-content ul,
.jp-md-content ol,
.jp-md-content blockquote {
  margin: 0;
}

.jp-md-content ul,
.jp-md-content ol {
  padding-left: 1.8em;
}

.jp-md-content li + li {
  margin-top: 3px;
}

.jp-md-content blockquote {
  padding: 4px 14px;
  color: #57606a;
  border-left: 3.5px solid #d0d7de;
  background-color: #f9fafb;
}

.jp-md-content code {
  font-family: Consolas, "SFMono-Regular", Menlo, Monaco, "Liberation Mono", "Courier New", monospace;
  font-size: 0.88em;
  background-color: rgba(175, 184, 193, 0.22);
  padding: 0.15em 0.38em;
  border-radius: 3px;
}

.jp-md-content pre.hljs {
  margin: 0;
  padding: 9px 12px;
  background-color: #f7f7f7;
  border: 1px solid #d8dee4;
  border-radius: 3px;
  white-space: pre;
}

.jp-md-content pre.hljs code {
  background: transparent;
  padding: 0;
  font-size: 12.5px;
  line-height: 1.45;
}

.jp-md-content hr {
  border: 0;
  border-top: 1px solid #d8dee4;
  margin: 6px 0;
}

.jp-md-content img {
  display: block;
  max-width: none;
  height: auto;
}

.jp-math-block {
  margin: 4px 0;
  overflow: visible;
}

/* Classic Jupyter / Pygments IPython syntax highlighting */
.hljs-keyword,
.hljs-selector-tag,
.hljs-literal {
  color: #008000;
  font-weight: 700;
}

.hljs-built_in,
.hljs-type {
  color: #008000;
}

.hljs-title,
.hljs-title.function_,
.hljs-title.class_ {
  color: #0000ff;
}

.hljs-string,
.hljs-regexp,
.hljs-addition {
  color: #ba2121;
}

.hljs-comment,
.hljs-quote {
  color: #3d7b7b;
  font-style: italic;
}

.hljs-number {
  color: #666666;
}

.hljs-meta,
.hljs-doctag {
  color: #aa22ff;
}

.hljs-variable,
.hljs-template-variable,
.hljs-attr,
.hljs-attribute {
  color: #19177c;
}

.hljs-operator,
.hljs-punctuation {
  color: #444444;
}

/* Explicit PDF Page Sheets created during headless browser pagination */
.pdf-sheet {
  position: relative;
  background-color: #ffffff;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.pdf-sheet-header {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 9.5px;
  color: #6b7280;
  pointer-events: none;
}

.pdf-sheet-footer {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  color: #6b7280;
  letter-spacing: 0.02em;
  pointer-events: none;
}

.pdf-sheet-content {
  width: 100%;
}
`;
