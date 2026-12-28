import { Fragment, type ReactNode } from 'react';

interface MarkdownTextProps {
  content: string;
  className?: string;
  compact?: boolean;
}

/**
 * Pure-React safe Markdown renderer (zero dangerouslySetInnerHTML, zero raw HTML injection).
 * Supports headings (#~###), blockquotes (>), unordered/ordered lists, horizontal rules (---),
 * fenced code blocks, paragraphs & line breaks, and inline **bold**, *italic*, ***bold-italic***,
 * ~~strikethrough~~, and `inline code` with full CJK punctuation compatibility.
 */
export function MarkdownText({ content, className = '', compact = false }: MarkdownTextProps) {
  if (!content) return null;

  const blocks = parseBlocks(content);
  return (
    <div className={`md-content ${compact ? 'md-compact' : ''} ${className}`.trim()}>
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  );
}

type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'codeblock'; lang: string; code: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; start: number; items: string[] }
  | { type: 'paragraph'; lines: string[] };

const HR_RE = /^\s{0,3}(?:([-*_])\s*){3,}$/;
const HEADING_RE = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*$/;
const FENCE_RE = /^\s{0,3}```(\S*)\s*$/;
const BLOCKQUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const UL_RE = /^\s{0,3}(?:[-*+•])\s+(.+)$/;
const OL_RE = /^\s{0,3}(\d+)\.\s+(.+)$/;

function isBlockStart(line: string): boolean {
  return (
    HR_RE.test(line) ||
    HEADING_RE.test(line) ||
    FENCE_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  );
}

function parseBlocks(raw: string): MdBlock[] {
  // Some compatible models mix these formatting tags with Markdown. Never render raw HTML.
  const lines = raw.replace(/\r\n?/g, '\n')
    .replace(/<em>([^\n]*?)<\/em>/gi, '*$1*')
    .replace(/<blockquote>([\s\S]*?)<\/blockquote>/gi, (_, body: string) =>
      '\n> ' + body.trim().replaceAll('\n', '\n> ') + '\n')
    .split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.trim() === '') {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !FENCE_RE.test(lines[i] ?? '')) {
        codeLines.push(lines[i] ?? '');
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      blocks.push({ type: 'codeblock', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule (check before unordered list so `---` / `***` isn't misread)
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, (headingMatch[1] ?? '#').length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: (headingMatch[2] ?? '').trim() });
      i++;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i] ?? '');
        if (!qm) break;
        quoteLines.push(qm[1] ?? '');
        i++;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (HR_RE.test(cur)) break;
        const um = UL_RE.exec(cur);
        if (!um) break;
        items.push((um[1] ?? '').trim());
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    const firstOl = OL_RE.exec(line);
    if (firstOl) {
      const start = Math.max(1, Number(firstOl[1] ?? '1') || 1);
      const items: string[] = [];
      while (i < lines.length) {
        const om = OL_RE.exec(lines[i] ?? '');
        if (!om) break;
        items.push((om[2] ?? '').trim());
        i++;
      }
      blocks.push({ type: 'ol', start, items });
      continue;
    }

    // Paragraph (accumulates contiguous non-blank, non-block lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (next.trim() === '' || isBlockStart(next)) break;
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

function renderBlock(block: MdBlock, key: number): ReactNode {
  switch (block.type) {
    case 'heading': {
      const children = parseInline(block.text, `h-${key}`);
      if (block.level === 1) {
        return (
          <h1 key={key} className="md-h1">
            {children}
          </h1>
        );
      }
      if (block.level === 2) {
        return (
          <h2 key={key} className="md-h2">
            {children}
          </h2>
        );
      }
      if (block.level === 3) {
        return (
          <h3 key={key} className="md-h3">
            {children}
          </h3>
        );
      }
      return (
        <h4 key={key} className="md-h4">
          {children}
        </h4>
      );
    }

    case 'hr':
      return <hr key={key} className="md-hr" />;

    case 'codeblock':
      return (
        <pre key={key} className="md-pre">
          <code>{block.code}</code>
        </pre>
      );

    case 'blockquote': {
      const inner = parseBlocks(block.lines.join('\n'));
      return (
        <blockquote key={key} className="md-quote">
          {inner.map((b, idx) => renderBlock(b, idx))}
        </blockquote>
      );
    }

    case 'ul':
      return (
        <ul key={key} className="md-ul">
          {block.items.map((item, idx) => (
            <li key={idx} className="md-li">
              {parseInline(item, `ul-${key}-${idx}`)}
            </li>
          ))}
        </ul>
      );

    case 'ol':
      return (
        <ol key={key} start={block.start} className="md-ol">
          {block.items.map((item, idx) => (
            <li key={idx} className="md-li">
              {parseInline(item, `ol-${key}-${idx}`)}
            </li>
          ))}
        </ol>
      );

    case 'paragraph':
      return (
        <p key={key} className="md-p">
          {block.lines.map((line, idx) => (
            <Fragment key={idx}>
              {idx > 0 && <br />}
              {parseInline(line, `p-${key}-${idx}`)}
            </Fragment>
          ))}
        </p>
      );
  }
}

/**
 * Recursive inline scanner supporting:
 *   `code`, ***bold+italic***, **bold**, *italic*, ___bold+italic___, __bold__, _italic_, ~~del~~, and backslash escapes.
 */
function parseInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (!text) return [];
  if (depth > 8) return [text];

  const out: ReactNode[] = [];
  let plain = '';
  let i = 0;
  let tokenId = 0;

  const flushPlain = () => {
    if (plain) {
      out.push(plain);
      plain = '';
    }
  };

  while (i < text.length) {
    const ch = text[i] ?? '';

    // Backslash escape for markdown punctuation
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1] ?? '';
      if ('\\`*_{}[]()#+-.!~>'.includes(next)) {
        plain += next;
        i += 2;
        continue;
      }
    }

    // Inline code: `...`
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flushPlain();
        const codeText = text.slice(i + 1, end);
        out.push(
          <code key={`${keyPrefix}-c-${tokenId++}`} className="md-code">
            {codeText}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (ch === '~' && text[i + 1] === '~') {
      const end = findClosingDelimiter(text, '~~', i + 2);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 2, end);
        out.push(
          <del key={`${keyPrefix}-d-${tokenId++}`} className="md-del">
            {parseInline(inner, `${keyPrefix}-d${tokenId}`, depth + 1)}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // Bold + Italic: ***...***
    if (ch === '*' && text[i + 1] === '*' && text[i + 2] === '*') {
      const end = findClosingDelimiter(text, '***', i + 3);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 3, end);
        out.push(
          <strong key={`${keyPrefix}-bi-${tokenId++}`} className="md-strong">
            <em className="md-em">
              {parseInline(inner, `${keyPrefix}-bi${tokenId}`, depth + 1)}
            </em>
          </strong>
        );
        i = end + 3;
        continue;
      }
    }

    // Bold: **...**
    if (ch === '*' && text[i + 1] === '*') {
      const end = findClosingDelimiter(text, '**', i + 2);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 2, end);
        out.push(
          <strong key={`${keyPrefix}-b-${tokenId++}`} className="md-strong">
            {parseInline(inner, `${keyPrefix}-b${tokenId}`, depth + 1)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // Italic: *...* (must not start with space right after opening *)
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ' && text[i + 1] !== undefined) {
      const end = findSingleStarClose(text, i + 1);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 1, end);
        out.push(
          <em key={`${keyPrefix}-i-${tokenId++}`} className="md-em">
            {parseInline(inner, `${keyPrefix}-i${tokenId}`, depth + 1)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Underscore forms: ___...___, __...__, _..._ (avoid snake_case identifiers)
    if (ch === '_' && !isAsciiWordChar(text[i - 1])) {
      if (text[i + 1] === '_' && text[i + 2] === '_') {
        const end = findClosingDelimiter(text, '___', i + 3);
        if (end !== -1 && !isAsciiWordChar(text[end + 3])) {
          flushPlain();
          const inner = text.slice(i + 3, end);
          out.push(
            <strong key={`${keyPrefix}-ubi-${tokenId++}`} className="md-strong">
              <em className="md-em">
                {parseInline(inner, `${keyPrefix}-ubi${tokenId}`, depth + 1)}
              </em>
            </strong>
          );
          i = end + 3;
          continue;
        }
      } else if (text[i + 1] === '_') {
        const end = findClosingDelimiter(text, '__', i + 2);
        if (end !== -1 && !isAsciiWordChar(text[end + 2])) {
          flushPlain();
          const inner = text.slice(i + 2, end);
          out.push(
            <strong key={`${keyPrefix}-ub-${tokenId++}`} className="md-strong">
              {parseInline(inner, `${keyPrefix}-ub${tokenId}`, depth + 1)}
            </strong>
          );
          i = end + 2;
          continue;
        }
      } else if (text[i + 1] !== ' ' && text[i + 1] !== undefined) {
        const end = findSingleUnderscoreClose(text, i + 1);
        if (end !== -1) {
          flushPlain();
          const inner = text.slice(i + 1, end);
          out.push(
            <em key={`${keyPrefix}-ui-${tokenId++}`} className="md-em">
              {parseInline(inner, `${keyPrefix}-ui${tokenId}`, depth + 1)}
            </em>
          );
          i = end + 1;
          continue;
        }
      }
    }

    plain += ch;
    i++;
  }

  flushPlain();
  return out;
}

function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9]/.test(ch);
}

