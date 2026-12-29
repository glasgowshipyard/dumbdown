import { parse, inline, wrap, unwrap, titleOf } from './dumbdown.js';
import { toHtml } from './dumbdown-html.js';
import { toMarkdown } from './dumbdown-markdown.js';
import { MarkdownConverter } from './markdown-converter.js';

const types = (text) => parse(text).map((b) => b.type);
const fromMd = (md) => unwrap(MarkdownConverter.convert(md));

describe('parse', () => {
  test('reads both heading levels and treats deeper ones as subtitles', () => {
    expect(parse('// One\n/// Two\n//// Three').map((b) => [b.level, b.text])).toEqual([[1, 'One'], [2, 'Two'], [2, 'Three']]);
  });

  test('a comment without a space, or a URL, is not a heading', () => {
    expect(types('//nope\n\nhttps://x.com')).toEqual(['para', 'blank', 'para']);
  });

  test('list depth and kind', () => {
    expect(parse('- a\n-- b\n1. c\n  a. d').map((b) => [b.kind, b.depth, b.text])).toEqual([
      ['bullet', 0, 'a'], ['bullet', 1, 'b'], ['number', 0, 'c'], ['letter', 1, 'd'],
    ]);
  });

  test('a sentence that starts with a letter and a full stop stays a sentence', () => {
    expect(types('a. b')).toEqual(['para']);
    expect(types('1. x\na. b')).toEqual(['item', 'item']);
  });

  test('nothing inside a code block is formatting', () => {
    const [block, ...rest] = parse('```js\n// not a title\n- not a list\n```');
    expect(block).toMatchObject({ type: 'code', lang: 'js', text: '// not a title\n- not a list', closed: true, from: 0, to: 3 });
    expect(rest).toEqual([]);
  });

  test('an unclosed code block runs to the end', () => {
    expect(parse('```\na')[0]).toMatchObject({ type: 'code', closed: false, to: 1 });
  });

  test('display math on one line or several', () => {
    expect(parse('$$x^2$$')[0]).toMatchObject({ type: 'math', tex: 'x^2' });
    expect(parse('$$\nx^2\n+1\n$$')[0]).toMatchObject({ type: 'math', tex: 'x^2\n+1', from: 0, to: 3 });
    expect(types('$$\nnever closed')).toEqual(['para']);
  });

  test('quotes can span lines, dialogue is not a quote', () => {
    expect(parse('"one\ntwo\nthree"')[0]).toMatchObject({ type: 'quote', lines: ['one', 'two', 'three'] });
    expect(types('"Hi," she said. "Go."')).toEqual(['para']);
    expect(types('“curly”')).toEqual(['quote']);
  });

  test('callouts, labels and markers', () => {
    expect(types('+++\n!! Do it\n>> Aha\n[NOTE] Linux only\n[x] done')).toEqual(['marker', 'callout', 'callout', 'label', 'para']);
  });
});

describe('inline', () => {
  const math = (s) => inline(s).filter((t) => t.type === 'math').map((t) => t.tex);

  test('money is not math', () => {
    expect(math('costs $5 and then $10')).toEqual([]);
    expect(math('between $5-$10')).toEqual([]);
  });

  test('math next to money', () => {
    expect(math('$x$ costs $5, $$y$$ costs $10')).toEqual(['x', 'y']);
  });

  test('code wins over math', () => {
    expect(inline('`$x$`').map((t) => t.type)).toEqual(['code']);
  });

  test('links drop trailing punctuation but keep balanced brackets', () => {
    const href = (s) => inline(s).find((t) => t.type === 'link').href;
    expect(href('see https://x.com/a.')).toBe('https://x.com/a');
    expect(href('(https://x.com)')).toBe('https://x.com');
    expect(href('https://en.wikipedia.org/wiki/A_(b)')).toBe('https://en.wikipedia.org/wiki/A_(b)');
  });

  test('tokens cover the whole string', () => {
    const s = 'a `b` $c$ https://d.e f';
    expect(inline(s).map((t) => s.slice(t.from, t.to)).join('')).toBe(s);
  });
});

describe('wrap and unwrap', () => {
  test('round trip, and wrapping twice changes nothing', () => {
    expect(unwrap(wrap('// Hi'))).toBe('// Hi');
    expect(wrap(wrap('// Hi'))).toBe(wrap('// Hi'));
  });

  test('titleOf', () => {
    expect(titleOf('+++\n\nintro\n\n// Real Title\n')).toBe('Real Title');
    expect(titleOf('just words')).toBe('just words');
    expect(titleOf('  ')).toBe('Untitled');
  });
});

