import { EditorState, Compartment, Prec } from '@codemirror/state';
import { EditorView, keymap, drawSelection, dropCursor, placeholder, highlightSpecialChars } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { wrap, unwrap, titleOf, parse } from '../src/dumbdown.js';
import { toHtml } from '../src/dumbdown-html.js';
import { toMarkdown } from '../src/dumbdown-markdown.js';
import { MarkdownConverter } from '../src/markdown-converter.js';
import * as commands from './commands.js';
import * as store from './store.js';
import * as typeset from './typeset.js';
import { live, redraw, enterMath, blocksField } from './live.js';
import { welcome } from './welcome.js';

const $ = (selector) => document.querySelector(selector);
const root = document.documentElement;
const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

let doc; // the open document
let settings = store.loadSettings();
let unsaved = false;
let saveTimer;
let statusTimer;
const states = new Map(); // undo history of documents opened in this session
const files = new Map(); // files on disk this session may write back to

/* ---------- the marker strip ---------- */

const marks = [
  { id: 'title', glyph: '//', name: 'Title', keys: 'Mod-Alt-1', run: commands.lineMark('// ') },
  { id: 'subtitle', glyph: '///', name: 'Subtitle', keys: 'Mod-Alt-2', run: commands.lineMark('/// ') },
  { id: 'list', glyph: '-', name: 'List', keys: 'Mod-Shift-8', run: commands.lineMark('- ') },
  { id: 'numbered', glyph: '1.', name: 'Numbered', keys: 'Mod-Shift-7', run: commands.lineMark('1. ') },
  { id: 'outdent', glyph: '←', name: 'Un-nest', keys: 'Shift-Tab', run: commands.outdent, touch: true },
  { id: 'indent', glyph: '→', name: 'Nest', keys: 'Tab', run: commands.indent, touch: true },
  { id: 'emphasis', glyph: 'AA', name: 'Emphasis', keys: 'Mod-b', run: commands.caps },
  { id: 'quote', glyph: '" "', name: 'Quote', run: commands.surround('"') },
  { id: 'code', glyph: '` `', name: 'Code', run: commands.surround('`') },
  { id: 'codeblock', glyph: '```', name: 'Code block', run: commands.codeBlock },
  { id: 'math', glyph: '$ $', name: 'Math', keys: 'Mod-Shift-m', run: commands.math },
  { id: 'label', glyph: '[ ]', name: 'Label', run: commands.label },
  { id: 'action', glyph: '!!', name: 'Action', run: commands.lineMark('!! ') },
  { id: 'insight', glyph: '>>', name: 'Insight', run: commands.lineMark('>> ') },
];

const showKeys = (keys) => keys.split('-').map((k) => (
  { Mod: isMac ? '⌘' : 'Ctrl', Alt: isMac ? '⌥' : 'Alt', Shift: isMac ? '⇧' : 'Shift' }[k] || k.toUpperCase()
)).join(isMac ? '' : '+');

for (const mark of marks) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `mark${mark.touch ? ' touch-only' : ''}`;
  button.dataset.mark = mark.id;
  button.title = mark.keys ? `${mark.name} (${showKeys(mark.keys)})` : mark.name;
  const glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.textContent = mark.glyph;
  glyph.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = mark.name;
  button.append(glyph, name);
  // Keep the cursor, and a phone's keyboard, where they are.
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => mark.run(view));
  $('#marks').append(button);
}

/* ---------- the editor ---------- */

const spellcheck = new Compartment();
const spellcheckAttrs = () => EditorView.contentAttributes.of({ spellcheck: String(settings.spellcheck) });

// Phones turn a second hyphen into a dash. At the head of a line that hyphen
// was going to be a nested bullet, so put it back.
const keepHyphens = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== '—' && text !== '–') return false;
  const line = view.state.doc.lineAt(from);
  if (!/^-*$/.test(line.text.slice(0, from - line.from))) return false;
  const insert = from < to ? '--' : text === '—' ? '--' : '-';
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.type' });
  return true;
});

// Focus mode keeps the line being written at the middle of the screen.
const typewriter = EditorState.transactionExtender.of((tr) => {
  if (!settings.focus || tr.isUserEvent('select.pointer') || !(tr.docChanged || tr.selection)) return null;
  return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) };
});

