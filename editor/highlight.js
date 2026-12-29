/**
 * Colour for code blocks. Loaded only when a document has one in a language
 * we know.
 */

import { highlightTree, classHighlighter } from '@lezer/highlight';
import { StreamLanguage } from '@codemirror/language';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { parser as js } from '@lezer/javascript';
import { parser as python } from '@lezer/python';
import { parser as json } from '@lezer/json';

const ts = js.configure({ dialect: 'jsx ts' });
const jsx = js.configure({ dialect: 'jsx' });
const sh = StreamLanguage.define(shell).parser;

const parsers = {
  js: jsx, javascript: jsx, jsx, ts, tsx: ts, typescript: ts,
  py: python, python, json, sh, bash: sh, shell: sh, zsh: sh,
};

export const knows = (lang) => Object.hasOwn(parsers, lang);

/** Calls back with (from, to, className) for each coloured stretch. */
export function highlight(code, lang, callback) {
  highlightTree(parsers[lang].parse(code), classHighlighter, callback);
}
