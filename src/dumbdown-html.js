/**
 * Dumbdown to HTML, for the preview pane and PDF export.
 *
 * Everything the writer typed is escaped here. `math(tex, display)` and
 * `code(text, lang)` may be passed in to typeset those parts; they must return
 * safe HTML. Without them the source is shown as text.
 */

import { parse, inline } from './dumbdown.js';

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export function toHtml(text, { math, code } = {}) {
  const blocks = Array.isArray(text) ? text : parse(text);
  const typeset = math || ((tex, display) => `<code>${escapeHtml(display ? `$$${tex}$$` : `$${tex}$`)}</code>`);
  const highlight = code || ((source) => escapeHtml(source));

  const prose = (source) => inline(source).map((t) => {
    if (t.type === 'code') return `<code>${escapeHtml(t.text)}</code>`;
    if (t.type === 'math') return typeset(t.tex, t.display);
    if (t.type === 'link') return `<a href="${escapeHtml(t.href)}" rel="noopener">${escapeHtml(t.href)}</a>`;
    return escapeHtml(t.text);
  }).join('');
  const rows = (lines) => lines.map(prose).join('<br>\n');

  let i = 0;

  // Consecutive items at one depth and of one kind make a list. Deeper items
  // that follow belong to the item before them.
  function list(depth) {
    const first = blocks[i];
    const tag = first.kind === 'bullet' ? 'ul' : 'ol';
    const n = first.kind === 'number' ? parseInt(first.marker, 10)
      : first.kind === 'letter' ? first.marker.charCodeAt(0) - 96 : 1;
    let html = `<${tag}${first.kind === 'letter' ? ' type="a"' : ''}${n !== 1 ? ` start="${n}"` : ''} data-line="${first.from}">`;
    while (blocks[i]?.type === 'item' && blocks[i].depth >= depth && (blocks[i].depth > depth || blocks[i].kind === first.kind)) {
      const item = blocks[i++];
      html += `<li data-line="${item.from}">${prose(item.text)}`;
      while (blocks[i]?.type === 'item' && blocks[i].depth > item.depth) html += list(blocks[i].depth);
      html += '</li>';
    }
    return `${html}</${tag}>`;
  }

  let html = '';
  while (i < blocks.length) {
    const b = blocks[i];
    const at = `data-line="${b.from}"`;
    if (b.type === 'item') { html += `${list(b.depth)}\n`; continue; }
    i++;
    if (b.type === 'heading') html += `<h${b.level} ${at}>${prose(b.text)}</h${b.level}>\n`;
    else if (b.type === 'para') html += `<p ${at}>${rows(b.lines)}</p>\n`;
    else if (b.type === 'quote') html += `<blockquote ${at}><p>${rows(b.lines)}</p></blockquote>\n`;
    else if (b.type === 'code') html += `<pre ${at}><code>${highlight(b.text, b.lang)}</code></pre>\n`;
    else if (b.type === 'math') html += `<div class="math" ${at}>${typeset(b.tex, true)}</div>\n`;
    else if (b.type === 'callout') html += `<p class="callout ${b.marker === '!!' ? 'action' : 'insight'}" ${at}>${prose(b.text)}</p>\n`;
    else if (b.type === 'label') html += `<p class="label" ${at}><strong>${escapeHtml(b.label)}</strong> ${prose(b.text)}</p>\n`;
  }
  return html;
}