const extensions = [
  Prec.high(keymap.of([
    { key: 'Enter', run: commands.enter },
    { key: 'Backspace', run: commands.backspace },
    { key: 'Tab', run: commands.indent, shift: commands.outdent },
    { key: 'ArrowUp', run: enterMath(false) },
    { key: 'ArrowDown', run: enterMath(true) },
    ...marks.filter((m) => m.keys?.startsWith('Mod')).map((m) => ({ key: m.keys, run: m.run, preventDefault: true })),
  ])),
  keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
  history(),
  search({ top: true }),
  EditorState.phrases.of({
    next: 'Next', previous: 'Previous', all: 'Select all', 'match case': 'Match case', regexp: 'Regex', 'by word': 'Whole words', replace: 'Replace', 'replace all': 'Replace all',
  }),
  drawSelection({ cursorBlinkRate: 1100 }),
  dropCursor(),
  highlightSpecialChars(),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ 'aria-label': 'Document', autocorrect: 'on', autocapitalize: 'sentences' }),
  spellcheck.of([]),
  placeholder('Start with // and a title, or just start.'),
  keepHyphens,
  typewriter,
  live,
  EditorView.updateListener.of(onUpdate),
];

const makeState = (text) => EditorState.create({ doc: text, extensions });
const view = new EditorView({ parent: $('#write') });
const textNow = () => view.state.doc.toString();

function onUpdate(update) {
  if (update.docChanged) {
    const typed = update.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.isUserEvent('move'));
    if (typed) {
      doc.updated = Date.now();
      unsaved = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 250);
    }
    if (update.transactions.some((tr) => tr.isUserEvent('input.type') || tr.isUserEvent('delete.backward'))) goQuiet();
    trackPaste(update);
    schedulePreview();
  }
  if (update.docChanged || update.selectionSet) {
    showActive();
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { showTitle(); showCount(); }, 150);
  }
}

/* ---------- saving ---------- */

let refused = false;

function save() {
  clearTimeout(saveTimer);
  if (!unsaved) return;
  doc.text = textNow();
  const ok = store.saveDoc(doc);
  unsaved = !ok;
  if (ok) keepStorage();
  if (!ok && !refused) {
    toast("This browser won't save any more. Export this document so you don't lose it.", { action: 'Export .txt', run: () => exportAs('txt'), stay: true, alert: true });
  }
  refused = !ok;
}

/** Ask the browser not to clear these documents when it runs short of space. */
let asked = false;
function keepStorage() {
  // Firefox puts up a permission prompt for this, which is no way to treat a writer.
  if (asked || /Firefox/.test(navigator.userAgent)) return;
  asked = true;
  navigator.storage?.persist?.().catch(() => {});
}

window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

store.onOtherTab((id, saved) => {
  states.delete(id);
  if (id === doc.id && saved && !unsaved && saved.text !== textNow()) {
    doc = saved;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: saved.text } });
  }
  if ($('#docs').matches(':popover-open')) showDocs();
});

/* ---------- documents ---------- */

function open(next, { cursor = 'end' } = {}) {
  if (doc) {
    save();
    states.set(doc.id, view.state);
    if (!textNow().trim()) store.removeDoc(doc.id);
  }
  doc = next;
  store.setCurrent(doc.id);
  const kept = states.get(doc.id);
  view.setState(kept?.doc.toString() === doc.text ? kept : makeState(doc.text));
  view.dispatch({
    effects: [spellcheck.reconfigure(spellcheckAttrs())],
    ...(!kept && { selection: { anchor: cursor === 'end' ? view.state.doc.length : 0 } }),
    scrollIntoView: cursor === 'end',
  });
  if (cursor === 'start') view.scrollDOM.scrollTop = 0;
  showTitle();
  showCount();
  showActive();
  renderPreview();
}

function create(text = '', options) {
  const fresh = store.newDoc(text);
  if (text) store.saveDoc(fresh);
  open(fresh, options);
  view.focus();
}

function remove(id) {
  const gone = id === doc.id ? { ...doc, text: textNow() } : store.loadDoc(id);
  if (id === doc.id) { clearTimeout(saveTimer); unsaved = false; }
  store.removeDoc(id);
  if (id === doc.id) {
    doc = null;
    const [next] = store.listDocs();
    if (next) open(next); else create();
  }
  showDocs();
  toast(`Deleted “${titleOf(gone.text)}”.`, { action: 'Undo', run: () => { store.saveDoc(gone); open(gone); showDocs(); } });
}

