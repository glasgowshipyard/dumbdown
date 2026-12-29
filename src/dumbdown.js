/**
 * Dumbdown parser
 *
 * One reading of the format, shared by the editor, the preview and the
 * exporters. No dependencies, runs in the browser, in Node and on the edge.
 *
 * parse(text) returns a flat list of blocks. Every block has `from` and `to`,
 * the first and last line it covers (0-based, inclusive).
 */

const FENCE = /^\s*```\s*([^`\s]*)\s*$/;
const HEADING = /^(\/{2,}\s+)(\S.*)$/;
const BULLET = /^(\s*(-+)\s+)(.*)$/;
const NUMBER = /^((\d+)\.\s+)(.*)$/;
const LETTER = /^(\s*([a-z])\.\s+)(.*)$/;
const CALLOUT = /^((!!|>>)\s+)(\S.*)$/;
const LABEL = /^\[([A-Z][A-Z0-9 _-]*)\]\s*(.*)$/;
const OPEN_QUOTE = /^["“]/;
const CLOSE_QUOTE = /["”]\s*$/;
const ANY_QUOTE = /["“”]/;

export const isMarker = (line) => line.trim() === '+++';

/**
 * Read a single line as a list item, or return null.
 * `afterItem` lets an unindented "a." count, but only inside a list, so that
 * a sentence starting "a. " elsewhere stays a sentence.
 */
export function parseItem(line, afterItem = false) {
  let m = BULLET.exec(line);
  if (m) return { kind: 'bullet', depth: m[2].length - 1, marker: m[2], mark: m[1], text: m[3] };
  m = NUMBER.exec(line);
  if (m) return { kind: 'number', depth: 0, marker: `${m[2]}.`, mark: m[1], text: m[3] };
  m = LETTER.exec(line);
  if (m && (afterItem || /^\s/.test(line))) {
    return { kind: 'letter', depth: 1, marker: `${m[2]}.`, mark: m[1], text: m[3] };
  }
  return null;
}

/** A quote runs from an opening mark to a closing one, with none in between. */
function quoteEnd(lines, start) {
  if (!OPEN_QUOTE.test(lines[start])) return -1;
  for (let i = start; i < lines.length && lines[i].trim(); i++) {
    const rest = i === start ? lines[i].slice(1) : lines[i];
    if (CLOSE_QUOTE.test(rest)) {
      return ANY_QUOTE.test(rest.replace(CLOSE_QUOTE, '')) ? -1 : i;
    }
    if (ANY_QUOTE.test(rest)) return -1;
  }
  return -1;
}

/** Display math: a line opening with $$, through to the line closing with $$. */
function mathEnd(lines, start) {
  const first = lines[start].trim();
  if (!first.startsWith('$$')) return -1;
  if (first.length > 4 && first.endsWith('$$')) {
    return first.slice(2, -2).includes('$$') ? -1 : start;
  }
  if (first.slice(2).includes('$$')) return -1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.endsWith('$$')) return i;
    if (!line || line.includes('$$')) return -1;
  }
  return -1;
}

export function parse(text) {
  const lines = Array.isArray(text) ? text : String(text).split(/\r\n?|\n/);
  const blocks = [];
  let para = null;
  let i = 0;

  const add = (block, to = i) => {
    para = null;
    blocks.push({ ...block, from: i, to });
    i = to + 1;
  };

  while (i < lines.length) {
    const line = lines[i];
    const previous = blocks[blocks.length - 1];

    if (!line.trim()) { add({ type: 'blank' }); continue; }
    if (isMarker(line)) { add({ type: 'marker' }); continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      let end = i + 1;
      while (end < lines.length && !/^\s*```\s*$/.test(lines[end])) end++;
      const closed = end < lines.length;
      add({
        type: 'code',
        lang: fence[1].toLowerCase(),
        text: lines.slice(i + 1, end).join('\n'),
        closed,
      }, closed ? end : lines.length - 1);
      continue;
    }

    const math = mathEnd(lines, i);
    if (math >= 0) {
      const tex = lines.slice(i, math + 1).join('\n').trim().slice(2, -2).trim();
      add({ type: 'math', tex }, math);
      continue;
    }

    let m = HEADING.exec(line);
    if (m) {
      // The format has two levels. Anything deeper reads as a subtitle.
      add({ type: 'heading', level: m[1].trim().length > 2 ? 2 : 1, mark: m[1], text: m[2].trimEnd() });
      continue;
    }

    const item = parseItem(line, previous?.type === 'item');
    if (item) { add({ type: 'item', ...item }); continue; }

    m = CALLOUT.exec(line);
    if (m) { add({ type: 'callout', marker: m[2], mark: m[1], text: m[3].trimEnd() }); continue; }

    m = LABEL.exec(line);
    if (m) { add({ type: 'label', label: m[1], text: m[2].trimEnd() }); continue; }

    if (!para) {
      const end = quoteEnd(lines, i);
      if (end >= 0) {
        const quoted = lines.slice(i, end + 1).map((l) => l.trimEnd());
        quoted[0] = quoted[0].slice(1);
        quoted[quoted.length - 1] = quoted[quoted.length - 1].slice(0, -1);
        add({ type: 'quote', lines: quoted }, end);
        continue;
      }
      add({ type: 'para', lines: [line.trimEnd()] });
      para = blocks[blocks.length - 1];
      continue;
    }

    para.lines.push(line.trimEnd());
    para.to = i++;
  }

  return blocks;
}

/**
 * Split a line of prose into tokens: text, code, math and link.
 * Tokens cover the whole string and carry their offsets.
 *
 * A dollar sign only opens math when it hugs the formula, and only closes it
 * when it hugs the formula and no digit follows. "$5 and $10" is money.
 */
export function inline(text) {
  const tokens = [];
  let start = 0;
  let i = 0;

  const push = (token) => {
    if (token.from > start) tokens.push({ type: 'text', text: text.slice(start, token.from), from: start, to: token.from });
    tokens.push(token);
    start = i = token.to;
  };

  while (i < text.length) {
    const c = text[i];

    if (c === '\\') { i += 2; continue; }

    if (c === '`') {
      const run = /^`+/.exec(text.slice(i))[0];
      let end = text.indexOf(run, i + run.length);
      while (end >= 0 && text[end + run.length] === '`') {
        end++;
        while (text[end] === '`') end++;
        end = text.indexOf(run, end);
      }
      if (end > i + run.length) {
        push({ type: 'code', text: text.slice(i + run.length, end), from: i, to: end + run.length });
      } else {
        i += run.length;
      }
      continue;
    }

    if (c === '$') {
      const display = text[i + 1] === '$';
      const open = i + (display ? 2 : 1);
      const end = display ? text.indexOf('$$', open) : closingDollar(text, open);
      if (end > open) {
        push({ type: 'math', tex: text.slice(open, end).trim(), display, from: i, to: end + (display ? 2 : 1) });
      } else {
        i = open;
      }
      continue;
    }

    if (c === 'h') {
      const url = /^https?:\/\/[^\s<>"'`“”]+/.exec(text.slice(i));
      if (url && !/\w/.test(text[i - 1] || '')) {
        let href = url[0].replace(/[.,;:!?]+$/, '');
        while (href.endsWith(')') && href.split(')').length > href.split('(').length) href = href.slice(0, -1);
        push({ type: 'link', href, from: i, to: i + href.length });
        continue;
      }
    }

    i++;
  }

  if (start < text.length) tokens.push({ type: 'text', text: text.slice(start), from: start, to: text.length });
  return tokens;
}

function closingDollar(text, open) {
  if (!text[open] || /\s/.test(text[open])) return -1;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] !== '$') continue;
    return /\s/.test(text[i - 1]) || /\d/.test(text[i + 1] || '') ? -1 : i;
  }
  return -1;
}

/** Remove the opening and closing +++ so only the writing is left. */
export function unwrap(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  if (start < end && isMarker(lines[start])) start++;
  if (start < end && isMarker(lines[end - 1])) end--;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end).join('\n');
}

/** Put the +++ markers on. Safe to call on text that already has them. */
export function wrap(text) {
  const body = unwrap(text);
  return body ? `+++\n\n${body}\n\n+++\n` : '+++\n\n+++\n';
}

/** The first heading, else the first line of anything. */
export function titleOf(text, fallback = 'Untitled') {
  const blocks = parse(unwrap(text));
  const heading = blocks.find((b) => b.type === 'heading');
  if (heading) return heading.text;
  const first = blocks.find((b) => b.type !== 'blank' && b.type !== 'marker');
  const words = (first?.lines?.[0] ?? first?.text ?? '').trim();
  if (!words) return fallback;
  return words.length > 60 ? `${words.slice(0, 60).replace(/\s+\S*$/, '')}…` : words;
}
