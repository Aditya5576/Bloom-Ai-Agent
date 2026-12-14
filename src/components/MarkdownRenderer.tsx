import React, { useMemo, useState } from 'react';
import katex from 'katex';
import { Check, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/* ==========================================================================
   Safe KaTeX Rendering (Zero dangerouslySetInnerHTML, trust: false)
   Converts KaTeX's sanitized HTML output into pure React elements via DOMParser
   using a strict tag, attribute, and CSS property allowlist.
   ========================================================================== */

const ALLOWED_KATEX_TAGS = new Set([
  'span',
  'math',
  'semantics',
  'mrow',
  'mi',
  'mo',
  'mn',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mtable',
  'mtr',
  'mtd',
  'mtext',
  'mspace',
  'mover',
  'munder',
  'munderover',
  'mstyle',
  'mpadded',
  'mphantom',
  'menclose',
  'annotation',
  'svg',
  'path',
  'line',
  'rect',
  'g',
]);

const ALLOWED_CSS_PROPS = new Set([
  'height',
  'width',
  'minWidth',
  'maxWidth',
  'top',
  'bottom',
  'left',
  'right',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'verticalAlign',
  'borderBottomWidth',
  'borderTopWidth',
  'fontSize',
  'color',
  'position',
  'display',
]);

function parseSafeInlineStyle(rawStyle: string): React.CSSProperties | undefined {
  const result: Record<string, string> = {};
  for (const decl of rawStyle.split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    const rawProp = decl.slice(0, idx).trim().toLowerCase();
    const rawVal = decl.slice(idx + 1).trim();
    if (!rawVal || /url\s*\(|expression\s*\(|javascript:/i.test(rawVal)) continue;

    const camel = rawProp.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    if (ALLOWED_CSS_PROPS.has(camel)) {
      result[camel] = rawVal;
    }
  }
  return Object.keys(result).length > 0 ? (result as React.CSSProperties) : undefined;
}

const ALLOWED_ATTRS = new Set([
  'aria-hidden',
  'display',
  'xmlns',
  'encoding',
  'viewBox',
  'd',
  'width',
  'height',
  'preserveAspectRatio',
  'x1',
  'x2',
  'y1',
  'y2',
  'stroke',
  'stroke-width',
  'fill',
  'mathvariant',
  'stretchy',
  'fence',
  'separator',
  'lspace',
  'rspace',
  'displaystyle',
  'scriptlevel',
  'columnalign',
  'rowspacing',
  'columnspacing',
]);

function domNodeToReact(node: Node, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (!ALLOWED_KATEX_TAGS.has(tag)) {
    return el.textContent ?? null;
  }

  const props: Record<string, unknown> = { key };
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name;
    if (name === 'class') {
      props.className = attr.value;
    } else if (name === 'style') {
      const safeStyle = parseSafeInlineStyle(attr.value);
      if (safeStyle) props.style = safeStyle;
    } else if (ALLOWED_ATTRS.has(name)) {
      if (name === 'stroke-width') {
        props.strokeWidth = attr.value;
      } else {
        props[name] = attr.value;
      }
    }
  }

  const children: React.ReactNode[] = [];
  el.childNodes.forEach((child, idx) => {
    const rendered = domNodeToReact(child, `${key}-${idx}`);
    if (rendered !== null && rendered !== undefined) {
      children.push(rendered);
    }
  });

  return React.createElement(tag, props, children.length > 0 ? children : undefined);
}

export function renderSafeKatexExpression(
  latex: string,
  displayMode: boolean,
): { ok: boolean; html: string; error?: string } {
  const trimmed = latex.trim();
  if (!trimmed) return { ok: false, html: '', error: 'Empty expression' };
  try {
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      maxExpand: 100,
      maxSize: 10,
      output: 'htmlAndMathml',
    });
    return { ok: true, html };
  } catch (err) {
    return {
      ok: false,
      html: '',
      error: err instanceof Error ? err.message : 'Malformed LaTeX expression',
    };
  }
}