const ago = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'long' });
function when(time) {
  const minutes = Math.round((time - Date.now()) / 60000);
  if (minutes > -1) return 'Just now';
  if (minutes > -60) return ago.format(minutes, 'minute');
  if (minutes > -60 * 24) return ago.format(Math.round(minutes / 60), 'hour');
  if (minutes > -60 * 24 * 7) return ago.format(Math.round(minutes / 1440), 'day');
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const countWords = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function showDocs() {
  const list = $('#doc-list');
  list.replaceChildren(...store.listDocs().map((item) => {
    const row = document.createElement('li');
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'doc';
    if (item.id === doc.id) pick.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.className = 'doc-title';
    name.textContent = titleOf(item.text);
    const meta = document.createElement('span');
    meta.className = 'doc-meta';
    meta.textContent = `${when(item.updated)}, ${plural(countWords(item.text), 'word')}`;
    pick.append(name, meta);
    pick.addEventListener('click', () => {
      if (item.id !== doc.id) open(store.loadDoc(item.id) || item);
      $('#docs').hidePopover();
      view.focus();
    });
    const bin = document.createElement('button');
    bin.type = 'button';
    bin.className = 'doc-delete';
    bin.textContent = 'Delete';
    bin.setAttribute('aria-label', `Delete ${titleOf(item.text)}`);
    bin.addEventListener('click', () => remove(item.id));
    row.append(pick, bin);
    return row;
  }));
}

$('#docs').addEventListener('beforetoggle', (event) => { if (event.newState === 'open') { save(); showDocs(); } });
$('#new-doc').addEventListener('click', () => { $('#docs').hidePopover(); create(); });
$('#open-file').addEventListener('click', () => $('#file').click());

/* ---------- opening and exporting files ---------- */

const isMarkdown = (name) => /\.(md|markdown|mdown|mkd)$/i.test(name);
const readable = (file) => /\.(md|markdown|mdown|mkd|txt|text|dd|dumbdown)$/i.test(file.name) || file.type.startsWith('text/');

async function openFiles(list) {
  const chosen = [...list];
  const skipped = chosen.filter((f) => !readable(f));
  for (const file of chosen.filter(readable)) {
    const text = await file.text();
    const body = isMarkdown(file.name) && text.trim() ? unwrap(MarkdownConverter.convert(text)) : unwrap(text);
    create(body, { cursor: 'start' });
    toast(isMarkdown(file.name) ? `Converted ${file.name} to dumbdown.` : `Opened ${file.name}.`);
  }
  if (skipped.length) toast(`Can't open ${skipped.map((f) => f.name).join(', ')}. Use a .txt or .md file.`, { alert: true });
  $('#docs').hidePopover();
}

$('#file').addEventListener('change', (event) => { openFiles(event.target.files); event.target.value = ''; });

const carriesFiles = (event) => event.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  root.classList.add('dropping');
}, true);
window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) root.classList.remove('dropping'); }, true);
window.addEventListener('drop', (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  event.stopPropagation();
  root.classList.remove('dropping');
  openFiles(event.dataTransfer.files);
}, true);

const fileName = (extension) => {
  const slug = titleOf(textNow()).normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60);
  return `${slug || 'untitled'}.${extension}`;
};

function download(name, text, type) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

async function exportAs(kind) {
  if (kind === 'copy') {
    try {
      await navigator.clipboard.writeText(wrap(textNow()));
      toast('Copied the whole document.');
    } catch {
      toast("The browser wouldn't allow copying. Export a .txt instead.", { alert: true });
    }
  } else if (kind === 'txt') download(fileName('txt'), wrap(textNow()), 'text/plain');
  else if (kind === 'md') download(fileName('md'), toMarkdown(textNow()), 'text/markdown');
  else if (kind === 'pdf') {
    renderPreview(true);
    await typeset.settled();
    renderPreview(true);
    await document.fonts.ready;
    window.print();
  }
}

for (const button of document.querySelectorAll('[data-export]')) {
  button.addEventListener('click', () => { $('#export').hidePopover(); exportAs(button.dataset.export); });
}
window.addEventListener('beforeprint', () => renderPreview(true));

