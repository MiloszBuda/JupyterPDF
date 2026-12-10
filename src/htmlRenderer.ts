import * as fs from 'fs';
import * as path from 'path';
import katex from 'katex';
import { ansiToHtml, escapeHtml } from './ansi';
import { createMarkdownRenderer, highlightCode } from './mathMarkdown';
import { CLASSIC_JUPYTER_CSS } from './styles';
import {
  NormalizedCell,
  NormalizedNotebook,
  NormalizedOutput,
  NormalizedRichOutput,
  RenderHtmlOptions,
} from './types';

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
};

function resolveImageToDataUri(
  rawSrc: string,
  notebookDir: string,
  attachments?: Record<string, Record<string, string>>
): string {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.startsWith('data:')) {
    return trimmed;
  }

  // 1. Jupyter cell attachments (attachment:image.png)
  if (trimmed.startsWith('attachment:')) {
    const attName = trimmed.slice('attachment:'.length);
    const decodedName = decodeURIComponent(attName);
    const entry = attachments?.[attName] ?? attachments?.[decodedName];
    if (entry) {
      const [mime, b64] = Object.entries(entry)[0] ?? [];
      if (mime && b64) {
        return `data:${mime};base64,${b64}`;
      }
    }
    return trimmed;
  }

  // Keep remote URLs as-is
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  // 2. Local file path (relative to notebookDir or absolute / file://)
  let localPath = trimmed;
  if (localPath.startsWith('file:///')) {
    try {
      localPath = decodeURIComponent(new URL(localPath).pathname);
      if (/^\/[A-Za-z]:/.test(localPath)) {
        localPath = localPath.slice(1);
      }
    } catch {
      // Fallback below
    }
  } else {
    // Strip query/hash if any and decode %20 spaces
    const cleanRel = localPath.split(/[?#]/)[0];
    try {
      localPath = path.resolve(notebookDir, decodeURIComponent(cleanRel));
    } catch {
      localPath = path.resolve(notebookDir, cleanRel);
    }
  }

  if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    const ext = path.extname(localPath).toLowerCase();
    const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
    const b64 = fs.readFileSync(localPath).toString('base64');
    return `data:${mime};base64,${b64}`;
  }

  return trimmed;
}

function formatPromptLabel(kind: 'In' | 'Out', count?: number | null): string {
  const num = typeof count === 'number' ? String(count) : ' ';
  return kind === 'In' ? `In&nbsp;[${num}]:` : `Out[${num}]:`;
}

function sanitizeRichHtmlOutput(rawHtml: string): string {
  // Remove executable <script> tags so headless rendering stays 100% deterministic and offline
  return rawHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
}

function renderSympyLatex(rawLatex: string): string {
  let tex = rawLatex.trim();
  if (tex.startsWith('$$') && tex.endsWith('$$') && tex.length > 4) {
    tex = tex.slice(2, -2).trim();
  } else if (tex.startsWith('$') && tex.endsWith('$') && tex.length > 2) {
    tex = tex.slice(1, -1).trim();
  } else if (tex.startsWith('\\[') && tex.endsWith('\\]') && tex.length > 4) {
    tex = tex.slice(2, -2).trim();
  }
  try {
    return `<div class="jp-math-block">${katex.renderToString(tex, {
      displayMode: true,
      throwOnError: false,
      strict: false,
      trust: true,
    })}</div>`;
  } catch {
    return `<pre class="jp-plain-output">${escapeHtml(rawLatex)}</pre>`;
  }
}

function renderRichOutputContent(
  output: NormalizedRichOutput,
  notebookDir: string
): string {
  const d = output.data;

  // 1. Vector SVG (rendered via data URI <img> so multiple Matplotlib SVG IDs never collide!)
  if (d['image/svg+xml']) {
    const rawSvg = d['image/svg+xml'].trim();
    const b64Svg =
      rawSvg.startsWith('<') || rawSvg.startsWith('<?xml')
        ? Buffer.from(rawSvg, 'utf8').toString('base64')
        : rawSvg.replace(/\s+/g, '');
    return `<div class="jp-image-output"><img src="data:image/svg+xml;base64,${b64Svg}" alt="SVG output" /></div>`;
  }

  // 2. Raster images (PNG / JPEG / GIF / WEBP)
  for (const mime of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
    if (d[mime]) {
      return `<div class="jp-image-output"><img src="data:${mime};base64,${d[mime]}" alt="Output plot" /></div>`;
    }
  }

  // 3. HTML (e.g. Pandas DataFrame / Styler)
  if (d['text/html']) {
    return `<div class="jp-html-output">${sanitizeRichHtmlOutput(d['text/html'])}</div>`;
  }

  // 4. LaTeX (e.g. SymPy math expressions)
  if (d['text/latex']) {
    return renderSympyLatex(d['text/latex']);
  }

  // 5. Markdown output (IPython.display.Markdown)
  if (d['text/markdown']) {
    const mdRenderer = createMarkdownRenderer((src) =>
      resolveImageToDataUri(src, notebookDir)
    );
    return `<div class="jp-md-content">${mdRenderer.render(d['text/markdown'])}</div>`;
  }

  // 6. Plain text fallback
  if (d['text/plain']) {
    return `<pre class="jp-plain-output">${ansiToHtml(d['text/plain'])}</pre>`;
  }

  // 7. JSON fallback
  const jsonMime = Object.keys(d).find((k) => k.endsWith('json'));
  if (jsonMime && d[jsonMime]) {
    return `<pre class="jp-plain-output">${escapeHtml(d[jsonMime])}</pre>`;
  }

  return '';
}

