const ANSI_16_FG: Record<number, string> = {
  30: '#2e3436', // black
  31: '#c62828', // red
  32: '#2e7d32', // green
  33: '#b26a00', // yellow/amber (darkened for readability on light paper)
  34: '#1565c0', // blue
  35: '#8e24aa', // magenta
  36: '#00838f', // cyan
  37: '#5f6368', // light gray
  90: '#757575', // bright black (gray)
  91: '#e53935', // bright red
  92: '#43a047', // bright green
  93: '#d97706', // bright yellow
  94: '#1e88e5', // bright blue
  95: '#ab47bc', // bright magenta
  96: '#00acc1', // bright cyan
  97: '#424242', // bright white (readable on white background)
};

const ANSI_16_BG: Record<number, string> = {
  40: '#e0e0e0',
  41: '#ffcdd2',
  42: '#c8e6c9',
  43: '#fff9c4',
  44: '#bbdefb',
  45: '#e1bee7',
  46: '#b2ebf2',
  47: '#f5f5f5',
  100: '#bdbdbd',
  101: '#ef9a9a',
  102: '#a5d6a7',
  103: '#fff59d',
  104: '#90caf9',
  105: '#ce93d8',
  106: '#80deea',
  107: '#ffffff',
};

function ansi256ToHex(n: number): string {
  if (n < 0 || n > 255) {
    return '#000000';
  }
  const base16 = [
    '#000000', '#aa0000', '#008800', '#aa5500',
    '#0000aa', '#aa00aa', '#008888', '#888888',
    '#555555', '#e53935', '#43a047', '#d97706',
    '#1e88e5', '#ab47bc', '#00acc1', '#333333',
  ];
  if (n < 16) {
    return base16[n];
  }
  if (n >= 232) {
    const gray = 8 + (n - 232) * 10;
    const hex = gray.toString(16).padStart(2, '0');
    return `#${hex}${hex}${hex}`;
  }
  const idx = n - 16;
  const rIdx = Math.floor(idx / 36);
  const gIdx = Math.floor((idx % 36) / 6);
  const bIdx = idx % 6;
  const levels = [0, 95, 135, 175, 215, 255];
  const r = levels[rIdx].toString(16).padStart(2, '0');
  const g = levels[gIdx].toString(16).padStart(2, '0');
  const b = levels[bIdx].toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Simulates terminal carriage-return (\r) line overwrites (e.g. tqdm / Keras progress bars)
 * while normalizing \r\n to \n.
 */
function normalizeCarriageReturns(input: string): string {
  const normalizedCrlf = input.replace(/\r\n/g, '\n');
  if (!normalizedCrlf.includes('\r')) {
    return normalizedCrlf;
  }
  return normalizedCrlf
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) {
        return line;
      }
      const segments = line.split('\r');
      // Keep last non-empty segment, or empty if trailing \r cleared line
      let buffer = '';
      for (const seg of segments) {
        if (seg.length === 0) {
          continue;
        }
        if (seg.length >= buffer.length) {
          buffer = seg;
        } else {
          buffer = seg + buffer.slice(seg.length);
        }
      }
      return buffer;
    })
    .join('\n');
}

interface AnsiState {
  fg?: string;
  bg?: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

function stateToStyle(s: AnsiState): string {
  const parts: string[] = [];
  if (s.fg) parts.push(`color:${s.fg}`);
  if (s.bg) parts.push(`background-color:${s.bg}`);
  if (s.bold) parts.push('font-weight:700');
  if (s.dim) parts.push('opacity:0.75');
  if (s.italic) parts.push('font-style:italic');
  const dec: string[] = [];
  if (s.underline) dec.push('underline');
  if (s.strike) dec.push('line-through');
  if (dec.length > 0) parts.push(`text-decoration:${dec.join(' ')}`);
  return parts.join(';');
}

export function ansiToHtml(raw: string): string {
  const cleaned = normalizeCarriageReturns(raw);
  // Strip non-SGR CSI sequences (cursor moves, clear line, OSC sequences)
  const stripped = cleaned
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, '');

  const state: AnsiState = {
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strike: false,
  };

  let result = '';
  let spanOpen = false;
  const regex = /\x1b\[([0-9;]*)m/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const appendText = (chunk: string) => {
    if (!chunk) return;
    const style = stateToStyle(state);
    if (style) {
      if (spanOpen) {
        result += '</span>';
      }
      result += `<span style="${style}">${escapeHtml(chunk)}`;
      spanOpen = true;
    } else {
      if (spanOpen) {
        result += '</span>';
        spanOpen = false;
      }
      result += escapeHtml(chunk);
    }
  };

  while ((match = regex.exec(stripped)) !== null) {
    if (match.index > lastIndex) {
      appendText(stripped.slice(lastIndex, match.index));
    }
    lastIndex = regex.lastIndex;

    const codesStr = match[1];
    const codes = codesStr === '' ? [0] : codesStr.split(';').map((c) => parseInt(c || '0', 10));

    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) {
        state.fg = undefined;
        state.bg = undefined;
        state.bold = false;
        state.dim = false;
        state.italic = false;
        state.underline = false;
        state.strike = false;
      } else if (code === 1) {
        state.bold = true;
      } else if (code === 2) {
        state.dim = true;
      } else if (code === 3) {
        state.italic = true;
      } else if (code === 4) {
        state.underline = true;
      } else if (code === 9) {
        state.strike = true;
      } else if (code === 21 || code === 22) {
        state.bold = false;
        state.dim = false;
      } else if (code === 23) {
        state.italic = false;
      } else if (code === 24) {
        state.underline = false;
      } else if (code === 29) {
        state.strike = false;
      } else if (code === 39) {
        state.fg = undefined;
      } else if (code === 49) {
        state.bg = undefined;
      } else if (ANSI_16_FG[code]) {
        state.fg = ANSI_16_FG[code];
      } else if (ANSI_16_BG[code]) {
        state.bg = ANSI_16_BG[code];
      } else if (code === 38 || code === 48) {
        const isFg = code === 38;
        const mode = codes[i + 1];
        if (mode === 5 && typeof codes[i + 2] === 'number') {
          const hex = ansi256ToHex(codes[i + 2]);
          if (isFg) state.fg = hex;
          else state.bg = hex;
          i += 2;
        } else if (
          mode === 2 &&
          typeof codes[i + 2] === 'number' &&
          typeof codes[i + 3] === 'number' &&
          typeof codes[i + 4] === 'number'
        ) {
          const r = Math.max(0, Math.min(255, codes[i + 2]));
          const g = Math.max(0, Math.min(255, codes[i + 3]));
          const b = Math.max(0, Math.min(255, codes[i + 4]));
          const rgb = `rgb(${r},${g},${b})`;
          if (isFg) state.fg = rgb;
          else state.bg = rgb;
          i += 4;
        }
      }
    }
  }

  if (lastIndex < stripped.length) {
    appendText(stripped.slice(lastIndex));
  }
  if (spanOpen) {
    result += '</span>';
  }
  return result;
}
