import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { mergeConsecutiveStreams, parseIpynbJson } from './notebookParser';
import {
  CellType,
  NormalizedCell,
  NormalizedNotebook,
  NormalizedOutput,
} from './types';

function bufferToBase64Image(buf: Buffer): string {
  // Check common binary image magic headers:
  // PNG: 89 50 4E 47, JPEG: FF D8 FF, GIF: 47 49 46 38, WEBP: 52 49 46 46 ("RIFF")
  const isPng =
    buf.length > 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  const isJpeg =
    buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isGif =
    buf.length > 4 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38;
  const isWebp =
    buf.length > 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46;

  if (isPng || isJpeg || isGif || isWebp) {
    return buf.toString('base64');
  }

  // Check if already ASCII base64 string
  const asUtf8 = buf.toString('utf8').trim();
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(asUtf8) && asUtf8.length % 4 === 0) {
    return asUtf8.replace(/\s+/g, '');
  }

  return buf.toString('base64');
}

function extractAttachmentsFromMetadata(
  meta: Record<string, unknown> | undefined
): Record<string, Record<string, string>> | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const raw =
    (meta.attachments as Record<string, unknown> | undefined) ??
    ((meta.custom as Record<string, unknown> | undefined)?.attachments as
      | Record<string, unknown>
      | undefined);
  if (!raw || typeof raw !== 'object') return undefined;

  const result: Record<string, Record<string, string>> = {};
  for (const [name, mimeObj] of Object.entries(raw)) {
    if (!mimeObj || typeof mimeObj !== 'object') continue;
    result[name] = {};
    for (const [mime, val] of Object.entries(mimeObj as Record<string, unknown>)) {
      if (typeof val === 'string') {
        result[name][mime] = val.replace(/\s+/g, '');
      } else if (Array.isArray(val)) {
        result[name][mime] = val.join('').replace(/\s+/g, '');
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function notebookDocumentToNormalized(
  doc: vscode.NotebookDocument,
  fallbackTitle?: string
): NormalizedNotebook {
  const title =
    fallbackTitle ||
    path.basename(doc.uri.fsPath || 'Notebook', path.extname(doc.uri.fsPath || ''));

  // If saved cleanly on disk, parse .ipynb JSON directly for 100% raw nbformat fidelity
  if (!doc.isDirty && doc.uri.scheme === 'file' && fs.existsSync(doc.uri.fsPath)) {
    try {
      const rawJson = fs.readFileSync(doc.uri.fsPath, 'utf8');
      return parseIpynbJson(rawJson, title);
    } catch {
      // Fall through to live in-memory extraction
    }
  }

  // Also load disk attachments as fallback if file exists on disk while dirty
  let diskFallback: NormalizedNotebook | null = null;
  if (doc.uri.scheme === 'file' && fs.existsSync(doc.uri.fsPath)) {
    try {
      diskFallback = parseIpynbJson(fs.readFileSync(doc.uri.fsPath, 'utf8'), title);
    } catch {
      diskFallback = null;
    }
  }

  const docMeta = (doc.metadata ?? {}) as Record<string, unknown>;
  const customMeta = (docMeta.custom ?? docMeta) as Record<string, unknown>;
  const metadataRoot = (customMeta.metadata ?? customMeta) as Record<string, unknown>;
  const langInfo = (metadataRoot.language_info ?? {}) as Record<string, unknown>;
  const kernelSpec = (metadataRoot.kernelspec ?? {}) as Record<string, unknown>;

  const notebookLang =
    (typeof langInfo.name === 'string' && langInfo.name) ||
    (typeof kernelSpec.language === 'string' && kernelSpec.language) ||
    diskFallback?.language ||
    'python';

  const cells: NormalizedCell[] = [];
  const vsCells = doc.getCells();

  for (let idx = 0; idx < vsCells.length; idx++) {
    const c = vsCells[idx];
    const cellMeta = (c.metadata ?? {}) as Record<string, unknown>;
    const rawCellType =
      (cellMeta.custom as Record<string, unknown> | undefined)?.cell_type ??
      cellMeta.cell_type;

    let cellType: CellType =
      c.kind === vscode.NotebookCellKind.Markup ? 'markdown' : 'code';
    if (rawCellType === 'raw' || c.document.languageId === 'raw') {
      cellType = 'raw';
    }

    const source = c.document.getText();
    const language =
      c.kind === vscode.NotebookCellKind.Code
        ? c.document.languageId || notebookLang
        : undefined;
    const executionCount = c.executionSummary?.executionOrder ?? null;

    const attachments =
      extractAttachmentsFromMetadata(cellMeta) ??
      diskFallback?.cells[idx]?.attachments;

    const rawOutputs: NormalizedOutput[] = [];

    if (cellType === 'code') {
      for (const out of c.outputs) {
        const outMeta = (out.metadata ?? {}) as Record<string, unknown>;
        const stdoutItem = out.items.find(
          (it) => it.mime === 'application/vnd.code.notebook.stdout'
        );
        const stderrItem = out.items.find(
          (it) => it.mime === 'application/vnd.code.notebook.stderr'
        );
        const errorItem = out.items.find(
          (it) => it.mime === 'application/vnd.code.notebook.error'
        );

        if (stdoutItem) {
          rawOutputs.push({
            outputType: 'stream',
            name: 'stdout',
            text: Buffer.from(stdoutItem.data).toString('utf8'),
          });
          continue;
        }

        if (stderrItem) {
          rawOutputs.push({
            outputType: 'stream',
            name: 'stderr',
            text: Buffer.from(stderrItem.data).toString('utf8'),
          });
          continue;
        }

        if (errorItem) {
          const rawErrStr = Buffer.from(errorItem.data).toString('utf8');
          try {
            const errObj = JSON.parse(rawErrStr) as {
              name?: string;
              message?: string;
              stack?: string;
            };
            const ename = errObj.name || 'Error';
            const evalue = errObj.message || '';
            const traceback = errObj.stack
              ? errObj.stack.split(/\r?\n/)
              : [`${ename}: ${evalue}`];
            rawOutputs.push({ outputType: 'error', ename, evalue, traceback });
          } catch {
            rawOutputs.push({
              outputType: 'error',
              ename: 'Error',
              evalue: rawErrStr,
              traceback: rawErrStr.split(/\r?\n/),
            });
          }
          continue;
        }

        // Rich output (execute_result or display_data)
        const dataMap: Record<string, string> = {};
        for (const item of out.items) {
          const buf = Buffer.from(item.data);
          if (item.mime.startsWith('image/') && item.mime !== 'image/svg+xml') {
            dataMap[item.mime] = bufferToBase64Image(buf);
          } else {
            dataMap[item.mime] = buf.toString('utf8');
          }
        }

        if (Object.keys(dataMap).length > 0) {
          const metaOutputType = outMeta.outputType;
          const outputType =
            metaOutputType === 'execute_result' ||
            typeof outMeta.executionCount === 'number'
              ? 'execute_result'
              : 'display_data';
          const outExecCount =
            typeof outMeta.executionCount === 'number'
              ? outMeta.executionCount
              : executionCount;
          rawOutputs.push({
            outputType,
            executionCount: outExecCount,
            data: dataMap,
          });
        }
      }
    }

    cells.push({
      cellType,
      source,
      language,
      executionCount,
      attachments,
      outputs: mergeConsecutiveStreams(rawOutputs),
    });
  }

  return {
    cells,
    language: notebookLang,
    title,
  };
}
