/**
 * What the keys and the marker strip do to the text.
 *
 * Every command is a CodeMirror command: (view) => boolean. Each makes one
 * transaction, so one undo reverses it.
 */

import { EditorSelection } from '@codemirror/state';
import { parse, parseItem } from '../src/dumbdown.js';

const LINE_MARK = /^(\/{2,}\s+|(?:!!|>>)\s+|\s*-+\s+|\d+\.\s+|\s+[a-z]\.\s+|\[[A-Z][A-Z0-9 _-]*\]\s+)/;

export const linesOf = (state) => state.doc.toString().split('\n');

const letter = (n) => String.fromCharCode(97 + Math.min(n, 25));

/** The block under a position. */
export function blockAt(state, pos, blocks = parse(linesOf(state))) {
  const n = state.doc.lineAt(pos).number - 1;
  return blocks.find((b) => n >= b.from && n <= b.to) || null;
}

const inCode = (state, pos) => {
  const block = blockAt(state, pos);
  return block?.type === 'code' || block?.type === 'math';
};

function selectedLines(state) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  let last = state.doc.lineAt(to).number;
  // A selection that ends at the very start of a line doesn't include it.
  if (last > first && state.doc.line(last).from === to) last--;
  return [first, last];
}

/** The run of list items around a line, as [first, last] line numbers. */
function listAround(lines, n) {
  const isItem = (i) => lines[i] !== undefined && parseItem(lines[i], true);
  let first = n;
  let last = n;
  while (isItem(first - 1)) first--;
  while (isItem(last + 1)) last++;
  return [first, last];
}

/** Count numbers and letters in order again after items move. */
function renumber(lines, first, last) {
  let number = null;
  let letters = 0;
  for (let i = first; i <= last; i++) {
    const item = parseItem(lines[i], true);
    if (!item) continue;
    if (item.kind === 'number') {
      number = number === null ? parseInt(item.marker, 10) : number + 1;
      letters = 0;
      lines[i] = `${number}. ${item.text}`;
    } else if (item.kind === 'letter') {
      lines[i] = `  ${letter(letters++)}. ${item.text}`;
    } else if (item.depth === 0) {
      number = null;
      letters = 0;
    }
  }
}

/** Swap in changed lines, touching only the part of each that differs. */
function lineChanges(state, before, after) {
  const changes = [];
  before.forEach((old, i) => {
    const now = after[i];
    if (old === now) return;
    let tail = 0;
    while (tail < old.length && tail < now.length && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
    const { from, to } = state.doc.line(i + 1);
    changes.push({ from, to: to - tail, insert: now.slice(0, now.length - tail) });
  });
  return changes;
}

function apply(view, after, userEvent = 'input') {
  const changes = view.state.changes(lineChanges(view.state, linesOf(view.state), after));
  if (changes.empty) return true;
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1), userEvent, scrollIntoView: true });
  return true;
}

/** Enter: carry the list on, step out of an empty item, close a code fence. */
export function enter(view) {
  const { state } = view;
  if (state.selection.ranges.length > 1) return false;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const block = blockAt(state, from);

  if (block?.type === 'code') {
    if (block.closed || block.from !== line.number - 1 || from !== line.to || line.number !== state.doc.lines) return false;
    view.dispatch({ changes: { from, to, insert: '\n\n```' }, selection: { anchor: from + 1 }, userEvent: 'input', scrollIntoView: true });
    return true;
  }
  if (block?.type !== 'item' || from < line.from + block.mark.length) return false;

  const lines = linesOf(state);
  const at = line.number - 1;

  if (!block.text.trim() && from === to) {
    // Empty item: step out one level, or leave the list
    if (block.kind === 'bullet' && block.depth > 0) lines[at] = `${'-'.repeat(block.depth)} `;
    else if (block.kind === 'letter') lines[at] = '1. ';
    else lines[at] = '';
    const [first, last] = listAround(lines, at);
    if (lines[at]) renumber(lines, first, last);
    const changes = state.changes(lineChanges(state, linesOf(state), lines));
    view.dispatch({ changes, selection: { anchor: line.from + lines[at].length }, userEvent: 'input', scrollIntoView: true });
    return true;
  }

  const mark = block.kind === 'bullet' ? `${block.marker} `
    : block.kind === 'number' ? `${parseInt(block.marker, 10) + 1}. ` : '  a. ';
  const text = state.doc.sliceString(0, from) + '\n' + mark + state.doc.sliceString(to).replace(/^[ \t]+/, '');
  const before = text.split('\n');
  const after = [...before];
  renumber(after, ...listAround(after, at + 1));

  const changes = [{ from, to: to + /^[ \t]*/.exec(state.doc.sliceString(to, state.doc.lineAt(to).to))[0].length, insert: `\n${after[at + 1].slice(0, parseItem(after[at + 1], true).mark.length)}` }];
  const lastChanged = state.doc.lineAt(to).number;
  for (let i = at + 2; i < after.length; i++) {
    if (after[i] === before[i]) continue;
    const old = state.doc.line(lastChanged + (i - at - 1));
    const wasMark = parseItem(before[i], true).mark.length;
    changes.push({ from: old.from, to: old.from + wasMark, insert: after[i].slice(0, parseItem(after[i], true).mark.length) });
  }
  view.dispatch({ changes, selection: { anchor: from + changes[0].insert.length }, userEvent: 'input', scrollIntoView: true });
  return true;
}