const MathNode: React.FC<{ latex: string; displayMode: boolean }> = ({ latex, displayMode }) => {
  const rendered = useMemo(() => {
    const res = renderSafeKatexExpression(latex, displayMode);
    if (!res.ok || typeof DOMParser === 'undefined') {
      return { ok: false as const, node: null };
    }
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(res.html, 'text/html');
      const rootChildren: React.ReactNode[] = [];
      doc.body.childNodes.forEach((child, idx) => {
        const reactEl = domNodeToReact(child, `k-${idx}`);
        if (reactEl !== null) rootChildren.push(reactEl);
      });
      return { ok: true as const, node: rootChildren };
    } catch {
      return { ok: false as const, node: null };
    }
  }, [latex, displayMode]);

  if (!rendered.ok || !rendered.node) {
    if (displayMode) {
      return (
        <pre className="my-3 overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] font-mono-tabular">
          <code>{`$$${latex.trim()}$$`}</code>
        </pre>
      );
    }
    return (
      <code className="font-mono-tabular rounded-md bg-[var(--bg-surface-hover)] px-1.5 py-0.5 text-[0.875em] text-[var(--text-primary)]">
        {`$${latex}$`}
      </code>
    );
  }

  if (displayMode) {
    return (
      <div className="bloom-math-block my-3 max-w-full overflow-x-auto py-1 text-center text-[var(--text-primary)]">
        {rendered.node}
      </div>
    );
  }

  return <span className="bloom-math-inline inline-block max-w-full align-baseline">{rendered.node}</span>;
};

/* ==========================================================================
   Inline Markdown + Inline LaTeX Tokenizer
   ========================================================================== */

function renderInline(text: string, depth = 0): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: inline code, inline LaTeX \(...\) or $...$ (avoiding $10 currency), bold, italic, links
  const tokenRegex =
    /(`[^`]+`|\\\((.+?)\\\)|(?<!\\)\$(?!\s)((?:[^$\n]|\\\$)+?)(?<!\s)\$(?!\d)|\*\*(.+?)\*\*|\*(?!\s)([^*]+?)(?<!\s)\*|\[([^\]]+)\]\(([^)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`c-${depth}-${keyIdx++}`}
          className="font-mono-tabular rounded-md bg-[var(--bg-surface-hover)] px-1.5 py-0.5 text-[0.875em] text-[var(--text-primary)]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (match[2] !== undefined) {
      nodes.push(<MathNode key={`m-${depth}-${keyIdx++}`} latex={match[2]} displayMode={false} />);
    } else if (match[3] !== undefined) {
      nodes.push(<MathNode key={`m-${depth}-${keyIdx++}`} latex={match[3]} displayMode={false} />);
    } else if (match[4] !== undefined) {
      const inner = match[4];
      nodes.push(
        <strong key={`b-${depth}-${keyIdx++}`} className="font-semibold text-[var(--text-primary)]">
          {depth < 4 ? renderInline(inner, depth + 1) : inner}
        </strong>,
      );
    } else if (match[5] !== undefined) {
      const inner = match[5];
      nodes.push(
        <em key={`i-${depth}-${keyIdx++}`} className="italic">
          {depth < 4 ? renderInline(inner, depth + 1) : inner}
        </em>,
      );
    } else if (match[6] && match[7]) {
      const label = match[6];
      const href = match[7].trim();
      if (isSafeUrl(href)) {
        nodes.push(
          <a
            key={`a-${depth}-${keyIdx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
          >
            {depth < 4 ? renderInline(label, depth + 1) : label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)]">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2 text-xs text-[var(--text-muted)]">
        <span className="font-mono-tabular">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
          aria-label="Copy code block"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[var(--semantic-success)]" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed text-[var(--text-primary)] font-mono-tabular">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
}

interface ParsedListLine {
  indent: number;
  ordered: boolean;
  number?: number;
  text: string;
}

export function parseListMarker(line: string): ParsedListLine | null {
  const expanded = line.replace(/\t/g, '  ');
  const ul = expanded.match(/^(\s*)[-*+]\s+(.*)$/);
  if (ul) {
    return { indent: ul[1].length, ordered: false, text: ul[2] };
  }
  const ol = expanded.match(/^(\s*)(\d+)\.\s+(.*)$/);
  if (ol) {
    return {
      indent: ol[1].length,
      ordered: true,
      number: Number.parseInt(ol[2], 10),
      text: ol[3],
    };
  }
  return null;
}

function getLeadingSpaces(line: string): number {
  const expanded = line.replace(/\t/g, '  ');
  const match = expanded.match(/^(\s*)/);
  return match ? match[1].length : 0;
}

