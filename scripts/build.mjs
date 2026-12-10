import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as zlib from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function buildInlineKatexCss() {
  const katexDistDir = path.join(rootDir, 'node_modules', 'katex', 'dist');
  const rawCssPath = path.join(katexDistDir, 'katex.min.css');
  const rawCss = fs.readFileSync(rawCssPath, 'utf8');

  const inlined = rawCss.replace(
    /src:\s*url\((fonts\/[^)]+\.woff2)\)\s*format\(["']woff2["']\)(?:\s*,\s*url\([^)]+\)\s*format\(["'][^"']+["']\))*/g,
    (_full, relFontPath) => {
      const absFont = path.resolve(katexDistDir, relFontPath);
      if (fs.existsSync(absFont)) {
        const b64 = fs.readFileSync(absFont).toString('base64');
        return `src:url(data:font/woff2;base64,${b64}) format("woff2")`;
      }
      return _full;
    }
  );

  const outAssetsDir = path.join(rootDir, 'dist', 'assets');
  fs.mkdirSync(outAssetsDir, { recursive: true });
  fs.writeFileSync(path.join(outAssetsDir, 'katex-inline.css'), inlined, 'utf8');
}

/**
 * Generates a crisp 128x128 RGBA PNG icon (Jupyter orange + PDF badge look) without external image deps
 */
function ensureExtensionIcon() {
  const iconPath = path.join(rootDir, 'images', 'icon.png');
  if (fs.existsSync(iconPath)) {
    return;
  }
  fs.mkdirSync(path.dirname(iconPath), { recursive: true });

  const W = 128;
  const H = 128;
  const raw = Buffer.alloc(H * (1 + W * 4));

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const offset = y * (1 + W * 4) + 1 + x * 4;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
    raw[offset + 3] = a;
  };

  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // PNG filter type 0 (None)
    for (let x = 0; x < W; x++) {
      // Rounded card background
      const dx = Math.max(0, Math.max(18 - x, x - (W - 19)));
      const dy = Math.max(0, Math.max(18 - y, y - (H - 19)));
      const dist = Math.hypot(dx, dy);
      if (dist > 14) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      // Clean white document sheet on deep slate/orange accent background
      setPixel(x, y, 243, 118, 38, 255); // Jupyter orange card (#F37626)

      // Inner white paper page (x: 24..104, y: 18..110)
      if (x >= 24 && x <= 104 && y >= 18 && y <= 110) {
        // Folded top-right corner
        if (x > 84 && y < 38 && x - 84 > y - 18) {
          setPixel(x, y, 243, 118, 38, 255);
        } else if (x >= 84 && y <= 38) {
          setPixel(x, y, 226, 232, 240, 255);
        } else {
          setPixel(x, y, 255, 255, 255, 255);
        }
      }

      // Classic Jupyter In [ ]: blue prompt bar + code block lines
      if (y >= 44 && y <= 58) {
        if (x >= 32 && x <= 42) {
          setPixel(x, y, 48, 63, 159, 255); // Indigo In[]:
        } else if (x >= 47 && x <= 94) {
          setPixel(x, y, 241, 245, 249, 255);
          if (y === 44 || y === 58 || x === 47 || x === 94) {
            setPixel(x, y, 203, 213, 225, 255);
          }
        }
      }

      // Red PDF banner across bottom of paper
      if (x >= 18 && x <= 110 && y >= 74 && y <= 98) {
        setPixel(x, y, 216, 67, 21, 255); // Out[] / PDF vermilion (#D84315)
      }
    }
  }

  // Draw crisp pixel letters "PDF" in white on the red banner (y: 79..93)
  const glyphs = {
    P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
    F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  };
  const drawGlyph = (mat, startX, startY, scale) => {
    for (let r = 0; r < mat.length; r++) {
      for (let c = 0; c < mat[r].length; c++) {
        if (mat[r][c] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              setPixel(startX + c * scale + sx, startY + r * scale + sy, 255, 255, 255, 255);
            }
          }
        }
      }
    }
  };
  drawGlyph(glyphs.P, 37, 79, 2);
  drawGlyph(glyphs.D, 57, 79, 2);
  drawGlyph(glyphs.F, 77, 79, 2);

  // Encode valid PNG chunks
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, crcInput, crcBuf]);
  };

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idatData = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idatData),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);

  fs.writeFileSync(iconPath, png);
}

async function main() {
  const isWatch = process.argv.includes('--watch');

  ensureExtensionIcon();
  buildInlineKatexCss();

  const buildOptions = {
    entryPoints: [path.join(rootDir, 'src', 'extension.ts')],
    bundle: true,
    outfile: path.join(rootDir, 'dist', 'extension.js'),
    external: ['vscode', 'bufferutil', 'utf-8-validate'],
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  };

  if (isWatch) {
    const ctx = await esbuild.context(buildOptions);
    await ctx.watch();
    console.log('Watching for changes...');
  } else {
    await esbuild.build(buildOptions);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