/** Backspace just after a marker takes the whole marker, not half of it. */
export function backspace(view) {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1 || inCode(state, main.head)) return false;
  const line = state.doc.lineAt(main.head);
  const mark = LINE_MARK.exec(line.text)?.[0];
  if (!mark || main.head !== line.from + mark.length) return false;
  view.dispatch({ changes: { from: line.from, to: main.head }, userEvent: 'delete.backward' });
  return true;
}

function shift(view, step) {
  const { state } = view;
  const [first, last] = selectedLines(state);
  const lines = linesOf(state);
  const code = inCode(state, state.selection.main.from);
  let found = false;

  for (let n = first; n <= last; n++) {
    const i = n - 1;
    const item = !code && parseItem(lines[i], true);
    if (item) {
      found = true;
      if (item.kind === 'bullet') {
        const depth = Math.max(1, item.marker.length + step);
        lines[i] = `${'-'.repeat(depth)} ${item.text}`;
      } else if (item.kind === 'number' && step > 0 && n > 1 && parseItem(lines[i - 1], true)) {
        lines[i] = `  a. ${item.text}`;
      } else if (item.kind === 'letter' && step < 0) {
        lines[i] = `1. ${item.text}`;
      }
    } else if (code || first !== last || step < 0) {
      if (step > 0) lines[i] = lines[i] && `  ${lines[i]}`;
      else lines[i] = lines[i].replace(/^ {1,2}/, '');
    }
  }

  if (found) renumberAll(state, lines, first - 1, last - 1);
  else if (step > 0 && first === last) {
    view.dispatch(state.replaceSelection('  '), { userEvent: 'input', scrollIntoView: true });
    return true;
  }
  return apply(view, lines, step > 0 ? 'input.indent' : 'delete.dedent');
}

function renumberAll(state, lines, from, to) {
  // An item promoted from "a." to "1." must take its number from the one above.
  for (let i = from; i <= to; i++) {
    if (!parseItem(lines[i] ?? '', true)) continue;
    const [first, last] = listAround(lines, i);
    renumber(lines, first, last);
    i = last;
  }
}

/** Tab and Shift-Tab nest and un-nest every list item in the selection. */
export const indent = (view) => shift(view, 1);
export const outdent = (view) => shift(view, -1);

/**
 * Put a marker at the head of each selected line, or take it off if every line
 * already has it. A line only ever has one, so a new marker replaces the old.
 */
export const lineMark = (mark) => (view) => {
  const { state } = view;
  if (inCode(state, state.selection.main.from)) return false;
  const [first, last] = selectedLines(state);
  const lines = linesOf(state);
  const numbered = mark === '1. ';
  const wanted = [];
  for (let n = first; n <= last; n++) if (first === last || lines[n - 1].trim()) wanted.push(n - 1);

  const has = (line) => (numbered ? /^\d+\.\s/.test(line) : line.startsWith(mark));
  const off = wanted.every((i) => has(lines[i]));
  wanted.forEach((i, n) => {
    const bare = lines[i].replace(LINE_MARK, '');
    lines[i] = off ? bare : (numbered ? `${n + 1}. ` : mark) + bare;
  });
  if (numbered && !off && wanted.length) {
    const above = parseItem(lines[wanted[0] - 1] ?? '');
    if (above?.kind === 'number') renumberAll(state, lines, wanted[0], wanted[0]);
  }
  apply(view, lines);
  view.focus();
  return true;
};

