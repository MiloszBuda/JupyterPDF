import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import katex from 'katex';
import { escapeHtml } from './ansi';

export function highlightCode(code: string, lang?: string): string {
  if (lang && hljs.getLanguage(lang)) {
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      // Fallback below
    }
  }
  try {
    return hljs.highlightAuto(code).value;
  } catch {
    return escapeHtml(code);
  }
}

function renderLatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: true,
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

interface MathExtractionResult {
  processedMarkdown: string;
  restoreMath: (html: string) => string;
}

/**
 * Protects fenced code blocks and inline code spans first, extracts LaTeX math
 * ($$...$$, \[...\], \begin{env}...\end{env}, \(...\), $...$) into safe alphanumeric
 * placeholders that MarkdownIt won't alter, and restores rendered KaTeX HTML afterwards.
 */
function extractMathAndProtectCode(markdown: string): MathExtractionResult {
  const codePlaceholders: string[] = [];
  const mathPlaceholders: { html: string; display: boolean }[] = [];

  const makeCodeToken = (idx: number) => `JUPYTERPDFCODETOKEN${idx}ENDTOKEN`;
  const makeMathToken = (idx: number) => `JUPYTERPDFMATHTOKEN${idx}ENDTOKEN`;

  // 1. Temporarily mask fenced code blocks (```...``` or ~~~...~~~) and inline code spans (`...`)
  let text = markdown.replace(
    /(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2\3(?=[ \t]*(?:\n|$))|(`+)([\s\S]*?)\4/g,
    (match) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(match);
      return makeCodeToken(idx);
    }
  );

  const addMath = (tex: string, display: boolean): string => {
    const idx = mathPlaceholders.length;
    const rendered = renderLatex(tex, display);
    mathPlaceholders.push({
      html: display
        ? `<div class="jp-math-block">${rendered}</div>`
        : `<span class="jp-math-inline">${rendered}</span>`,
      display,
    });
    return display ? `\n\n${makeMathToken(idx)}\n\n` : makeMathToken(idx);
  };

  // 2. Display math: $$ ... $$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => addMath(tex, true));

  // 3. Display math: \[ ... \]
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => addMath(tex, true));

  // 4. Standalone LaTeX math environments: \begin{equation|align|gather|multline|pmatrix|...} ... \end{...}
  text = text.replace(
    /\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?| split|bmatrix|pmatrix|vmatrix|matrix|cases)\}([\s\S]*?)\\end\{\1\}/g,
    (fullMatch) => addMath(fullMatch, true)
  );

  // 5. Inline math: \( ... \)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => addMath(tex, false));

  // 6. Inline math: $ ... $ (must not start/end with space, must not cross blank lines, respects \$)
  text = text.replace(
    /(^|[^\\$])\$(?!\s)((?:\\.|[^\\\n$])+?)(?<!\s)\$/g,
    (full, prefix: string, tex: string) => {
      // Avoid matching currency pairs like "$10 and $20" where content looks non-math starting with digits + space + words
      return `${prefix}${addMath(tex, false)}`;
    }
  );

  // 7. Restore code blocks/spans before passing to MarkdownIt
  text = text.replace(/JUPYTERPDFCODETOKEN(\d+)ENDTOKEN/g, (_m, idxStr: string) => {
    return codePlaceholders[Number(idxStr)] ?? _m;
  });

  const restoreMath = (renderedHtml: string): string => {
    // Unwrap <p>JUPYTERPDFMATHTOKEN0ENDTOKEN</p> for display math so we don't nest <div> inside <p>
    let out = renderedHtml.replace(
      /<p>\s*JUPYTERPDFMATHTOKEN(\d+)ENDTOKEN\s*<\/p>/g,
      (full, idxStr: string) => {
        const entry = mathPlaceholders[Number(idxStr)];
        if (!entry) return full;
        return entry.display ? entry.html : `<p>${entry.html}</p>`;
      }
    );
    out = out.replace(/JUPYTERPDFMATHTOKEN(\d+)ENDTOKEN/g, (full, idxStr: string) => {
      const entry = mathPlaceholders[Number(idxStr)];
      return entry ? entry.html : full;
    });
    return out;
  };

  return { processedMarkdown: text, restoreMath };
}

export function createMarkdownRenderer(resolveImageSrc: (src: string) => string): {
  render: (mdText: string) => string;
} {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    highlight(str: string, lang: string): string {
      const highlighted = highlightCode(str, lang);
      return `<pre class="hljs"><code>${highlighted}</code></pre>`;
    },
  });

  const defaultImageRule =
    md.renderer.rules.image ||
    function (tokens, idx, options, _env, self) {
      return self.renderToken(tokens, idx, options);
    };

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const srcIdx = token.attrIndex('src');
    if (srcIdx >= 0 && token.attrs) {
      token.attrs[srcIdx][1] = resolveImageSrc(token.attrs[srcIdx][1]);
    }
    return defaultImageRule(tokens, idx, options, env, self);
  };

  return {
    render(mdText: string): string {
      const { processedMarkdown, restoreMath } = extractMathAndProtectCode(mdText);
      let html = md.render(processedMarkdown);
      html = restoreMath(html);
      // Also rewrite raw HTML <img src="..."> tags inside Markdown
      html = html.replace(
        /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
        (_full, prefix: string, quote: string, src: string) => {
          return `${prefix}${quote}${resolveImageSrc(src)}${quote}`;
        }
      );
      return html;
    },
  };
}
