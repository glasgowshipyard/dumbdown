/**
 * How dumbdown looks while you write it.
 *
 * The text is never changed or hidden: markers stay on the page, hung in the
 * margin so the words line up. The one exception is math, which is typeset
 * until the cursor goes into it.
 */

import { StateField, StateEffect, RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { parse, inline } from '../src/dumbdown.js';
import { linesOf } from './commands.js';
import { math, codeSpans } from './typeset.js';

/** Dispatched when KaTeX or the highlighter arrives. */
export const redraw = StateEffect.define();

export const blocksField = StateField.define({
  create: (state) => parse(linesOf(state)),
  update: (blocks, tr) => (tr.docChanged ? parse(linesOf(tr.state)) : blocks),
});

const lineDeco = (cls, style) => Decoration.line({ class: cls, ...(style && { attributes: { style } }) });
const markDeco = Object.fromEntries([
  'dd-hang', 'dd-item-mark', 'dd-tick', 'dd-code', 'dd-tex', 'dd-link', 'dd-label-word', 'dd-quote-mark',
].map((cls) => [cls, Decoration.mark({ class: cls })]));
const spanDeco = {};
const tok = (cls) => (spanDeco[cls] ||= Decoration.mark({ class: cls }));

function styleLines(view) {
  const { state } = view;
  const { doc } = state;
  const blocks = state.field(blocksField);
  const decos = [];
  const add = (at, deco) => decos.push(deco.range(at));
  const mark = (cls, from, to) => { if (to > from) decos.push(markDeco[cls].range(from, to)); };

  const prose = (text, offset) => {
    for (const t of inline(text)) {
      const from = offset + t.from;
      const to = offset + t.to;
      if (t.type === 'code') mark('dd-code', from, to);
      else if (t.type === 'math') mark('dd-tex', from, to);
      else if (t.type === 'link') mark('dd-link', from, to);
    }
  };

  for (const range of view.visibleRanges) {
    const first = doc.lineAt(range.from).number - 1;
    const last = doc.lineAt(range.to).number - 1;

    for (const b of blocks) {
      if (b.to < first) continue;
      if (b.from > last) break;
      const line = doc.line(b.from + 1);

      if (b.type === 'heading') {
        add(line.from, lineDeco(`dd-h${b.level}`));
        mark('dd-hang', line.from, line.from + b.mark.length);
        prose(line.text.slice(b.mark.length), line.from + b.mark.length);
      } else if (b.type === 'callout') {
        add(line.from, lineDeco(b.marker === '!!' ? 'dd-action' : 'dd-insight'));
        mark('dd-hang', line.from, line.from + b.mark.length);
        const label = /^\[[A-Z][A-Z0-9 _-]*\]/.exec(b.text);
        if (label) mark('dd-label-word', line.from + b.mark.length, line.from + b.mark.length + label[0].length);
        prose(b.text, line.from + b.mark.length);
      } else if (b.type === 'item') {
        // "  a. " brings its own indent; dashes are stepped in by depth
        const hang = b.mark.length + (b.kind === 'letter' ? 0.4 : 0);
        add(line.from, lineDeco('dd-item', `--depth:${b.kind === 'letter' ? 0 : b.depth};--hang:${hang}ch`));
        mark('dd-item-mark', line.from, line.from + b.mark.length);
        prose(b.text, line.from + b.mark.length);
      } else if (b.type === 'label') {
        add(line.from, lineDeco(`dd-label dd-label-${/^(WARN|CAUTION)/.test(b.label) ? 'warning' : /^(ERROR|DANGER|URGENT)/.test(b.label) ? 'error' : 'note'}`));
        mark('dd-label-word', line.from, line.from + b.label.length + 2);
        prose(line.text, line.from);
      } else if (b.type === 'marker') {
        add(line.from, lineDeco('dd-marker'));
      } else if (b.type === 'quote' || b.type === 'para') {
        for (let n = Math.max(b.from, first); n <= Math.min(b.to, last); n++) {
          const l = doc.line(n + 1);
          if (b.type === 'quote') {
            add(l.from, lineDeco('dd-quote'));
            if (n === b.from) mark('dd-quote-mark', l.from, l.from + 1);
          }
          prose(l.text, l.from);
        }
      } else if (b.type === 'code') {
        const bodyFrom = b.from + 1;
        for (let n = Math.max(b.from, first); n <= Math.min(b.to, last); n++) {
          const l = doc.line(n + 1);
          const fence = n === b.from || (n === b.to && b.closed);
          add(l.from, lineDeco(`dd-block${fence ? ' dd-fence' : ''}${n === b.from ? ' dd-block-first' : ''}${n === b.to ? ' dd-block-last' : ''}`));
        }
        if (b.text && b.text.length < 50000) {
          const offset = doc.line(Math.min(bodyFrom + 1, doc.lines)).from;
          for (const [from, to, cls] of codeSpans(b.text, b.lang)) decos.push(tok(cls).range(offset + from, offset + to));
        }
      } else if (b.type === 'math') {
        for (let n = Math.max(b.from, first); n <= Math.min(b.to, last); n++) {
          const l = doc.line(n + 1);
          add(l.from, lineDeco(`dd-block dd-math-source${n === b.from ? ' dd-block-first' : ''}${n === b.to ? ' dd-block-last' : ''}`));
        }
      }
    }
  }
  return Decoration.set(decos, true);
}

const lineStyles = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = styleLines(view); }

  update(u) {
    if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(redraw)))) {
      this.decorations = styleLines(u.view);
    }
  }
}, { decorations: (plugin) => plugin.decorations });

