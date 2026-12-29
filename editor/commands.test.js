import { EditorState, EditorSelection } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import * as commands from './commands.js';

/** Text with | for the cursor, or [[ and ]] around a selection. */
function open(marked) {
  let anchor = marked.indexOf('|');
  let head = anchor;
  let doc = marked.replace('|', '');
  if (anchor < 0) {
    anchor = marked.indexOf('[[');
    head = marked.indexOf(']]') - 2;
    doc = marked.replace('[[', '').replace(']]', '');
  }
  const view = {
    state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: history() }),
    dispatch(...specs) { view.state = (specs[0].startState ? specs[0] : view.state.update(...specs)).state; },
    focus() {},
  };
  return view;
}

function show({ state }) {
  const text = state.doc.toString();
  const { from, to, empty } = state.selection.main;
  return empty ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}[[${text.slice(from, to)}]]${text.slice(to)}`;
}

const after = (command, marked) => {
  const view = open(marked);
  const handled = command(view);
  return handled ? show(view) : false;
};

describe('Enter', () => {
  const enter = (text) => after(commands.enter, text);

  test('carries a list on', () => {
    expect(enter('- one|')).toBe('- one\n- |');
    expect(enter('-- one|')).toBe('-- one\n-- |');
    expect(enter('- one| two')).toBe('- one\n- |two');
  });

  test('replaces a selection instead of keeping it', () => {
    expect(enter('- one [[two]] three')).toBe('- one \n- |three');
  });

  test('numbers on, and moves the rest down', () => {
    expect(enter('1. a|\n2. b\n3. c')).toBe('1. a\n2. |\n3. b\n4. c');
    expect(enter('1. a\n  a. x|\n  b. y\n2. b')).toBe('1. a\n  a. x\n  b. |\n  c. y\n2. b');
  });

  test('joins what is left of a selection across items', () => {
    expect(enter('1. a[[x\n2. b\n3. c]]d\n4. e')).toBe('1. a\n2. |d\n3. e');
  });

  test('an empty item steps out one level, then leaves', () => {
    expect(enter('- a\n-- |')).toBe('- a\n- |');
    expect(enter('- a\n- |')).toBe('- a\n|');
    expect(enter('1. a\n  a. x\n  b. |')).toBe('1. a\n  a. x\n2. |');
  });

  test('closes a new code fence, and leaves code alone', () => {
    expect(enter('```js|')).toBe('```js\n|\n```');
    expect(enter('```\n- x|\n```')).toBe(false);
  });

  test('is ordinary everywhere else', () => {
    expect(enter('words|')).toBe(false);
    expect(enter('|- one')).toBe(false);
  });
});

describe('Tab', () => {
  test('nests every selected item', () => {
    expect(after(commands.indent, '- [[a\n- b\n- c]]')).toBe('-- [[a\n-- b\n-- c]]');
    expect(after(commands.outdent, '-- [[a\n-- b\n- c]]')).toBe('- [[a\n- b\n- c]]');
  });

  test('turns a number into a letter and back, renumbering', () => {
    expect(after(commands.indent, '1. a\n2. b|\n3. c')).toBe('1. a\n  a. b|\n2. c');
    expect(after(commands.outdent, '1. a\n  a. b|\n2. c')).toBe('1. a\n2. b|\n3. c');
  });

  test('indents code without reading it as a list', () => {
    expect(after(commands.indent, '```\n- [[a\n- b]]\n```')).toBe('```\n  - [[a\n  - b]]\n```');
  });

  test('adds two spaces in prose', () => {
    expect(after(commands.indent, 'a|b')).toBe('a  |b');
  });
});

describe('markers', () => {
  test('on, swapped, off', () => {
    const title = commands.lineMark('// ');
    expect(after(title, 'Hello|')).toBe('// Hello|');
    expect(after(title, '/// Hello|')).toBe('// Hello|');
    expect(after(title, '// Hello|')).toBe('Hello|');
    expect(after(title, '|')).toBe('// |');
  });

  test('cover every selected line, skipping blanks', () => {
    expect(after(commands.lineMark('- '), '[[a\n\nb]]')).toBe('- [[a\n\n- b]]');
    expect(after(commands.lineMark('1. '), '[[a\nb]]')).toBe('1. [[a\n2. b]]');
  });

  test('a number continues the list above', () => {
    expect(after(commands.lineMark('1. '), '4. a\n|b')).toBe('4. a\n5. |b');
  });

  test('a label leaves its word selected', () => {
    expect(after(commands.label, 'Linux only|')).toBe('[[[NOTE]]] Linux only');
  });

  test('backspace takes a whole marker', () => {
    expect(after(commands.backspace, '/// |Hi')).toBe('|Hi');
    expect(after(commands.backspace, '/// H|i')).toBe(false);
  });
});

describe('wrapping', () => {
  test('on and off again', () => {
    const code = commands.surround('`');
    expect(after(code, 'a [[b]] c')).toBe('a `[[b]]` c');
    expect(after(code, 'a `[[b]]` c')).toBe('a [[b]] c');
    expect(after(code, 'a |')).toBe('a `|`');
  });

  test('math is inline in a sentence and a block on its own line', () => {
    expect(after(commands.math, 'so [[x]] is')).toBe('so $[[x]]$ is');
    expect(after(commands.math, '|')).toBe('$$\n|\n$$');
  });

  test('a code block never swallows the line you are on', () => {
    expect(after(commands.codeBlock, 'words|')).toBe('words\n\n```\n|\n```');
    expect(after(commands.codeBlock, '[[a\nb]]')).toBe('```\n[[a\nb]]\n```');
  });
});

describe('caps', () => {
  test('gives the original casing back', () => {
    const view = open('[[Alice in Paris]]');
    commands.caps(view);
    expect(show(view)).toBe('[[ALICE IN PARIS]]');
    commands.caps(view);
    expect(show(view)).toBe('[[Alice in Paris]]');
  });

  test('uses the word under the cursor', () => {
    expect(after(commands.caps, 'very imp|ortant')).toBe('very IMP|ORTANT');
  });
});

test('one undo reverses one command', () => {
  const view = open('1. a|\n2. b');
  commands.enter(view);
  undo(view);
  expect(view.state.doc.toString()).toBe('1. a\n2. b');
});
