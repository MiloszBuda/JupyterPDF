import * as assert from 'assert';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PDFDocument } from 'pdf-lib';
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function ptToMm(pt) {
  return (pt * 25.4) / 72;
}

async function loadCoreModule(tmpDir) {
  const coreEntryPath = path.join(tmpDir, 'core-entry.ts');
  const coreOutPath = path.join(tmpDir, 'core-bundle.cjs');

  fs.writeFileSync(
    coreEntryPath,
    `
    export { parseIpynbJson } from ${JSON.stringify(path.join(rootDir, 'src', 'notebookParser.ts'))};
    export { renderNotebookToHtml } from ${JSON.stringify(path.join(rootDir, 'src', 'htmlRenderer.ts'))};
    export { exportNotebookToPdf } from ${JSON.stringify(path.join(rootDir, 'src', 'pdfExporter.ts'))};
    export { loadKatexCss } from ${JSON.stringify(path.join(rootDir, 'src', 'styles.ts'))};
    export { findBrowserExecutable } from ${JSON.stringify(path.join(rootDir, 'src', 'browserFinder.ts'))};
    `,
    'utf8'
  );

  await esbuild.build({
    entryPoints: [coreEntryPath],
    bundle: true,
    outfile: coreOutPath,
    external: ['bufferutil', 'utf-8-validate'],
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    logLevel: 'silent',
  });

  const mod = await import(`file:///${coreOutPath.replace(/\\/g, '/')}`);
  return mod.default || mod;
}

