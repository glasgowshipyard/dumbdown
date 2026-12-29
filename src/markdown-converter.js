/**
 * Markdown to Dumbdown Converter
 *
 * Works line by line for structure, then token by token inside each line.
 * Code and math are lifted out before any other rule runs and put back
 * untouched at the end, so nothing can rewrite them.
 */

import { inline } from './dumbdown.js';

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^`]*)$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.+)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ALERT = /^\[!([A-Z]+)\]\s*$/i;

// Stand-ins for protected text. Private-use characters, so no Markdown rule
// and no change of case can touch them.
const OPEN = '\uE000';
const CLOSE = '\uE001';

function convertInline(text, { emphasis = true } = {}) {
  const kept = [];
  const keep = (value) => `${OPEN}${kept.push(value) - 1}${CLOSE}`;

  let result = inline(text).map((t) => (
    t.type === 'text' ? t.text : keep(text.slice(t.from, t.to))
  )).join('');

  result = result.replace(/\\([\\`*_{}[\]()#+\-.!<>~|$"])/g, (m, char) => keep(char));

  result = result.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)[^)]*\)/g, (m, alt, src) => `[IMAGE] ${alt ? `${alt} ` : ''}(${src})`);
  result = result.replace(/\[([^\]]+)\]\(\s*([^\s)]+)[^)]*\)/g, (m, label, href) => (label === href ? href : `${label} (${href})`));
  result = result.replace(new RegExp(`<(${OPEN}\\d+${CLOSE})>`, 'g'), '$1');

  const caps = emphasis ? (s) => s.toUpperCase() : (s) => s;
  for (const pattern of [
    /\*\*\*(?=\S)(.+?)(\S?)\*\*\*/g,
    /\*\*(?=\S)(.+?)(\S?)\*\*/g,
    /\*(?=[^\s*])([^*]*?)([^\s*])\*/g,
  ]) {
    result = result.replace(pattern, (m, body, last) => caps(body + last));
  }
  // Underscores only count at word edges, so snake_case and __init__.py survive.
  for (const pattern of [
    /(^|[^\w])__(?=\S)(.+?)__(?![\w.(])/g,
    /(^|[^\w])_(?=[^\s_])([^_]+?)_(?!\w)/g,
  ]) {
    result = result.replace(pattern, (m, before, body) => before + caps(body));
  }

  const restore = (s) => s.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (m, index) => kept[index]);
  return restore(result).trimEnd();
}

/** A paragraph that is entirely bold and starts with !! or >> is a callout we exported. */
function convertCallout(line) {
  const m = /^\*\*\s*(!!|\\?>>)\s+(.+)\*\*\s*$/.exec(line);
  return m && `${m[1].replace('\\', '')} ${convertInline(m[2])}`;
}

function convertQuote(lines) {
  const alert = ALERT.exec(lines[0].trim());
  if (alert) {
    const body = lines.slice(1).map((l) => convertInline(l)).filter(Boolean).join(' ');
    return [`[${alert[1].toUpperCase()}] ${body}`];
  }
  const out = [];
  let group = [];
  const flush = () => {
    if (group.length) out.push(...(out.length ? [''] : []), ...`"${group.join('\n')}"`.split('\n'));
    group = [];
  };
  for (const line of lines) {
    if (line.trim()) group.push(convertInline(line));
    else flush();
  }
  flush();
  return out;
}

export class MarkdownConverter {
  /**
   * Convert Markdown to Dumbdown
   * @param {string} markdown - The Markdown text to convert
   * @returns {string} - The converted Dumbdown text
   */
  static convert(markdown) {
    if (!markdown || typeof markdown !== 'string') {
      throw new Error('Invalid markdown input');
    }

    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let levels = []; // open lists: [{ indent, ordered, count }]

    const blank = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };

