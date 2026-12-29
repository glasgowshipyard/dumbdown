/**
 * KaTeX and code colouring, fetched the first time a document needs them.
 * Until they arrive the source is shown, which is readable anyway.
 */

import { escapeHtml } from '../src/dumbdown-html.js';

const LANGS = /^(jsx?|javascript|tsx?|typescript|py|python|json|sh|bash|shell|zsh)$/;
const listeners = new Set();
const loaded = {};
const pending = {};
const cache = new Map();

export const onTypesetReady = (fn) => listeners.add(fn);

function need(name, load) {
  if (loaded[name]) return loaded[name];
  pending[name] ||= load().then((module) => {
    loaded[name] = module;
    listeners.forEach((fn) => fn());
  }).catch((error) => {
    delete pending[name];
    console.warn(`Could not load ${name}`, error);
  });
  return null;
}

const katex = () => need('katex', async () => {
  const [module] = await Promise.all([import('katex'), stylesheet('./katex.css')]);
  return module.default;
});
const highlighter = () => need('highlight', () => import('./highlight.js'));

function stylesheet(href) {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(href, import.meta.url);
    link.onload = resolve;
    link.onerror = reject;
    document.head.append(link);
  });
}

export function math(tex, display) {
  const k = katex();
  if (!k) return `<span class="tex-source">${escapeHtml(tex)}</span>`;
  const key = `${display}${tex}`;
  if (!cache.has(key)) {
    if (cache.size > 1000) cache.clear();
    // `trust` stays off, so formulas cannot carry links or raw HTML.
    cache.set(key, k.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: 'var(--error)' }));
  }
  return cache.get(key);
}

/** [[from, to, class]] for a piece of code, or [] while loading or unknown. */
export function codeSpans(code, lang) {
  if (!LANGS.test(lang)) return [];
  const h = highlighter();
  const spans = [];
  if (h) h.highlight(code, lang, (from, to, cls) => spans.push([from, to, cls]));
  return spans;
}

export function code(source, lang) {
  let html = '';
  let at = 0;
  for (const [from, to, cls] of codeSpans(source, lang)) {
    html += `${escapeHtml(source.slice(at, from))}<span class="${cls}">${escapeHtml(source.slice(from, to))}</span>`;
    at = to;
  }
  return html + escapeHtml(source.slice(at));
}

/** Resolves once nothing is still loading. Printing waits on this. */
export const settled = () => Promise.all(Object.values(pending));