function makeSampleSvgPlot(title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="240" viewBox="0 0 520 240">
    <rect width="520" height="240" fill="#ffffff" stroke="#d0d7de" rx="4"/>
    <text x="260" y="28" text-anchor="middle" font-family="Segoe UI, Arial" font-size="14" font-weight="bold" fill="#1f2328">${title}</text>
    <line x1="50" y1="200" x2="490" y2="200" stroke="#333" stroke-width="1.5"/>
    <line x1="50" y1="45" x2="50" y2="200" stroke="#333" stroke-width="1.5"/>
    <polyline fill="none" stroke="#1f77b4" stroke-width="2.5" points="50,185 120,145 190,155 260,95 330,110 400,65 480,52"/>
    <polyline fill="none" stroke="#ff7f0e" stroke-width="2" stroke-dasharray="5,4" points="50,190 120,170 190,140 260,130 330,90 400,85 480,75"/>
  </svg>`;
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jupyter-pdf-test-'));
  try {
    const core = await loadCoreModule(tmpDir);
    const katexCss = core.loadKatexCss(rootDir);
    assert.ok(katexCss.includes('data:font/woff2;base64,'), 'KaTeX CSS must embed WOFF2 fonts');

    // =========================================================================
    // TEST 1: Standard A4 Notebook (Polish characters, LaTeX, plots, DataFrame, ANSI)
    // =========================================================================
    console.log('Test 1: Standard A4 multi-page notebook...');
    const standardIpynb = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: { language: 'python', display_name: 'Python 3', name: 'python3' },
        language_info: { name: 'python' },
      },
      cells: [
        {
          cell_type: 'markdown',
          metadata: {},
          source: [
            '# Sprawozdanie z analizy danych — Zażółć gęślą jaźń\n',
            'Badamy rozkład normalny o gęstości $f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}$:\n\n',
            '$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$\n\n',
            '| Parametr | Wartość | Opis |\n',
            '|---|---|---|\n',
            '| $\\mu$ | 0.0 | Średnia rozkładu |\n',
            '| $\\sigma$ | 1.0 | Odchylenie standardowe |',
          ],
        },
        {
          cell_type: 'code',
          execution_count: 1,
          metadata: {},
          source: [
            'import numpy as np\n',
            'import pandas as pd\n\n',
            'miasta = ["Kraków", "Gdańsk", "Łódź"]\n',
            'df = pd.DataFrame({"Miasto": miasta, "Wynik": [98.4, 91.2, 87.9]})\n',
            'print("Podgląd danych gotowy!")\n',
            'df',
          ],
          outputs: [
            {
              output_type: 'stream',
              name: 'stdout',
              text: ['10%|█         |\r50%|█████     |\r100%|██████████| Gotowe!\nPodgląd danych gotowy!\n'],
            },
            {
              output_type: 'execute_result',
              execution_count: 1,
              data: {
                'text/html':
                  '<table class="dataframe"><thead><tr><th></th><th>Miasto</th><th>Wynik</th></tr></thead><tbody><tr><th>0</th><td>Kraków</td><td>98.4</td></tr><tr><th>1</th><td>Gdańsk</td><td>91.2</td></tr><tr><th>2</th><td>Łódź</td><td>87.9</td></tr></tbody></table>',
                'text/plain': '   Miasto  Wynik\n0  Kraków   98.4',
              },
              metadata: {},
            },
          ],
        },
        {
          cell_type: 'code',
          execution_count: 2,
          metadata: {},
          source: ['plt.plot(x, y)\nplt.title("Wykres 1")'],
          outputs: [
            {
              output_type: 'display_data',
              data: { 'image/svg+xml': makeSampleSvgPlot('Wykres przebiegu sygnału A') },
              metadata: {},
            },
            {
              output_type: 'display_data',
              data: { 'image/svg+xml': makeSampleSvgPlot('Wykres przebiegu sygnału B') },
              metadata: {},
            },
            {
              output_type: 'display_data',
              data: { 'image/svg+xml': makeSampleSvgPlot('Wykres przebiegu sygnału C') },
              metadata: {},
            },
          ],
        },
        {
          cell_type: 'code',
          execution_count: 3,
          metadata: {},
          source: ['1 / 0'],
          outputs: [
            {
              output_type: 'stream',
              name: 'stderr',
              text: ['UserWarning: Próba dzielenia przez zero w module testowym\n'],
            },
            {
              output_type: 'error',
              ename: 'ZeroDivisionError',
              evalue: 'division by zero',
              traceback: [
                '\x1b[1;31m---------------------------------------------------------------------------\x1b[0m',
                '\x1b[1;31mZeroDivisionError\x1b[0m                         Traceback (most recent call last)',
                'Cell \x1b[1;32mIn[3], line 1\x1b[0m\n\x1b[1;32m----> 1\x1b[0m \x1b[38;5;241m1\x1b[39m / \x1b[38;5;241m0\x1b[39m',
                '\x1b[1;31mZeroDivisionError\x1b[0m: division by zero',
              ],
            },
          ],
        },
      ],
    };

    const parsed1 = core.parseIpynbJson(JSON.stringify(standardIpynb), 'Sprawozdanie');
    const html1 = core.renderNotebookToHtml(parsed1, {
      notebookDir: tmpDir,
      title: 'Sprawozdanie',
      katexCss,
    });
    assert.ok(html1.includes('Zażółć gęślą jaźń'), 'HTML must preserve Polish UTF-8 characters');
    assert.ok(html1.includes('In&nbsp;[1]:'), 'HTML must render classic In [1]: prompt');
    assert.ok(html1.includes('Out[1]:'), 'HTML must render classic Out[1]: prompt');
    assert.ok(html1.includes('katex'), 'HTML must render KaTeX math formulas');
    assert.ok(!html1.includes('10%|'), 'Carriage return progress bar overwrite must collapse');
    assert.ok(html1.includes('100%|██████████| Gotowe!'), 'Final progress bar frame must remain');

    const previewIdx = process.argv.indexOf('--preview');
    if (previewIdx !== -1 && process.argv[previewIdx + 1]) {
      const previewOut = process.argv[previewIdx + 1];
      const tmpHtml = path.join(tmpDir, 'preview.html');
      fs.writeFileSync(tmpHtml, html1, 'utf8');
      const br = await puppeteer.launch({ executablePath: core.findBrowserExecutable(), headless: true });
      const pg = await br.newPage();
      await pg.setViewport({ width: 820, height: 900, deviceScaleFactor: 2 });
      await pg.goto(`file:///${tmpHtml.replace(/\\/g, '/')}`, { waitUntil: 'load' });
      await pg.screenshot({ path: previewOut, fullPage: true });
      await br.close();
    }

    const pdf1Path = path.join(tmpDir, 'standard.pdf');
    const stats1 = await core.exportNotebookToPdf(parsed1, pdf1Path, {
      notebookDir: tmpDir,
      title: 'Sprawozdanie',
      katexCss,
      displayHeader: false,
      displayFooter: true,
      marginsMm: { top: 14, right: 12, bottom: 16, left: 12 },
    });

    const pdf1Bytes = fs.readFileSync(pdf1Path);
    const pdf1Doc = await PDFDocument.load(pdf1Bytes);
    assert.strictEqual(
      pdf1Doc.getPageCount(),
      stats1.pageCount,
      `PDF page count (${pdf1Doc.getPageCount()}) must equal packed sheet count (${stats1.pageCount}) — zero blank spillover pages!`
    );
    assert.ok(pdf1Doc.getPageCount() >= 2, 'Multi-plot notebook should span at least 2 A4 pages');

    for (let i = 0; i < pdf1Doc.getPageCount(); i++) {
      const { width, height } = pdf1Doc.getPage(i).getSize();
      const wMm = ptToMm(width);
      const hMm = ptToMm(height);
      assert.ok(Math.abs(wMm - 210) < 1.0, `Page ${i + 1} width should be A4 210mm, got ${wMm.toFixed(2)}mm`);
      assert.ok(Math.abs(hMm - 297) < 1.0, `Page ${i + 1} height should be A4 297mm, got ${hMm.toFixed(2)}mm`);
    }
    console.log(
      `  -> OK! Standard PDF generated: ${pdf1Doc.getPageCount()} pages, all exact A4 (210mm x 297mm).`
    );

    // =========================================================================
    // TEST 2: Wide Code/Table + Tall Single Block Notebook
    // =========================================================================
    console.log('Test 2: Dynamic width expansion + per-page vertical expansion...');
    const wideCodeLine =
      'wynik_transformacji_macierzowej = bardzo_dluga_funkcja_analityczna(parametr_pierwszy=1024, parametr_drugi="tekst_bez_zawijania_w_bloku_kodu", tolerancja=1e-12, tryb="pelna_precyzja_numeryczna")';
    const wideCols = Array.from({ length: 16 }, (_, idx) => `Kolumna_Pomiarowa_${idx + 1}`);
    const wideTableHtml = `<table class="dataframe"><thead><tr>${wideCols
      .map((c) => `<th>${c}</th>`)
      .join('')}</tr></thead><tbody><tr>${wideCols
      .map((_, idx) => `<td>${(idx * 123.456).toFixed(3)}</td>`)
      .join('')}</tr></tbody></table>`;

    const tallCodeLines = Array.from(
      { length: 105 },
      (_, idx) => `krok_${String(idx + 1).padStart(3, '0')} = oblicz_wartosc_wiersza(${idx + 1}) # linia nr ${idx + 1}`
    ).join('\n');

    const dynamicIpynb = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { language_info: { name: 'python' } },
      cells: [
        {
          cell_type: 'markdown',
          metadata: {},
          source: ['# Strona pierwsza (standardowa wysokość A4, poszerzona szerokość)\nKrótki opis eksperymentu.'],
        },
        {
          cell_type: 'code',
          execution_count: 1,
          metadata: {},
          source: [wideCodeLine],
          outputs: [
            {
              output_type: 'execute_result',
              execution_count: 1,
              data: { 'text/html': wideTableHtml },
              metadata: {},
            },
          ],
        },
        {
          cell_type: 'markdown',
          metadata: {},
          source: ['## Sekcja z bardzo długim pojedynczym blokiem kodu (ponad wysokość A4)'],
        },
        {
          cell_type: 'code',
          execution_count: 2,
          metadata: {},
          source: [tallCodeLines],
          outputs: [],
        },
        {
          cell_type: 'markdown',
          metadata: {},
          source: ['## Powrót do standardowej wysokości A4 na kolejnej stronie\nPodsumowanie wyników końcowych.'],
        },
        {
          cell_type: 'code',
          execution_count: 3,
          metadata: {},
          source: ['print("Koniec raportu!")'],
          outputs: [{ output_type: 'stream', name: 'stdout', text: ['Koniec raportu!\n'] }],
        },
      ],
    };

    const parsed2 = core.parseIpynbJson(JSON.stringify(dynamicIpynb), 'Dynamiczny');
    const pdf2Path = path.join(tmpDir, 'dynamic.pdf');
    const stats2 = await core.exportNotebookToPdf(parsed2, pdf2Path, {
      notebookDir: tmpDir,
      title: 'Dynamiczny',
      katexCss,
      displayHeader: false,
      displayFooter: true,
      marginsMm: { top: 14, right: 12, bottom: 16, left: 12 },
    });

    const pdf2Doc = await PDFDocument.load(fs.readFileSync(pdf2Path));
    assert.strictEqual(
      pdf2Doc.getPageCount(),
      stats2.pageCount,
      `Dynamic PDF page count (${pdf2Doc.getPageCount()}) must equal packed sheet count (${stats2.pageCount})!`
    );
    assert.strictEqual(pdf2Doc.getPageCount(), 3, 'Expected 3 pages: normal A4 height, stretched tall page, normal A4 height');

    const p1 = pdf2Doc.getPage(0).getSize();
    const p2 = pdf2Doc.getPage(1).getSize();
    const p3 = pdf2Doc.getPage(2).getSize();

    const w1Mm = ptToMm(p1.width);
    const w2Mm = ptToMm(p2.width);
    const w3Mm = ptToMm(p3.width);
    const h1Mm = ptToMm(p1.height);
    const h2Mm = ptToMm(p2.height);
    const h3Mm = ptToMm(p3.height);

    console.log(
      `  -> Page dimensions: P1=${w1Mm.toFixed(1)}x${h1Mm.toFixed(1)}mm, P2=${w2Mm.toFixed(1)}x${h2Mm.toFixed(1)}mm, P3=${w3Mm.toFixed(1)}x${h3Mm.toFixed(1)}mm`
    );

    assert.ok(w1Mm > 240, `Expected expanded width > 240mm to fit wide table/code, got ${w1Mm.toFixed(1)}mm`);
    assert.ok(Math.abs(w1Mm - w2Mm) < 0.5 && Math.abs(w2Mm - w3Mm) < 0.5, 'All pages must share identical uniform width');
    assert.ok(Math.abs(h1Mm - 297) < 1.0, `Page 1 height should remain A4 (297mm), got ${h1Mm.toFixed(1)}mm`);
    assert.ok(h2Mm > 450, `Page 2 height should stretch dynamically (> 450mm) for 105-line code block, got ${h2Mm.toFixed(1)}mm`);
    assert.ok(Math.abs(h3Mm - 297) < 1.0, `Page 3 height should return to A4 (297mm), got ${h3Mm.toFixed(1)}mm`);

    console.log('ALL TESTS PASSED!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
