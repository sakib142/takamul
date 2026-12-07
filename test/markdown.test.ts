import { describe, expect, it } from 'vitest';
import {
  htmlToPlain,
  splitMarkdown,
  toSlack,
  toTelegramHtml,
} from '../src/render/markdown.js';

describe('toSlack', () => {
  it('converts bold, italic, links, headings, and bullets', () => {
    const md = '# Title\n\n**bold** and *italic* and [link](https://x.dev)\n- item';
    const out = toSlack(md);
    expect(out).toContain('*Title*');
    expect(out).toContain('*bold*');
    expect(out).toContain('_italic_');
    expect(out).toContain('<https://x.dev|link>');
    expect(out).toContain('• item');
  });

  it('leaves code fences and inline code untouched', () => {
    const md = 'before `**not bold**`\n```js\nconst a = "**also not**";\n```';
    const out = toSlack(md);
    expect(out).toContain('`**not bold**`');
    expect(out).toContain('const a = "**also not**";');
  });
});

describe('toTelegramHtml', () => {
  it('escapes HTML and builds tags', () => {
    const md = 'a < b & c **bold** `x<y>`';
    const out = toTelegramHtml(md);
    expect(out).toContain('a &lt; b &amp; c');
    expect(out).toContain('<b>bold</b>');
    expect(out).toContain('<code>x&lt;y&gt;</code>');
  });

  it('renders fences as pre/code with escaped content', () => {
    const md = '```ts\nconst a: Array<string> = [];\n```';
    const out = toTelegramHtml(md);
    expect(out).toContain('<pre><code class="language-ts">');
    expect(out).toContain('Array&lt;string&gt;');
  });

  it('round-trips to plain text', () => {
    const out = toTelegramHtml('a < b **bold**');
    expect(htmlToPlain(out)).toBe('a < b bold');
  });
});

describe('splitMarkdown', () => {
  it('returns everything when under the cap', () => {
    expect(splitMarkdown('short', 100)).toEqual(['short', '']);
  });

  it('prefers paragraph boundaries', () => {
    const raw = 'para one.\n\npara two.\n\n' + 'x'.repeat(100);
    const [head, rest] = splitMarkdown(raw, 60);
    expect(head.endsWith('para two.')).toBe(true);
    expect(rest).toBe('x'.repeat(100));
  });

  it('closes and reopens a fence when cutting inside code', () => {
    const raw = 'intro\n\n```python\n' + 'line\n'.repeat(60) + '```\nafter';
    const [head, rest] = splitMarkdown(raw, 120);
    expect(head.endsWith('```')).toBe(true);
    expect((head.match(/```/g) ?? []).length % 2).toBe(0);
    expect(rest.startsWith('```python\n')).toBe(true);
  });
});