/** Save to a real file. Browsers that allow it keep writing to the same one. */
async function saveFile() {
  save();
  if (!window.showSaveFilePicker) { exportAs('txt'); return; }
  try {
    let handle = files.get(doc.id);
    if (!handle) {
      handle = await window.showSaveFilePicker({ suggestedName: fileName('txt'), types: [{ description: 'Dumbdown', accept: { 'text/plain': ['.txt'] } }] });
      files.set(doc.id, handle);
    }
    const out = await handle.createWritable();
    await out.write(wrap(textNow()));
    await out.close();
    toast(`Saved to ${handle.name}.`);
  } catch (error) {
    if (error.name === 'AbortError') return;
    files.delete(doc.id);
    toast("Couldn't write to that file. Try saving again to pick another.", { alert: true });
  }
}

/* ---------- pasted Markdown ---------- */

let pasted = null;

const looksLikeMarkdown = (text) => {
  const prose = parse(text).filter((b) => b.type !== 'code').flatMap((b) => b.lines || [b.text || '']).join('\n');
  return /^#{1,6}\s\S/m.test(prose) || /\*\*[^\s*][^*\n]*\*\*/.test(prose) || /\[[^\]\n]+\]\(https?:[^)\s]+\)/.test(prose) || /^>\s\S/m.test(prose);
};

function trackPaste(update) {
  if (pasted) {
    pasted.from = update.changes.mapPos(pasted.from, 1);
    pasted.to = update.changes.mapPos(pasted.to, -1);
  }
  if (!update.transactions.some((tr) => tr.isUserEvent('input.paste'))) return;
  update.changes.iterChanges((fromA, toA, from, to, inserted) => {
    const text = inserted.toString();
    if (commands.blockAt(update.state, from)?.type === 'code' || !looksLikeMarkdown(text)) return;
    pasted = { from, to };
    toast('That looks like Markdown.', { action: 'Convert it', wait: 12000, run: convertPaste });
  });
}

function convertPaste() {
  if (!pasted || pasted.to <= pasted.from) return;
  const { from, to } = pasted;
  pasted = null;
  const insert = unwrap(MarkdownConverter.convert(view.state.sliceDoc(from, to)));
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input', scrollIntoView: true });
  view.focus();
}

/* ---------- preview ---------- */

let previewTimer;
const page = $('#page');

function renderPreview(force = false) {
  if (!settings.preview && !force) return;
  page.innerHTML = toHtml(textNow(), typeset) || '<p class="empty">Nothing written yet.</p>';
  if (settings.preview) syncPreview();
}

function schedulePreview() {
  if (!settings.preview) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 80);
}

/** Line the preview up with whatever is at the top of the editor. */
function syncPreview() {
  const pane = $('#preview');
  if (!settings.preview || !pane.clientHeight) return;
  const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM;
  if (scrollTop < 8) { pane.scrollTop = 0; return; }
  if (scrollTop + clientHeight > scrollHeight - 8) { pane.scrollTop = pane.scrollHeight; return; }
  const block = view.lineBlockAtHeight(scrollTop - view.documentPadding.top);
  const line = view.state.doc.lineAt(block.from).number - 1;
  let above = null;
  let below = null;
  for (const el of page.querySelectorAll('[data-line]')) {
    if (Number(el.dataset.line) <= line) above = el; else { below = el; break; }
  }
  const top = (el) => el.getBoundingClientRect().top - page.getBoundingClientRect().top;
  if (!above) { pane.scrollTop = 0; return; }
  const from = Number(above.dataset.line);
  const share = below ? (line - from) / (Number(below.dataset.line) - from) : 0;
  pane.scrollTop = top(above) + (below ? (top(below) - top(above)) * share : 0);
}

view.scrollDOM.addEventListener('scroll', () => requestAnimationFrame(syncPreview), { passive: true });