function isContinuationLine(
  lines: string[],
  idx: number,
  levelIndent: number,
): boolean {
  const raw = lines[idx];
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (parseListMarker(raw)) return false;
  if (/^(#{1,6}\s+|>\s?|\$\$|\\\[)/.test(trimmed)) return false;
  if (raw.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) {
    return false;
  }
  return getLeadingSpaces(raw) > levelIndent;
}

interface ListTreeItem {
  text: string;
  continuations: string[];
  children: ListTreeNode[];
}

export interface ListTreeNode {
  ordered: boolean;
  start?: number;
  items: ListTreeItem[];
}

export function parseNestedList(
  lines: string[],
  startIndex: number,
  baseIndent?: number,
): { node: ListTreeNode; nextIndex: number } {
  const first = parseListMarker(lines[startIndex]);
  if (!first) {
    return { node: { ordered: false, items: [] }, nextIndex: startIndex + 1 };
  }

  const levelIndent = baseIndent ?? first.indent;
  const ordered = first.ordered;
  const start = ordered && typeof first.number === 'number' && Number.isFinite(first.number)
    ? first.number
    : undefined;
  const items: ListTreeItem[] = [];
  let idx = startIndex;

  while (idx < lines.length) {
    if (!lines[idx].trim()) {
      // Allow blank lines if followed by a continuing list item (matching type at levelIndent or deeper)
      // or an indented continuation paragraph belonging to the previous list item
      let peek = idx + 1;
      while (peek < lines.length && !lines[peek].trim()) peek++;
      if (peek >= lines.length) break;

      const peekMarker = parseListMarker(lines[peek]);
      if (
        peekMarker &&
        (peekMarker.indent > levelIndent ||
          (peekMarker.indent === levelIndent && peekMarker.ordered === ordered))
      ) {
        idx = peek;
        continue;
      }
      if (items.length > 0 && isContinuationLine(lines, peek, levelIndent)) {
        items[items.length - 1].continuations.push(lines[peek].trim());
        idx = peek + 1;
        continue;
      }
      break;
    }

    const marker = parseListMarker(lines[idx]);
    if (!marker) {
      if (items.length > 0 && isContinuationLine(lines, idx, levelIndent)) {
        const lastItem = items[items.length - 1];
        if (lastItem.continuations.length > 0 && lines[idx - 1]?.trim()) {
          lastItem.continuations[lastItem.continuations.length - 1] += ` ${lines[idx].trim()}`;
        } else {
          lastItem.continuations.push(lines[idx].trim());
        }
        idx++;
        continue;
      }
      break;
    }
    if (marker.indent < levelIndent) break;

    if (marker.indent > levelIndent) {
      // Indented sub-list belongs to the previous list item
      if (items.length === 0) {
        // Guard: malformed leading extra indent — normalize to current list
        items.push({ text: marker.text, continuations: [], children: [] });
        idx++;
        continue;
      }
      const sub = parseNestedList(lines, idx, marker.indent);
      items[items.length - 1].children.push(sub.node);
      idx = sub.nextIndex;
      continue;
    }

    // Same indent level: stop if list type switches (e.g. ul -> ol at same indent)
    if (marker.ordered !== ordered) break;

    items.push({ text: marker.text, continuations: [], children: [] });
    idx++;
  }

  return { node: { ordered, start, items }, nextIndex: idx };
}

function renderListTree(node: ListTreeNode, keyPrefix: string, depth = 0): React.ReactNode {
  const listStyleClass = node.ordered
    ? 'list-decimal'
    : depth === 0
      ? 'list-disc'
      : depth === 1
        ? 'list-[circle]'
        : 'list-[square]';
  const spacingClass = depth === 0 ? 'my-2 space-y-1.5' : 'mt-1.5 space-y-1';
  const listClassName = `${spacingClass} ${listStyleClass} pl-5 text-[15px] leading-[1.65] text-[var(--text-primary)]`;

  const renderedItems = node.items.map((item, idx) => (
    <li key={`${keyPrefix}-${idx}`}>
      {renderInline(item.text)}
      {item.continuations.map((cont, contIdx) => (
        <div key={`${keyPrefix}-${idx}-p${contIdx}`} className="mt-1">
          {renderInline(cont)}
        </div>
      ))}
      {item.children.map((childList, cIdx) =>
        renderListTree(childList, `${keyPrefix}-${idx}-c${cIdx}`, depth + 1),
      )}
    </li>
  ));

  if (node.ordered) {
    return (
      <ol
        key={keyPrefix}
        start={node.start !== undefined && node.start !== 1 ? node.start : undefined}
        className={listClassName}
      >
        {renderedItems}
      </ol>
    );
  }

  return (
    <ul key={keyPrefix} className={listClassName}>
      {renderedItems}
    </ul>
  );
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const blocks: React.ReactNode[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let blockKey = 0;

  const pushProseSegment = (segment: string) => {
    const lines = segment.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

      // Single-line display math: $$ ... $$ or \[ ... \]
      const singleBlockMath =
        line.trim().match(/^\$\$(.+)\$\$$/) || line.trim().match(/^\\\[(.+)\\\]$/);
      if (singleBlockMath) {
        blocks.push(
          <MathNode key={`bm-${blockKey++}`} latex={singleBlockMath[1]} displayMode={true} />,
        );
        i++;
        continue;
      }

      // Multi-line display math: $$ ... $$ or \[ ... \]
      if (line.trim() === '$$' || line.trim() === '\\[') {
        const closing = line.trim() === '$$' ? '$$' : '\\]';
        const mathLines: string[] = [];
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          if (lines[j].trim() === closing) {
            closed = true;
            j++;
            break;
          }
          mathLines.push(lines[j]);
          j++;
        }
        if (closed && mathLines.join('\n').trim().length > 0) {
          blocks.push(
            <MathNode key={`bm-${blockKey++}`} latex={mathLines.join('\n')} displayMode={true} />,
          );
          i = j;
          continue;
        }
      }

      // Markdown Table
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        const headerCells = splitTableRow(line);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
          bodyRows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push(
          <div
            key={`tbl-${blockKey++}`}
            className="my-3 max-w-full overflow-x-auto rounded-xl border border-[var(--border-hairline)]"
          >
            <table className="w-full border-collapse text-left text-[13.5px]">
              <thead className="bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]">
                <tr>
                  {headerCells.map((cell, cIdx) => (
                    <th
                      key={cIdx}
                      className="border-b border-[var(--border-hairline)] px-3 py-2 font-semibold"
                    >
                      {renderInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className="border-b border-[var(--border-hairline)] last:border-b-0"
                  >
                    {headerCells.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 text-[var(--text-primary)]">
                        {renderInline(row[cIdx] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings (H1–H6)
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingText = headingMatch[2];
        const headingClass =
          level === 1
            ? 'font-display mt-4 mb-2 text-lg font-semibold text-[var(--text-primary)]'
            : level === 2
              ? 'font-display mt-3.5 mb-1.5 text-base font-semibold text-[var(--text-primary)]'
              : level === 3
                ? 'font-display mt-3 mb-1 text-[15px] font-semibold text-[var(--text-primary)]'
                : level === 4
                  ? 'font-display mt-2.5 mb-1 text-[14px] font-semibold text-[var(--text-primary)]'
                  : 'font-display mt-2 mb-1 text-[13px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]';
        blocks.push(
          <div key={`h-${blockKey++}`} className={headingClass}>
            {renderInline(headingText)}
          </div>,
        );
        i++;
        continue;
      }

      // Unordered & Ordered Lists (with arbitrary nested sub-lists)
      if (parseListMarker(line)) {
        const parsed = parseNestedList(lines, i);
        blocks.push(renderListTree(parsed.node, `list-${blockKey++}`, 0));
        i = parsed.nextIndex;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const quoteLines: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }
        blocks.push(
          <blockquote
            key={`bq-${blockKey++}`}
            className="my-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 text-[14.5px] leading-relaxed text-[var(--text-secondary)]"
          >
            {renderInline(quoteLines.join(' '))}
          </blockquote>,
        );
        continue;
      }

      // Paragraph
      const paraLines: string[] = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !parseListMarker(lines[i]) &&
        !/^(#{1,6}\s+|>\s?|\$\$|\\\[)/.test(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      blocks.push(
        <p
          key={`p-${blockKey++}`}
          className="my-2 text-[15px] leading-[1.65] text-[var(--text-primary)] first:mt-0 last:mb-0"
        >
          {renderInline(paraLines.join('\n'))}
        </p>,
      );
    }
  };

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIdx) {
      pushProseSegment(content.slice(lastIdx, match.index));
    }
    blocks.push(
      <CodeBlock key={`cb-${blockKey++}`} language={match[1]} code={match[2].replace(/\n$/, '')} />,
    );
    lastIdx = fenceRegex.lastIndex;
  }

  if (lastIdx < content.length) {
    pushProseSegment(content.slice(lastIdx));
  }

  return <div className="max-w-[68ch] break-words">{blocks}</div>;
};
