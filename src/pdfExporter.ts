import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import puppeteer from 'puppeteer-core';
import { findBrowserExecutable } from './browserFinder';
import { renderNotebookToHtml } from './htmlRenderer';
import { ExportPdfOptions, NormalizedNotebook, PageMarginsMm } from './types';

export function parseLengthToMm(raw: string | undefined, fallbackMm: number): number {
  if (!raw || typeof raw !== 'string') {
    return fallbackMm;
  }
  const trimmed = raw.trim().toLowerCase();
  const match = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)\s*(mm|cm|in|px|pt)?$/);
  if (!match) {
    return fallbackMm;
  }
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val < 0) {
    return fallbackMm;
  }
  const unit = match[2] || 'mm';
  switch (unit) {
    case 'mm':
      return val;
    case 'cm':
      return val * 10;
    case 'in':
      return val * 25.4;
    case 'pt':
      return (val * 25.4) / 72;
    case 'px':
      return (val * 25.4) / 96;
    default:
      return fallbackMm;
  }
}

export interface PdfGenerationStats {
  pageCount: number;
  pageWidthMm: number;
  pageHeightsMm: number[];
}

export async function exportNotebookToPdf(
  notebook: NormalizedNotebook,
  outputPdfPath: string,
  options: ExportPdfOptions
): Promise<PdfGenerationStats> {
  const executablePath = findBrowserExecutable(options.executablePath);
  const html = renderNotebookToHtml(notebook, options);

  // Write HTML to a temporary file so arbitrarily large notebooks (with 50MB+ plots) load instantaneously
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jupyter-pdf-'));
  const tmpHtmlPath = path.join(tmpDir, 'notebook.html');
  fs.writeFileSync(tmpHtmlPath, html, 'utf8');

  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--font-render-hinting=none',
      '--allow-file-access-from-files',
    ],
  });

  try {
    const page = await browser.newPage();
    const PX_PER_MM = 96 / 25.4;
    const BASE_WIDTH_MM = 210; // A4 width
    const BASE_HEIGHT_MM = 297; // A4 height

    const margins: PageMarginsMm = {
      top: Math.max(4, options.marginsMm.top),
      right: Math.max(4, options.marginsMm.right),
      bottom: Math.max(options.displayFooter ? 12 : 4, options.marginsMm.bottom),
      left: Math.max(4, options.marginsMm.left),
    };

    // Start with standard A4 viewport width
    await page.setViewport({
      width: Math.ceil(BASE_WIDTH_MM * PX_PER_MM),
      height: Math.ceil(BASE_HEIGHT_MM * PX_PER_MM),
      deviceScaleFactor: 1,
    });

    await page.goto(pathToFileURL(tmpHtmlPath).href, {
      waitUntil: 'load',
      timeout: 60000,
    });

    // Wait for embedded fonts (KaTeX) and images to decode completely
    await page.evaluate(async () => {
      await document.fonts.ready;
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(
        imgs.map(async (img) => {
          if (!img.complete) {
            await new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            });
          }
          try {
            await img.decode();
          } catch {
            // Ignore decode warnings on broken user URLs
          }
        })
      );
    });

    // Phase 1: Split Markdown top-level elements into atomic blocks & measure maximum natural width
    const requiredWidthInfo = await page.evaluate(
      (params: { baseWidthMm: number; leftMm: number; rightMm: number }) => {
        const pxPerMm = 96 / 25.4;
        const mmPerPx = 25.4 / 96;
        const baseContentWidthPx = (params.baseWidthMm - params.leftMm - params.rightMm) * pxPerMm;

        document.body.classList.add('jp-pdf-measuring');
        const root = document.getElementById('jp-notebook-root')!;
        root.style.width = `${baseContentWidthPx}px`;

        // Split each .nb-block-markdown into atomic top-level child blocks so paragraphs flow naturally
        // across A4 pages while tables, code blocks, math blocks and headings stay intact!
        const mdBlocks = Array.from(root.querySelectorAll('.nb-block-markdown'));
        for (const mdBlock of mdBlocks) {
          const mdContent = mdBlock.querySelector('.jp-md-content');
          if (!mdContent) continue;

          // Wrap stray non-empty text nodes so they are preserved cleanly
          for (const node of Array.from(mdContent.childNodes)) {
            if (node.nodeType === Node.TEXT_NODE && node.textContent && node.textContent.trim()) {
              const p = document.createElement('p');
              p.textContent = node.textContent;
              mdContent.replaceChild(p, node);
            }
          }

          const children = Array.from(mdContent.children) as HTMLElement[];
          if (children.length === 0) {
            mdBlock.remove();
            continue;
          }

          const fragment = document.createDocumentFragment();
          for (const child of children) {
            const isHeading = /^H[1-6]$/i.test(child.tagName);
            const wrapper = document.createElement('div');
            wrapper.className = isHeading
              ? 'nb-block nb-block-md-item nb-block-md-heading'
              : 'nb-block nb-block-md-item';
            wrapper.dataset.blockKind = 'markdown-item';
            if (isHeading) {
              wrapper.dataset.isHeading = 'true';
            }

            const row = document.createElement('div');
            row.className = 'jp-row';

            const prompt = document.createElement('div');
            prompt.className = 'jp-prompt';

            const body = document.createElement('div');
            body.className = 'jp-cell-body jp-md-content';
            body.appendChild(child);

            row.appendChild(prompt);
            row.appendChild(body);
            wrapper.appendChild(row);
            fragment.appendChild(wrapper);
          }
          mdBlock.replaceWith(fragment);
        }

        // Measure exact natural width needed by unwrapped code boxes, tables, plots, streams, math
        const measureStyle = document.createElement('style');
        measureStyle.id = 'jp-width-probe-style';
        measureStyle.textContent = `
          .jp-code-box, .jp-raw-box,
          pre.jp-stream, pre.jp-plain-output, pre.jp-error,
          .jp-md-content pre.hljs {
            width: max-content !important;
            min-width: 0 !important;
          }
        `;
        document.head.appendChild(measureStyle);

        // Force layout
        void root.offsetWidth;

        const PROMPT_WIDTH_PX = 74;
        let maxRowWidthPx = baseContentWidthPx;

        const rows = Array.from(root.querySelectorAll('.jp-row')) as HTMLElement[];
        for (const row of rows) {
          const body = (row.querySelector('.jp-cell-body, .jp-output-body') as HTMLElement) || null;
          if (body) {
            const wideEls = Array.from(
              body.querySelectorAll(
                '.jp-code-box, .jp-raw-box, pre, table, img, svg, .katex-display, .katex'
              )
            ) as HTMLElement[];
            for (const el of wideEls) {
              const naturalW = Math.max(el.getBoundingClientRect().width, el.scrollWidth);
              maxRowWidthPx = Math.max(maxRowWidthPx, PROMPT_WIDTH_PX + naturalW);
            }
          }
        }

        // Remove probe override so .jp-code-box returns to clean width: 100% of expanded column
        measureStyle.remove();

        const overflowsBaseA4 = maxRowWidthPx > baseContentWidthPx + 0.5;
        const pageWidthMm = overflowsBaseA4
          ? Math.max(
              params.baseWidthMm,
              Math.ceil(maxRowWidthPx * mmPerPx + params.leftMm + params.rightMm + 1)
            )
          : params.baseWidthMm;

        return { pageWidthMm };
      },
      { baseWidthMm: BASE_WIDTH_MM, leftMm: margins.left, rightMm: margins.right }
    );

    const finalPageWidthMm = requiredWidthInfo.pageWidthMm;

    // Resize viewport to final uniform page width so Markdown text reflows accurately
    await page.setViewport({
      width: Math.ceil(finalPageWidthMm * PX_PER_MM),
      height: Math.ceil(BASE_HEIGHT_MM * PX_PER_MM),
      deviceScaleFactor: 1,
    });

    const dateLabel = options.exportDateStr || new Date().toISOString().slice(0, 10);

    // Phase 2 & 3: Measure exact block heights at finalPageWidthMm, pack pages without splitting ANY block,
    // stretch height above 297mm ONLY on pages that contain an oversized block, and build @page sheets!
    const stats = await page.evaluate(
      (params: {
        pageWidthMm: number;
        baseHeightMm: number;
        margins: PageMarginsMm;
        displayHeader: boolean;
        displayFooter: boolean;
        title: string;
        dateLabel: string;
      }) => {
        const pxPerMm = 96 / 25.4;
        const mmPerPx = 25.4 / 96;

        const root = document.getElementById('jp-notebook-root')!;
        const contentWidthPx =
          (params.pageWidthMm - params.margins.left - params.margins.right) * pxPerMm;
        root.style.width = `${contentWidthPx}px`;

        // Force layout reflow after width adjustment
        void root.offsetHeight;

        const baseContentHeightPx =
          (params.baseHeightMm - params.margins.top - params.margins.bottom) * pxPerMm;

        const allBlocks = Array.from(root.querySelectorAll(':scope > .nb-block')) as HTMLElement[];
        const heights = allBlocks.map((b) => b.getBoundingClientRect().height);
        const isHeading = allBlocks.map((b) => b.dataset.isHeading === 'true');

        interface PackedPage {
          blocks: HTMLElement[];
          usedHeightPx: number;
        }

        const packedPages: PackedPage[] = [];
        let current: PackedPage = { blocks: [], usedHeightPx: 0 };

        const TOLERANCE_PX = 0.5;

        for (let i = 0; i < allBlocks.length; i++) {
          const block = allBlocks[i];
          const h = heights[i];

          // Prevent orphaned Markdown section headings at the bottom of a page:
          // if this block is a heading and heading + next block won't fit in remaining space,
          // start a new page before the heading (unless current page only contains parent headings).
          if (
            isHeading[i] &&
            i + 1 < allBlocks.length &&
            current.blocks.length > 0 &&
            !current.blocks.every((b) => b.dataset.isHeading === 'true')
          ) {
            const nextH = heights[i + 1];
            if (current.usedHeightPx + h + nextH > baseContentHeightPx + TOLERANCE_PX) {
              packedPages.push(current);
              current = { blocks: [], usedHeightPx: 0 };
            }
          }

          if (current.usedHeightPx + h <= baseContentHeightPx + TOLERANCE_PX) {
            current.blocks.push(block);
            current.usedHeightPx += h;
          } else {
            // Does not fit in remaining standard A4 space on current page.
            // Close current page unless current page ONLY has section headings introducing this block!
            const onlyHeadingsOnCurrent =
              current.blocks.length > 0 &&
              current.blocks.every((b) => b.dataset.isHeading === 'true');

            if (current.blocks.length > 0 && !onlyHeadingsOnCurrent) {
              packedPages.push(current);
              current = { blocks: [], usedHeightPx: 0 };
            }

            current.blocks.push(block);
            current.usedHeightPx += h;

            // If this single block (plus any attached heading directly above it) exceeds A4 printable height,
            // close this page immediately so ONLY this page stretches vertically and subsequent pages return to A4!
            if (current.usedHeightPx > baseContentHeightPx + TOLERANCE_PX) {
              packedPages.push(current);
              current = { blocks: [], usedHeightPx: 0 };
            }
          }
        }

        if (current.blocks.length > 0 || packedPages.length === 0) {
          packedPages.push(current);
        }

        const totalPages = packedPages.length;
        const pageHeightsMm: number[] = [];
        const cssRules: string[] = ['@page { margin: 0; }'];

        const sheetsWrapper = document.createElement('div');
        sheetsWrapper.id = 'jp-pdf-sheets';

        for (let pIdx = 0; pIdx < totalPages; pIdx++) {
          const packed = packedPages[pIdx];
          const isOversizedVertically = packed.usedHeightPx > baseContentHeightPx + TOLERANCE_PX;
          const sheetHeightMm = isOversizedVertically
            ? Math.max(
                params.baseHeightMm,
                Math.ceil(
                  packed.usedHeightPx * mmPerPx +
                    params.margins.top +
                    params.margins.bottom +
                    1
                )
              )
            : params.baseHeightMm;

          pageHeightsMm.push(sheetHeightMm);

          const pageRuleName = `jp_sheet_${pIdx}`;
          // Subtract 0.5px from CSS box height so sub-pixel float rounding in Chromium never spills a blank page
          const exactBoxHeightPx = (sheetHeightMm * pxPerMm - 0.5).toFixed(2);
          const exactBoxWidthPx = (params.pageWidthMm * pxPerMm).toFixed(2);
          const isLast = pIdx === totalPages - 1;

          cssRules.push(`
            @page ${pageRuleName} {
              size: ${params.pageWidthMm}mm ${sheetHeightMm}mm;
              margin: 0mm;
            }
            .pdf-sheet-${pIdx} {
              page: ${pageRuleName};
              width: ${exactBoxWidthPx}px;
              height: ${exactBoxHeightPx}px;
              padding: ${params.margins.top}mm ${params.margins.right}mm ${params.margins.bottom}mm ${params.margins.left}mm;
              break-after: ${isLast ? 'auto' : 'page'};
              page-break-after: ${isLast ? 'auto' : 'always'};
            }
          `);

          const sheetEl = document.createElement('section');
          sheetEl.className = `pdf-sheet pdf-sheet-${pIdx}`;

          if (params.displayHeader) {
            const headerEl = document.createElement('header');
            headerEl.className = 'pdf-sheet-header';
            headerEl.style.height = `${params.margins.top}mm`;
            headerEl.style.padding = `0 ${params.margins.right}mm 0 ${params.margins.left}mm`;
            const titleSpan = document.createElement('span');
            titleSpan.textContent = params.title;
            const dateSpan = document.createElement('span');
            dateSpan.textContent = params.dateLabel;
            headerEl.appendChild(titleSpan);
            headerEl.appendChild(dateSpan);
            sheetEl.appendChild(headerEl);
          }

          const contentEl = document.createElement('div');
          contentEl.className = 'pdf-sheet-content';
          for (const b of packed.blocks) {
            contentEl.appendChild(b);
          }
          sheetEl.appendChild(contentEl);

          if (params.displayFooter) {
            const footerEl = document.createElement('footer');
            footerEl.className = 'pdf-sheet-footer';
            footerEl.style.height = `${Math.min(14, params.margins.bottom)}mm`;
            footerEl.textContent = `${pIdx + 1} / ${totalPages}`;
            sheetEl.appendChild(footerEl);
          }

          sheetsWrapper.appendChild(sheetEl);
        }

        const pageStyleEl = document.createElement('style');
        pageStyleEl.id = 'jp-paged-media-rules';
        pageStyleEl.textContent = cssRules.join('\n');
        document.head.appendChild(pageStyleEl);

        root.replaceWith(sheetsWrapper);

        return {
          pageCount: totalPages,
          pageWidthMm: params.pageWidthMm,
          pageHeightsMm,
        };
      },
      {
        pageWidthMm: finalPageWidthMm,
        baseHeightMm: BASE_HEIGHT_MM,
        margins,
        displayHeader: options.displayHeader,
        displayFooter: options.displayFooter,
        title: options.title,
        dateLabel,
      }
    );

    fs.mkdirSync(path.dirname(outputPdfPath), { recursive: true });

    await page.pdf({
      path: outputPdfPath,
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
    });

    return stats;
  } finally {
    await browser.close().catch(() => undefined);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup errors
    }
  }
}