// Click a passage in the preview to go to it in the text.
page.addEventListener('click', (event) => {
  const el = event.target.closest('[data-line]');
  if (!el || event.target.closest('a') || String(getSelection())) return;
  const line = view.state.doc.line(Math.min(Number(el.dataset.line) + 1, view.state.doc.lines));
  if (narrow.matches) set({ preview: false });
  view.dispatch({ selection: { anchor: line.to }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
  view.focus();
});

const narrow = matchMedia('(max-width: 860px)');

typeset.onTypesetReady(() => {
  view.dispatch({ effects: redraw.of(null) });
  renderPreview();
});

/* ---------- display settings ---------- */

function applySettings() {
  root.dataset.face = settings.face;
  root.dataset.width = settings.width;
  root.style.setProperty('--size', `${settings.size}px`);
  if (settings.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = settings.theme;
  root.classList.toggle('focusing', settings.focus);
  root.classList.toggle('previewing', settings.preview);
  $('#preview').hidden = !settings.preview;
  $('#toggle-preview').setAttribute('aria-pressed', settings.preview);
  $('#size').textContent = settings.size;
  $('#smaller').disabled = settings.size <= 15;
  $('#larger').disabled = settings.size >= 28;
  for (const input of document.querySelectorAll('#display input')) {
    if (input.type === 'radio') input.checked = settings[input.name] === input.value;
    else input.checked = settings[input.name];
  }
  view.requestMeasure();
}

function set(change) {
  settings = { ...settings, ...change };
  store.saveSettings(settings);
  applySettings();
  if ('spellcheck' in change) view.dispatch({ effects: spellcheck.reconfigure(spellcheckAttrs()) });
  if (change.preview) renderPreview();
  if (change.focus) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
}

$('#display').addEventListener('change', ({ target }) => set({ [target.name]: target.type === 'checkbox' ? target.checked : target.value }));
$('#smaller').addEventListener('click', () => set({ size: settings.size - 1 }));
$('#larger').addEventListener('click', () => set({ size: settings.size + 1 }));

function togglePreview() {
  set({ preview: !settings.preview });
  if (!settings.preview || !narrow.matches) view.focus();
}
$('#toggle-preview').addEventListener('click', togglePreview);

/* ---------- status, messages, quiet ---------- */

function showTitle() {
  const title = titleOf(textNow());
  $('#title').textContent = title;
  document.title = `${title} · dumbdown`;
}

function showCount() {
  const { main } = view.state.selection;
  const text = main.empty ? textNow() : view.state.sliceDoc(main.from, main.to);
  $('#count').textContent = plural(countWords(text), 'word') + (main.empty ? '' : ' selected');
}

function showActive() {
  const active = commands.activeMark(view.state, view.state.field(blocksField));
  for (const button of document.querySelectorAll('.mark')) button.classList.toggle('active', button.dataset.mark === active);
}

let toastTimer;
function toast(message, { action, run, stay, wait = 5000, alert } = {}) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.setAttribute('role', alert ? 'alert' : 'status');
  const text = document.createElement('span');
  text.textContent = message;
  el.replaceChildren(text);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = action || 'Close';
  button.addEventListener('click', () => { hideToast(); run?.(); });
  el.append(button);
  // Reopening puts it above any panel that is already showing.
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover();
  if (!stay) toastTimer = setTimeout(hideToast, action ? Math.max(wait, 8000) : wait);
}
function hideToast() { if ($('#toast').matches(':popover-open')) $('#toast').hidePopover(); }

// Everything but the page steps back while you type, and returns with the mouse.
let pointer = null;
const goQuiet = () => { pointer = null; root.classList.add('quiet'); };
const wake = () => root.classList.remove('quiet');
window.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  pointer ||= [event.clientX, event.clientY];
  if (Math.hypot(event.clientX - pointer[0], event.clientY - pointer[1]) > 12) wake();
});
window.addEventListener('pointerdown', wake);
for (const bar of document.querySelectorAll('.bar')) bar.addEventListener('focusin', wake);

/* ---------- keys that work anywhere on the page ---------- */

for (const el of document.querySelectorAll('[data-keys]')) el.title = `${el.dataset.name} (${showKeys(el.dataset.keys)})`;

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') wake();
  if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey) return;
  const run = {
    e: togglePreview,
    s: saveFile,
    o: () => $('#file').click(),
    '\\': () => $('#docs').togglePopover(),
    F: () => set({ focus: !settings.focus }),
    P: () => exportAs('pdf'),
  }[event.shiftKey ? event.key.toUpperCase() : event.key.toLowerCase()];
  if (!run) return;
  event.preventDefault();
  run();
});

/* ---------- phones: stay above the keyboard ---------- */

const viewport = window.visualViewport;
if (viewport) {
  const fit = () => {
    root.style.setProperty('--app-height', `${viewport.height}px`);
    root.style.setProperty('--app-top', `${viewport.offsetTop}px`);
  };
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  fit();
}

/* ---------- begin ---------- */

applySettings();
const saved = store.loadDoc(store.currentId()) || store.listDocs()[0];
if (saved) open(saved);
else create(welcome(mod).trim(), { cursor: 'start' });
if (matchMedia('(hover: hover)').matches) view.focus();