function renderOutputBlock(
  output: NormalizedOutput,
  cellExecCount: number | null | undefined,
  notebookDir: string
): string {
  if (output.outputType === 'stream') {
    if (!output.text) return '';
    const streamClass = output.name === 'stderr' ? 'jp-stderr' : 'jp-stdout';
    // Trim single trailing newline so boxes don't have an extra blank line at bottom
    const trimmedText = output.text.replace(/\n$/, '');
    return `
      <div class="nb-block nb-block-output" data-block-kind="stream-${output.name}">
        <div class="jp-row">
          <div class="jp-prompt"></div>
          <div class="jp-output-body">
            <pre class="jp-stream ${streamClass}">${ansiToHtml(trimmedText)}</pre>
          </div>
        </div>
      </div>`;
  }

  if (output.outputType === 'error') {
    const tbText =
      output.traceback.length > 0
        ? output.traceback.join('\n')
        : `${output.ename}: ${output.evalue}`;
    return `
      <div class="nb-block nb-block-output" data-block-kind="error">
        <div class="jp-row">
          <div class="jp-prompt"></div>
          <div class="jp-output-body">
            <pre class="jp-error">${ansiToHtml(tbText.replace(/\n$/, ''))}</pre>
          </div>
        </div>
      </div>`;
  }

  // execute_result or display_data
  const contentHtml = renderRichOutputContent(output, notebookDir);
  if (!contentHtml) return '';

  const isExecResult = output.outputType === 'execute_result';
  const count = output.executionCount ?? cellExecCount;
  const promptHtml = isExecResult
    ? `<div class="jp-prompt jp-out-prompt">${formatPromptLabel('Out', count)}</div>`
    : `<div class="jp-prompt"></div>`;

  return `
    <div class="nb-block nb-block-output" data-block-kind="${output.outputType}">
      <div class="jp-row">
        ${promptHtml}
        <div class="jp-output-body">
          ${contentHtml}
        </div>
      </div>
    </div>`;
}

function renderCellBlocks(
  cell: NormalizedCell,
  defaultLanguage: string,
  notebookDir: string
): string {
  if (cell.cellType === 'markdown') {
    if (!cell.source.trim()) {
      return '';
    }
    const mdRenderer = createMarkdownRenderer((src) =>
      resolveImageToDataUri(src, notebookDir, cell.attachments)
    );
    const renderedMd = mdRenderer.render(cell.source);
    return `
      <div class="nb-block nb-block-markdown" data-block-kind="markdown">
        <div class="jp-row">
          <div class="jp-prompt"></div>
          <div class="jp-cell-body jp-md-content">${renderedMd}</div>
        </div>
      </div>`;
  }

  if (cell.cellType === 'raw') {
    if (!cell.source.trim()) {
      return '';
    }
    return `
      <div class="nb-block nb-block-raw" data-block-kind="raw">
        <div class="jp-row">
          <div class="jp-prompt"></div>
          <div class="jp-cell-body">
            <div class="jp-raw-box"><pre>${escapeHtml(cell.source)}</pre></div>
          </div>
        </div>
      </div>`;
  }

  // Code cell: emit input frame block + each output as its own unbreakable block
  const lang = cell.language || defaultLanguage || 'python';
  const highlighted = highlightCode(cell.source, lang);
  const inPrompt = formatPromptLabel('In', cell.executionCount);

  const parts: string[] = [];
  parts.push(`
    <div class="nb-block nb-block-code-input" data-block-kind="code-input">
      <div class="jp-row">
        <div class="jp-prompt jp-in-prompt">${inPrompt}</div>
        <div class="jp-cell-body">
          <div class="jp-code-box"><pre><code>${highlighted}</code></pre></div>
        </div>
      </div>
    </div>`);

  for (const out of cell.outputs) {
    const outHtml = renderOutputBlock(out, cell.executionCount, notebookDir);
    if (outHtml) {
      parts.push(outHtml);
    }
  }

  return parts.join('\n');
}

export function renderNotebookToHtml(
  notebook: NormalizedNotebook,
  options: RenderHtmlOptions
): string {
  const blocksHtml = notebook.cells
    .map((cell) => renderCellBlocks(cell, notebook.language, options.notebookDir))
    .filter(Boolean)
    .join('\n');

  const extraStyles = (options.customCssContents ?? [])
    .map((css) => `<style>\n${css}\n</style>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(options.title)}</title>
  <style>${options.katexCss}</style>
  <style>${CLASSIC_JUPYTER_CSS}</style>
  ${extraStyles}
</head>
<body>
  <main class="jp-notebook-container" id="jp-notebook-root">
    ${blocksHtml}
  </main>
</body>
</html>`;
}
