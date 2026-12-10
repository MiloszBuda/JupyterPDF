import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { renderNotebookToHtml } from './htmlRenderer';
import { parseIpynbJson } from './notebookParser';
import { exportNotebookToPdf, parseLengthToMm } from './pdfExporter';
import { loadKatexCss } from './styles';
import { ExportPdfOptions, NormalizedNotebook } from './types';
import { notebookDocumentToNormalized } from './vscodeNotebookAdapter';

interface ResolvedTarget {
  uri: vscode.Uri;
  notebookDoc?: vscode.NotebookDocument;
}

async function resolveTargetNotebook(arg?: unknown): Promise<ResolvedTarget | undefined> {
  // 1. Triggered from notebook editor title toolbar: VS Code may pass { notebookEditor } or Uri
  if (arg && typeof arg === 'object') {
    const maybeObj = arg as Record<string, unknown>;
    if (maybeObj.notebookEditor && typeof maybeObj.notebookEditor === 'object') {
      const nbEditor = maybeObj.notebookEditor as vscode.NotebookEditor;
      if (nbEditor.notebook) {
        return { uri: nbEditor.notebook.uri, notebookDoc: nbEditor.notebook };
      }
    }
    if (arg instanceof vscode.Uri || (typeof maybeObj.fsPath === 'string' && typeof maybeObj.scheme === 'string')) {
      const uri = arg as vscode.Uri;
      const openDoc = vscode.workspace.notebookDocuments.find(
        (d) => d.uri.toString() === uri.toString()
      );
      return { uri, notebookDoc: openDoc };
    }
  }

  // 2. Active notebook editor
  if (vscode.window.activeNotebookEditor?.notebook) {
    const nb = vscode.window.activeNotebookEditor.notebook;
    if (nb.notebookType === 'jupyter-notebook' || nb.uri.fsPath.toLowerCase().endsWith('.ipynb')) {
      return { uri: nb.uri, notebookDoc: nb };
    }
  }

  // 3. Active text editor opened on an .ipynb file
  if (vscode.window.activeTextEditor?.document.uri.fsPath.toLowerCase().endsWith('.ipynb')) {
    const uri = vscode.window.activeTextEditor.document.uri;
    const openDoc = vscode.workspace.notebookDocuments.find(
      (d) => d.uri.toString() === uri.toString()
    );
    return { uri, notebookDoc: openDoc };
  }

  // 4. Fallback when invoked from Command Palette with no focused notebook: search workspace .ipynb files
  const foundFiles = await vscode.workspace.findFiles('**/*.ipynb', '**/node_modules/**', 50);
  if (foundFiles.length === 1) {
    const uri = foundFiles[0];
    const openDoc = vscode.workspace.notebookDocuments.find(
      (d) => d.uri.toString() === uri.toString()
    );
    return { uri, notebookDoc: openDoc };
  }

  if (foundFiles.length > 1) {
    const picked = await vscode.window.showQuickPick(
      foundFiles.map((u) => ({
        label: path.basename(u.fsPath),
        description: vscode.workspace.asRelativePath(u, false),
        uri: u,
      })),
      { placeHolder: 'Select a Jupyter Notebook (.ipynb) to export' }
    );
    if (!picked) return undefined;
    const openDoc = vscode.workspace.notebookDocuments.find(
      (d) => d.uri.toString() === picked.uri.toString()
    );
    return { uri: picked.uri, notebookDoc: openDoc };
  }

  // 5. File picker dialog if workspace has no .ipynb files
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    filters: { 'Jupyter Notebook': ['ipynb'] },
    openLabel: 'Select notebook to export',
  });
  if (selected && selected[0]) {
    const uri = selected[0];
    const openDoc = vscode.workspace.notebookDocuments.find(
      (d) => d.uri.toString() === uri.toString()
    );
    return { uri, notebookDoc: openDoc };
  }

  return undefined;
}

function loadCustomStyles(stylePaths: string[], notebookDir: string, workspaceRoot?: string): string[] {
  const contents: string[] = [];
  for (const rawPath of stylePaths) {
    if (!rawPath || typeof rawPath !== 'string') continue;
    const candidates = path.isAbsolute(rawPath)
      ? [rawPath]
      : [
          workspaceRoot ? path.resolve(workspaceRoot, rawPath) : '',
          path.resolve(notebookDir, rawPath),
        ].filter(Boolean);

    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        contents.push(fs.readFileSync(candidate, 'utf8'));
        break;
      }
    }
  }
  return contents;
}

