import {
  CellType,
  NormalizedCell,
  NormalizedNotebook,
  NormalizedOutput,
  NormalizedStreamOutput,
} from './types';

function joinMultiline(val: unknown): string {
  if (typeof val === 'string') {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => (typeof item === 'string' ? item : String(item ?? ''))).join('');
  }
  if (val && typeof val === 'object') {
    return JSON.stringify(val, null, 2);
  }
  return '';
}

export function mergeConsecutiveStreams(outputs: NormalizedOutput[]): NormalizedOutput[] {
  const merged: NormalizedOutput[] = [];
  for (const out of outputs) {
    const prev = merged[merged.length - 1];
    if (
      out.outputType === 'stream' &&
      prev &&
      prev.outputType === 'stream' &&
      prev.name === out.name
    ) {
      (prev as NormalizedStreamOutput).text += out.text;
    } else {
      merged.push(out);
    }
  }
  return merged;
}

function parseOutputs(rawOutputs: unknown[]): NormalizedOutput[] {
  const result: NormalizedOutput[] = [];
  for (const raw of rawOutputs) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const outputType = obj.output_type;

    if (outputType === 'stream') {
      const name = obj.name === 'stderr' ? 'stderr' : 'stdout';
      const text = joinMultiline(obj.text);
      result.push({ outputType: 'stream', name, text });
    } else if (outputType === 'error') {
      const ename = typeof obj.ename === 'string' ? obj.ename : 'Error';
      const evalue = typeof obj.evalue === 'string' ? obj.evalue : '';
      const tbRaw = Array.isArray(obj.traceback) ? obj.traceback : [];
      const traceback = tbRaw.map((line) => (typeof line === 'string' ? line : String(line ?? '')));
      result.push({ outputType: 'error', ename, evalue, traceback });
    } else if (outputType === 'execute_result' || outputType === 'display_data') {
      const dataObj = (obj.data && typeof obj.data === 'object' ? obj.data : {}) as Record<
        string,
        unknown
      >;
      const normalizedData: Record<string, string> = {};
      for (const [mime, payload] of Object.entries(dataObj)) {
        if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
          normalizedData[mime] = joinMultiline(payload).replace(/\s+/g, '');
        } else {
          normalizedData[mime] = joinMultiline(payload);
        }
      }
      const executionCount =
        typeof obj.execution_count === 'number' ? obj.execution_count : null;
      result.push({
        outputType,
        executionCount,
        data: normalizedData,
      });
    }
  }
  return mergeConsecutiveStreams(result);
}

function parseAttachments(
  rawAttachments: unknown
): Record<string, Record<string, string>> | undefined {
  if (!rawAttachments || typeof rawAttachments !== 'object') {
    return undefined;
  }
  const result: Record<string, Record<string, string>> = {};
  for (const [filename, mimeMap] of Object.entries(rawAttachments as Record<string, unknown>)) {
    if (!mimeMap || typeof mimeMap !== 'object') continue;
    result[filename] = {};
    for (const [mime, b64] of Object.entries(mimeMap as Record<string, unknown>)) {
      result[filename][mime] = joinMultiline(b64).replace(/\s+/g, '');
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function parseIpynbJson(jsonContent: string, title = 'Notebook'): NormalizedNotebook {
  const parsed = JSON.parse(jsonContent) as Record<string, unknown>;
  const metadata = (parsed.metadata && typeof parsed.metadata === 'object'
    ? parsed.metadata
    : {}) as Record<string, unknown>;

  const kernelspec = (metadata.kernelspec && typeof metadata.kernelspec === 'object'
    ? metadata.kernelspec
    : {}) as Record<string, unknown>;
  const languageInfo = (metadata.language_info && typeof metadata.language_info === 'object'
    ? metadata.language_info
    : {}) as Record<string, unknown>;

  const language =
    (typeof languageInfo.name === 'string' && languageInfo.name) ||
    (typeof kernelspec.language === 'string' && kernelspec.language) ||
    'python';

  // Support both nbformat v4 (parsed.cells) and legacy nbformat v3 (parsed.worksheets[0].cells)
  let rawCells: unknown[] = [];
  if (Array.isArray(parsed.cells)) {
    rawCells = parsed.cells;
  } else if (Array.isArray(parsed.worksheets)) {
    for (const ws of parsed.worksheets) {
      if (ws && typeof ws === 'object' && Array.isArray((ws as Record<string, unknown>).cells)) {
        rawCells.push(...((ws as Record<string, unknown>).cells as unknown[]));
      }
    }
  }

  const cells: NormalizedCell[] = [];
  for (const rawCell of rawCells) {
    if (!rawCell || typeof rawCell !== 'object') continue;
    const c = rawCell as Record<string, unknown>;
    const rawType = typeof c.cell_type === 'string' ? c.cell_type : 'code';
    let cellType: CellType = 'code';
    if (rawType === 'markdown' || rawType === 'heading') {
      cellType = 'markdown';
    } else if (rawType === 'raw') {
      cellType = 'raw';
    }

    let source = joinMultiline(c.source ?? c.input ?? '');
    if (rawType === 'heading') {
      const level = typeof c.level === 'number' ? Math.max(1, Math.min(6, c.level)) : 1;
      source = `${'#'.repeat(level)} ${source}`;
    }

    const executionCount =
      typeof c.execution_count === 'number'
        ? c.execution_count
        : typeof c.prompt_number === 'number'
        ? c.prompt_number
        : null;

    const rawOutputs = Array.isArray(c.outputs) ? c.outputs : [];
    const outputs = cellType === 'code' ? parseOutputs(rawOutputs) : [];
    const attachments = parseAttachments(c.attachments);

    cells.push({
      cellType,
      source,
      language,
      executionCount,
      attachments,
      outputs,
    });
  }

  return {
    cells,
    language,
    title,
  };
}
