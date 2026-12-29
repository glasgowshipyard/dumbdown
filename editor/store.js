/**
 * Documents, kept in this browser. One localStorage key each, so two tabs
 * working on different documents never write over each other.
 *
 * localStorage rather than IndexedDB because writes finish before the page
 * closes. Nothing typed is lost to a closed tab.
 */

const DOC = 'dumbdown:doc:';
const CURRENT = 'dumbdown:current';
const SETTINGS = 'dumbdown:settings';

const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};

/** False when the browser refuses: storage full, or blocked altogether. */
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};

export const newDoc = (text = '') => ({
  id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
  text,
  created: Date.now(),
  updated: Date.now(),
});

export function listDocs() {
  const docs = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const doc = key.startsWith(DOC) && read(key);
      if (doc) docs.push(doc);
    }
  } catch { /* storage blocked: nothing saved to list */ }
  return docs.sort((a, b) => b.updated - a.updated);
}

export const loadDoc = (id) => read(DOC + id);
export const saveDoc = (doc) => write(DOC + doc.id, doc);
export const removeDoc = (id) => { try { localStorage.removeItem(DOC + id); } catch { /* blocked */ } };

export const currentId = () => read(CURRENT);
export const setCurrent = (id) => write(CURRENT, id);

const defaults = { face: 'quattro', size: 19, width: 'medium', theme: 'auto', focus: false, spellcheck: true, preview: false };
export const loadSettings = () => ({ ...defaults, ...read(SETTINGS) });
export const saveSettings = (settings) => write(SETTINGS, settings);

/** Calls back with (id, doc) when another tab saves or deletes a document. */
export function onOtherTab(callback) {
  window.addEventListener('storage', (event) => {
    if (event.key?.startsWith(DOC)) callback(event.key.slice(DOC.length), read(event.key));
  });
}
