# Jupyter PDF

A lightweight VS Code extension (inspired by **Markdown PDF**) that exports **Jupyter Notebooks (`.ipynb`)** directly to **PDF** and standalone **HTML** — with zero Python, `nbconvert`, or LaTeX installation required.

## Features

- **Zero Python & LaTeX Setup** — Renders notebooks 100% offline and prints to PDF using your locally installed Google Chrome, Microsoft Edge, Brave, or Chromium browser.
- **Classic Jupyter Notebook Look** — Bordered code cells with syntax highlighting, left-hand `In [1]:` and `Out[1]:` prompts, HTML tables (e.g. Pandas DataFrames & Styler), PNG/SVG/JPEG plots, cell `attachment:` images, ANSI terminal colors in logs/tracebacks, and offline LaTeX math via **KaTeX**.
- **Smart Dynamic Page Sizing (No Wrapping, No Split Blocks)**:
  - Uses **A4** (`210 × 297 mm`) as the base page format with discrete `1 / N` page numbering at the bottom.
  - Code lines are **never wrapped** — if a notebook contains wide code blocks, wide tables, or large plots, all PDF pages automatically widen uniformly (minimum A4) so nothing is clipped.
  - Individual blocks (code frames, plots, tables, console outputs) are **never sliced across page breaks**. If a single block is taller than an A4 page, **only that page** dynamically stretches vertically to fit it intact.
- **Live Editor Support** — Exports unsaved changes and freshly executed outputs directly from an open VS Code Notebook Editor.

## Usage

1. **Notebook Editor Toolbar**: Click the PDF icon in the top-right toolbar of any open `.ipynb` file (HTML export is available under the toolbar `...` menu).
2. **Explorer Context Menu**: Right-click any `.ipynb` file in the File Explorer and select `Jupyter PDF: Export (pdf)` or `Jupyter PDF: Export (html)`.
3. **Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`)**: Run `Jupyter PDF: Export (pdf)` or `Jupyter PDF: Export (html)`.

The exported file is saved automatically next to the `.ipynb` file with the same base name, followed by a notification with a quick **Open** button.

## Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `jupyter-pdf.executablePath` | `""` | Custom path to a Chrome / Edge / Chromium executable (auto-detected if empty). |
| `jupyter-pdf.outputDirectory` | `""` | Output folder for generated PDF/HTML files (defaults to the `.ipynb` folder). |
| `jupyter-pdf.displayFooter` | `true` | Show discrete `1 / N` page numbers at the bottom of PDF pages. |
| `jupyter-pdf.displayHeader` | `false` | Show notebook title and date at the top of PDF pages. |
| `jupyter-pdf.margins.top` | `"14mm"` | Top PDF page margin. |
| `jupyter-pdf.margins.bottom` | `"16mm"` | Bottom PDF page margin. |
| `jupyter-pdf.margins.left` | `"12mm"` | Left PDF page margin. |
| `jupyter-pdf.margins.right` | `"12mm"` | Right PDF page margin. |
| `jupyter-pdf.styles` | `[]` | Additional CSS files (absolute or workspace-relative) applied when rendering. |

## Development

```bash
npm install
npm run typecheck
npm test
npm run package
```

## License

MIT