class MathWidget extends WidgetType {
  constructor(tex, display, editing) {
    super();
    Object.assign(this, { tex, display, editing });
    this.html = math(tex, display);
  }

  eq(other) { return other.html === this.html && other.display === this.display && other.editing === this.editing; }

  toDOM() {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className = `dd-math${this.display ? ' dd-math-display' : ''}${this.editing ? ' dd-math-editing' : ''}`;
    el.innerHTML = this.html;
    return el;
  }

  ignoreEvent(event) { return this.editing && event.type !== 'mousedown'; }
}

function typesetMath(state) {
  const { doc, selection } = state;
  const builder = new RangeSetBuilder();
  const touched = (from, to) => selection.ranges.some((r) => r.from <= to && r.to >= from);

  for (const b of state.field(blocksField)) {
    if (b.type === 'math') {
      const { from } = doc.line(b.from + 1);
      const { to } = doc.line(b.to + 1);
      if (!b.tex) continue;
      // While you edit a formula, show the result underneath it.
      if (touched(from, to)) builder.add(to, to, Decoration.widget({ widget: new MathWidget(b.tex, true, true), block: true, side: 1 }));
      else builder.add(from, to, Decoration.replace({ widget: new MathWidget(b.tex, true, false), block: true }));
      continue;
    }
    if (b.type === 'code' || b.type === 'blank' || b.type === 'marker') continue;
    for (let n = b.from; n <= b.to; n++) {
      const line = doc.line(n + 1);
      if (!line.text.includes('$')) continue;
      for (const t of inline(line.text)) {
        if (t.type !== 'math' || !t.tex) continue;
        const from = line.from + t.from;
        const to = line.from + t.to;
        if (!touched(from, to)) builder.add(from, to, Decoration.replace({ widget: new MathWidget(t.tex, false, false) }));
      }
    }
  }
  return builder.finish();
}

const mathField = StateField.define({
  create: typesetMath,
  update(value, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(redraw))) return typesetMath(tr.state);
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Up and Down go into a typeset formula instead of over it. */
export const enterMath = (forward) => (view) => {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty) return false;
  const at = state.doc.lineAt(main.head).number - 1;
  const next = view.moveVertically(main, forward).head;
  const row = view.coordsAtPos(next)?.top;
  const stuck = next === main.head || (row !== undefined && row === view.coordsAtPos(main.head)?.top);
  const target = stuck ? at + (forward ? 1 : -1) : state.doc.lineAt(next).number - 1;
  const passed = state.field(blocksField).filter((b) => b.type === 'math' && b.tex
    && (forward ? b.from > at && b.from <= target : b.to < at && b.to >= target));
  const block = forward ? passed[0] : passed.at(-1);
  if (!block) return false;
  const line = state.doc.line((forward ? block.from : block.to) + 1);
  view.dispatch({ selection: { anchor: forward ? line.from : line.to }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

/** The +++ that opens and closes every document. Part of the page, not the text. */
class CornerWidget extends WidgetType {
  constructor(end) { super(); this.end = end; }

  eq(other) { return other.end === this.end; }

  toDOM() {
    const el = document.createElement('div');
    el.className = `dd-corner ${this.end ? 'dd-corner-end' : 'dd-corner-start'}`;
    el.textContent = '+++';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }

  ignoreEvent() { return false; }
}

const corners = StateField.define({
  create: (state) => cornerSet(state.doc.length),
  update: (value, tr) => (tr.docChanged ? cornerSet(tr.state.doc.length) : value),
  provide: (field) => EditorView.decorations.from(field),
});

const cornerSet = (end) => Decoration.set([
  Decoration.widget({ widget: new CornerWidget(false), block: true, side: -1 }).range(0),
  Decoration.widget({ widget: new CornerWidget(true), block: true, side: 10 }).range(end),
]);

/** Marks the paragraph being written, so focus mode can quiet the others. */
const activeBlock = EditorView.decorations.compute([blocksField, 'selection'], (state) => {
  const n = state.doc.lineAt(state.selection.main.head).number - 1;
  const block = state.field(blocksField).find((b) => n >= b.from && n <= b.to);
  if (!block) return Decoration.none;
  const lines = [];
  for (let i = block.from; i <= block.to; i++) lines.push(lineDeco('dd-active').range(state.doc.line(i + 1).from));
  return Decoration.set(lines);
});

export const live = [blocksField, lineStyles, mathField, corners, activeBlock];