function resolveOutputFilePath(
  sourceUri: vscode.Uri,
  ext: '.pdf' | '.html',
  configuredOutputDir: string,
  workspaceRoot?: string
): string {
  const sourcePath = sourceUri.fsPath;
  const sourceDir = path.dirname(sourcePath);
  const baseName = path.basename(sourcePath, path.extname(sourcePath));

  let targetDir = sourceDir;
  if (configuredOutputDir && configuredOutputDir.trim()) {
    const trimmed = configuredOutputDir.trim();
    targetDir = path.isAbsolute(trimmed)
      ? trimmed
      : path.resolve(workspaceRoot || sourceDir, trimmed);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  return path.join(targetDir, `${baseName}${ext}`);
}

async function runExport(
  context: vscode.ExtensionContext,
  format: 'pdf' | 'html',
  arg?: unknown
): Promise<void> {
  const target = await resolveTargetNotebook(arg);
  if (!target) {
    return;
  }

  if (target.uri.scheme !== 'file') {
    vscode.window.showWarningMessage(
      'Jupyter PDF: Please save the untitled .ipynb file to disk before exporting.'
    );
    return;
  }

  const sourcePath = target.uri.fsPath;
  const notebookDir = path.dirname(sourcePath);
  const baseTitle = path.basename(sourcePath, path.extname(sourcePath));
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(target.uri)?.uri.fsPath;

  const config = vscode.workspace.getConfiguration('jupyter-pdf', target.uri);
  const executablePath = config.get<string>('executablePath', '');
  const configuredOutDir = config.get<string>('outputDirectory', '');
  const displayFooter = config.get<boolean>('displayFooter', true);
  const displayHeader = config.get<boolean>('displayHeader', false);
  const marginTop = parseLengthToMm(config.get<string>('margins.top', '14mm'), 14);
  const marginBottom = parseLengthToMm(config.get<string>('margins.bottom', '16mm'), 16);
  const marginLeft = parseLengthToMm(config.get<string>('margins.left', '12mm'), 12);
  const marginRight = parseLengthToMm(config.get<string>('margins.right', '12mm'), 12);
  const stylePaths = config.get<string[]>('styles', []);

  const ext = format === 'pdf' ? '.pdf' : '.html';
  const outputPath = resolveOutputFilePath(target.uri, ext, configuredOutDir, workspaceFolder);
  const outputFileName = path.basename(outputPath);

  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Jupyter PDF: Exporting "${path.basename(sourcePath)}" to ${format.toUpperCase()}...`,
        cancellable: false,
      },
      async () => {
        let notebook: NormalizedNotebook;
        if (target.notebookDoc) {
          notebook = notebookDocumentToNormalized(target.notebookDoc, baseTitle);
        } else {
          const rawJson = fs.readFileSync(sourcePath, 'utf8');
          notebook = parseIpynbJson(rawJson, baseTitle);
        }

        const katexCss = loadKatexCss(context.extensionPath);
        const customCssContents = loadCustomStyles(stylePaths, notebookDir, workspaceFolder);

        const options: ExportPdfOptions = {
          notebookDir,
          title: baseTitle,
          katexCss,
          customCssContents,
          executablePath,
          displayHeader,
          displayFooter,
          marginsMm: {
            top: marginTop,
            right: marginRight,
            bottom: marginBottom,
            left: marginLeft,
          },
        };

        if (format === 'html') {
          const html = renderNotebookToHtml(notebook, options);
          fs.writeFileSync(outputPath, html, 'utf8');
        } else {
          await exportNotebookToPdf(notebook, outputPath, options);
        }
      }
    );

    const action = await vscode.window.showInformationMessage(
      `Jupyter PDF: Saved ${outputFileName}`,
      'Open',
      'Reveal in Folder'
    );

    if (action === 'Open') {
      await vscode.env.openExternal(vscode.Uri.file(outputPath));
    } else if (action === 'Reveal in Folder') {
      await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(outputPath));
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Jupyter PDF — export failed: ${message}`);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('jupyter-pdf.exportPdf', (arg?: unknown) =>
      runExport(context, 'pdf', arg)
    ),
    vscode.commands.registerCommand('jupyter-pdf.exportHtml', (arg?: unknown) =>
      runExport(context, 'html', arg)
    )
  );
}

export function deactivate(): void {
  // Nothing to clean up
}