/** [NOTE] at the head of the line, with the word selected ready to change. */
export function label(view) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (inCode(view.state, line.from)) return false;
  if (/^\[[A-Z][A-Z0-9 _-]*\]\s/.test(line.text)) return lineMark(/^\[[^\]]*\]\s+/.exec(line.text)[0])(view);
  lineMark('[NOTE] ')(view);
  view.dispatch({ selection: { anchor: line.from + 1, head: line.from + 5 } });
  return true;
}

/** Wrap the selection, unwrap it, or open an empty pair around the cursor. */
export const surround = (open, close = open) => (view) => {
  const { state } = view;
  view.dispatch(state.changeByRange((range) => {
    const before = state.sliceDoc(range.from - open.length, range.from);
    const after = state.sliceDoc(range.to, range.to + close.length);
    if (before === open && after === close) {
      return {
        changes: [{ from: range.from - open.length, to: range.from }, { from: range.to, to: range.to + close.length }],
        range: EditorSelection.range(range.anchor - open.length, range.head - open.length),
      };
    }
    return {
      changes: [{ from: range.from, insert: open }, { from: range.to, insert: close }],
      range: EditorSelection.range(range.anchor + open.length, range.head + open.length),
    };
  }), { userEvent: 'input', scrollIntoView: true });
  view.focus();
  return true;
};

/** Fences on their own lines around whatever is selected. */
const fenced = (fence) => (view) => {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const [first, last] = selectedLines(state);
  const start = state.doc.line(first);
  const end = state.doc.line(last);
  if (empty && start.text.trim()) {
    // Mid-paragraph: open the block underneath rather than swallow the line
    view.dispatch({ changes: { from: start.to, insert: `\n\n${fence}\n\n${fence}` }, selection: { anchor: start.to + 3 + fence.length }, userEvent: 'input', scrollIntoView: true });
  } else {
    view.dispatch({
      changes: [{ from: start.from, insert: `${fence}\n` }, { from: end.to, insert: `\n${fence}` }],
      selection: { anchor: from + fence.length + 1, head: to + fence.length + 1 },
      userEvent: 'input',
      scrollIntoView: true,
    });
  }
  view.focus();
  return true;
};

export const codeBlock = fenced('```');

/** Inline math in a sentence, display math on a line of its own. */
export function math(view) {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const whole = from <= line.from + /^\s*/.exec(line.text)[0].length && to >= line.to;
  return whole ? fenced('$$')(view) : surround('$')(view);
}

/**
 * ALL CAPS on, ALL CAPS off. Remembers what the words looked like before, so
 * "Alice in Paris" comes back as itself and not as "alice in paris".
 */
const originals = new Map();

export function caps(view) {
  const { state } = view;
  view.dispatch(state.changeByRange((range) => {
    const target = range.empty ? state.wordAt(range.head) : range;
    if (!target) return { range };
    const text = state.sliceDoc(target.from, target.to);
    const upper = text.toUpperCase();
    let next = upper;
    if (text === upper) next = originals.get(text) ?? text.toLowerCase();
    else originals.set(upper, text);
    const moved = range.empty ? range : EditorSelection.range(target.from, target.from + next.length);
    return { changes: { from: target.from, to: target.to, insert: next }, range: moved };
  }), { userEvent: 'input', scrollIntoView: true });
  view.focus();
  return true;
}

/** Which button in the strip describes the line the cursor is on. */
export function activeMark(state, blocks) {
  const block = blockAt(state, state.selection.main.head, blocks);
  if (!block) return null;
  if (block.type === 'heading') return block.level === 1 ? 'title' : 'subtitle';
  if (block.type === 'item') return block.kind === 'bullet' ? 'list' : 'numbered';
  if (block.type === 'callout') return block.marker === '!!' ? 'action' : 'insight';
  return { quote: 'quote', code: 'codeblock', math: 'math', label: 'label' }[block.type] || null;
}
