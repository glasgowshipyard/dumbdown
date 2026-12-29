/**
 * Dumbdown to Markdown, for export.
 *
 * ALL CAPS stays ALL CAPS: there is no telling an emphasised word from an
 * acronym, so guessing at bold would be wrong half the time.
 */

import { parse, inline, unwrap } from './dumbdown.js';

const escapeText = (s) => s
  .replace(/([\\*[\]<])/g, '\\$1')
  .replace(/(^|[^\w])_|_(?=[^\w]|$)/g, (m) => m.replace('_', '\\_'));

const prose = (text) => inline(text).map((t) => (
  t.type === 'text' ? escapeText(t.text) : text.slice(t.from, t.to)
)).join('');

// Text that would turn into a heading, list or quote if left bare.
const line = (text) => prose(text).replace(/^(\s*)([#>+-]|\d+(?=\.\s))/, (m, space, mark) => (
  /\d/.test(mark) ? m : `${space}\\${mark}`
));

// Dumbdown keeps the line breaks you type. Two trailing spaces do the same here.
const rows = (lines, prefix = '') => lines.map((l) => prefix + line(l)).join('  \n');

export function toMarkdown(text) {
  const blocks = parse(unwrap(text));
  const out = [];
  const gap = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };

  blocks.forEach((b, n) => {
    const previous = blocks[n - 1];
    // Markdown needs air between blocks that dumbdown lets sit together.
    if (previous && previous.type !== 'blank' && b.type !== 'blank' && !(previous.type === 'item' && b.type === 'item')) {
      gap();
    }
    switch (b.type) {
      case 'heading': out.push(`${'#'.repeat(b.level)} ${prose(b.text)}`); break;
      case 'para': out.push(rows(b.lines)); break;
      case 'quote': out.push(rows(b.lines, '> ')); break;
      case 'code': out.push(`\`\`\`${b.lang}\n${b.text}\n\`\`\``); break;
      case 'math': out.push(`$$\n${b.tex}\n$$`); break;
      case 'callout': out.push(`**${b.marker === '>>' ? '\\>>' : '!!'} ${prose(b.text)}**`); break;
      case 'label': out.push(`**\\[${b.label}\\]** ${prose(b.text)}`.trimEnd()); break;
      case 'item': {
        // Four spaces nest under both "- " and "1. " everywhere.
        const pad = '    '.repeat(b.depth);
        const mark = b.kind === 'bullet' ? '-' : b.kind === 'number' ? b.marker : `${b.marker.charCodeAt(0) - 96}.`;
        out.push(`${pad}${mark} ${prose(b.text)}`);
        break;
      }
      case 'blank': gap(); break;
      default:
    }
  });

  return `${out.join('\n').trim()}\n`;
}
