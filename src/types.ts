export type CellType = 'markdown' | 'code' | 'raw';

export interface NormalizedStreamOutput {
  outputType: 'stream';
  name: 'stdout' | 'stderr';
  text: string;
}

export interface NormalizedErrorOutput {
  outputType: 'error';
  ename: string;
  evalue: string;
  traceback: string[];
}

export interface NormalizedRichOutput {
  outputType: 'execute_result' | 'display_data';
  executionCount?: number | null;
  /** Map of MIME type -> string payload (base64 for binary images, raw text for html/svg/plain/latex/markdown) */
  data: Record<string, string>;
}

export type NormalizedOutput =
  | NormalizedStreamOutput
  | NormalizedErrorOutput
  | NormalizedRichOutput;

export interface NormalizedCell {
  cellType: CellType;
  source: string;
  language?: string;
  executionCount?: number | null;
  /** Map of attachment filename -> { mimeType: base64Data } */
  attachments?: Record<string, Record<string, string>>;
  outputs: NormalizedOutput[];
}

export interface NormalizedNotebook {
  cells: NormalizedCell[];
  language: string;
  title: string;
}

export interface PageMarginsMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface RenderHtmlOptions {
  notebookDir: string;
  title: string;
  customCssContents?: string[];
  /** Embedded KaTeX CSS with base64 WOFF2 fonts */
  katexCss: string;
}

export interface ExportPdfOptions extends RenderHtmlOptions {
  executablePath?: string;
  displayHeader: boolean;
  displayFooter: boolean;
  marginsMm: PageMarginsMm;
  exportDateStr?: string;
}