function findClosingDelimiter(text: string, delim: string, from: number): number {
  let pos = from;
  while (pos < text.length) {
    const idx = text.indexOf(delim, pos);
    if (idx === -1) return -1;
    // Skip escaped delimiter
    if (idx > 0 && text[idx - 1] === '\\') {
      pos = idx + 1;
      continue;
    }
    if (idx > from) return idx;
    pos = idx + 1;
  }
  return -1;
}

function findSingleStarClose(text: string, from: number): number {
  for (let idx = from; idx < text.length; idx++) {
    if (text[idx] === '\\') {
      idx++;
      continue;
    }
    if (text[idx] === '`') {
      const codeEnd = text.indexOf('`', idx + 1);
      if (codeEnd !== -1) {
        idx = codeEnd;
        continue;
      }
    }
    if (text[idx] === '*') {
      // Skip `**` inside an italic span (e.g. `*foo **bar** baz*`)
      if (text[idx + 1] === '*') {
        idx++;
        continue;
      }
      if (idx > from && text[idx - 1] !== ' ') {
        return idx;
      }
    }
  }
  return -1;
}

function findSingleUnderscoreClose(text: string, from: number): number {
  for (let idx = from; idx < text.length; idx++) {
    if (text[idx] === '\\') {
      idx++;
      continue;
    }
    if (text[idx] === '_') {
      if (text[idx + 1] === '_') {
        idx++;
        continue;
      }
      if (idx > from && text[idx - 1] !== ' ' && !isAsciiWordChar(text[idx + 1])) {
        return idx;
      }
    }
  }
  return -1;
}