    // Front matter is already readable: keep the lines, drop the fences
    let first = 0;
    const matter = lines[0].trim() === '---' ? lines.indexOf('---', 1) : -1;
    if (matter > 1 && lines.slice(1, matter).every((l) => /^([\w-]+:|\s|- |#|$)/.test(l))) {
      out.push(...lines.slice(1, matter), '');
      first = matter + 1;
    }

    for (let i = first; i < lines.length; i++) {
      const line = lines[i];

      // Code blocks: copied as they are
      const fence = FENCE.exec(line);
      if (fence) {
        const [, indent, ticks, info] = fence;
        const close = new RegExp(`^\\s*${ticks[0]}{${ticks.length},}\\s*$`);
        let end = i + 1;
        while (end < lines.length && !close.test(lines[end])) end++;
        const body = lines.slice(i + 1, end).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()));
        out.push([`\`\`\`${info.trim().split(/\s/)[0]}`, ...body, '```'].join('\n'));
        i = end;
        continue;
      }

      // Display math: copied as it is
      if (/^\s*\$\$/.test(line) && !/\$\$.*\$\$/.test(line)) {
        let end = i + 1;
        while (end < lines.length && !lines[end].includes('$$')) end++;
        if (end < lines.length) {
          out.push(lines.slice(i, end + 1).join('\n'));
          i = end;
          continue;
        }
      }

      if (!line.trim()) { blank(); continue; }

      // Headings: # -> //, everything deeper -> ///
      const heading = /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
      if (heading) {
        levels = [];
        out.push(`${heading[1].length === 1 ? '//' : '///'} ${convertInline(heading[2], { emphasis: false })}`);
        continue;
      }
      const underline = /^\s{0,3}(=+|-{2,})\s*$/.exec(lines[i + 1] || '');
      if (underline && !LIST_ITEM.test(line) && !/^\s*>/.test(line) && !line.includes('|')) {
        levels = [];
        out.push(`${underline[1][0] === '=' ? '//' : '///'} ${convertInline(line.trim(), { emphasis: false })}`);
        i++;
        continue;
      }

      // Horizontal rules: dumbdown uses spacing
      if (RULE.test(line)) { levels = []; blank(); continue; }

      // Quotes
      if (/^\s{0,3}>/.test(line)) {
        levels = [];
        const quoted = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s{0,3}(>\s?)+/, ''));
        i--;
        out.push(...convertQuote(quoted));
        continue;
      }

      // Lists: depth comes from the indents actually in use, not a fixed width
      const item = LIST_ITEM.exec(line);
      if (item) {
        const indent = item[1].replace(/\t/g, '    ').length;
        const ordered = item[2] !== undefined;
        while (levels.length > 1 && indent < levels[levels.length - 1].indent) levels.pop();
        const top = levels[levels.length - 1];
        if (!top || indent >= top.indent + 2) levels.push({ indent, ordered, count: 0 });
        const level = levels[levels.length - 1];
        level.ordered = ordered;
        level.count++;

        const depth = levels.length - 1;
        let text = item[3];
        // Pull wrapped lines up onto the item they belong to
        while (/^\s+\S/.test(lines[i + 1] || '') && !LIST_ITEM.test(lines[i + 1]) && !FENCE.test(lines[i + 1]) && !/^\s*(\$\$|>|#)/.test(lines[i + 1])) {
          text = `${text.trimEnd()} ${lines[++i].trim()}`;
        }

        let mark = '-'.repeat(depth + 1);
        if (ordered && depth === 0) mark = `${item[2]}.`;
        else if (ordered && depth === 1 && levels[0].ordered && level.count <= 26) {
          mark = `  ${String.fromCharCode(96 + level.count)}.`;
        }
        out.push(`${mark} ${convertInline(text)}`);
        continue;
      }

      if (!/^\s/.test(line)) levels = [];
      out.push(convertCallout(line) || convertInline(line));
    }

    return `+++\n\n${out.join('\n').trim()}\n\n+++`;
  }
}