describe('toHtml', () => {
  test('nests lists and keeps numbering', () => {
    expect(toHtml('- a\n-- b\n- c').replace(/ data-line="\d+"|\n/g, '')).toBe('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
    expect(toHtml('3. a\n  a. b').replace(/ data-line="\d+"|\n/g, '')).toBe('<ol start="3"><li>a<ol type="a"><li>b</li></ol></li></ol>');
  });

  test('escapes everything typed', () => {
    const html = toHtml('// <b>\n<img src=x onerror=alert(1)>\n\n```x"onclick="y\n<i>\n```\n\n[NOTE] <u>\n\nhttps://x.com/"onmouseover="z');
    expect(html).not.toMatch(/<(b|img|i|u)[ >]/);
    expect(html).not.toMatch(/\son\w+="/);
  });

  test('keeps the line breaks you typed', () => {
    expect(toHtml('one\ntwo')).toContain('one<br>\ntwo');
  });
});

describe('Markdown to dumbdown', () => {
  test('headings, setext included', () => {
    expect(fromMd('# **A**\n## B\n#### C\n\nD\n===')).toBe('// A\n/// B\n/// C\n\n// D');
  });

  test('leaves code blocks exactly as they were', () => {
    const code = '```python\n# comment\ndef __init__(self):\n    x = a * b * c\n\n\n\nend\n```';
    expect(fromMd(`**hi**\n\n${code}`)).toBe(`HI\n\n${code}`);
  });

  test('leaves inline code and math exactly as they were', () => {
    expect(fromMd('`__init__` and `**kwargs`')).toBe('`__init__` and `**kwargs`');
    expect(fromMd('$a_1$ then $b_2$ then $$c$$ and **$d$**')).toBe('$a_1$ then $b_2$ then $$c$$ and $d$');
  });

  test('emphasis anywhere on the line', () => {
    expect(fromMd('*start* mid **bold** (*end*) ***both***')).toBe('START mid BOLD (END) BOTH');
    expect(fromMd('2 * 3 * 4 and snake_case_name and __init__.py')).toBe('2 * 3 * 4 and snake_case_name and __init__.py');
  });

  test('list depth follows the indents in use', () => {
    expect(fromMd('- a\n    - b\n        - c\n- d')).toBe('- a\n-- b\n--- c\n- d');
    expect(fromMd('1. a\n   1. b\n   2. c\n2. d')).toBe('1. a\n  a. b\n  b. c\n2. d');
    expect(fromMd('1. a\n   - b')).toBe('1. a\n-- b');
  });

  test('wrapped list items become one line', () => {
    expect(fromMd('- a\n  b\n- c')).toBe('- a b\n- c');
  });

  test('a quote is one quote', () => {
    expect(fromMd('> a\n> b\n>\n> c')).toBe('"a\nb"\n\n"c"');
    expect(fromMd('> [!NOTE]\n> Linux only')).toBe('[NOTE] Linux only');
  });

  test('links keep their address', () => {
    expect(fromMd('[docs](https://x.com/a_b_c) and <https://y.com>')).toBe('docs (https://x.com/a_b_c) and https://y.com');
    expect(fromMd('[w](https://en.wikipedia.org/wiki/A_(b))')).toBe('w (https://en.wikipedia.org/wiki/A_(b))');
  });

  test('front matter does not become a heading', () => {
    expect(fromMd('---\ntitle: x\n---\n# T')).toBe('title: x\n\n// T');
  });

  test('rejects input that is not text', () => {
    expect(() => MarkdownConverter.convert('')).toThrow();
    expect(() => MarkdownConverter.convert(null)).toThrow();
  });
});

describe('dumbdown to Markdown', () => {
  test('exports the whole format', () => {
    expect(toMarkdown('+++\n// T\nline one\nline two\n/// S\n- a\n-- b\n1. c\n  a. d\n+++')).toBe(
      '# T\n\nline one  \nline two\n\n## S\n\n- a\n    - b\n1. c\n    1. d\n',
    );
  });

  test('escapes text that Markdown would misread', () => {
    expect(toMarkdown('2 * 3 * 4\n\n# not a heading')).toBe('2 \\* 3 \\* 4\n\n\\# not a heading\n');
  });

  test('survives a trip there and back', () => {
    const doc = [
      '// Title', '', 'Text with `code_x` and $a_1$ and 2 * 3.', '',
      '- one', '-- two', '- three', '', '1. one', '  a. two', '2. three', '',
      '"A quote', 'on two lines"', '', '!! Fix this', '', '>> Key point', '', '[NOTE] Linux only', '',
      '```js', '// comment', '', '', 'x * y * z', '```', '', '$$', 'x^2', '$$',
    ].join('\n');
    expect(fromMd(toMarkdown(doc))).toBe(doc);
  });
});
