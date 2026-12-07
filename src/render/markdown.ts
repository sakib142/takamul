/**
 * Conversion of the agent's CommonMark-ish output to platform dialects, plus
 * fence-aware splitting for message size caps.
 *
 * The converters are deliberately conservative: getting a streamed, possibly
 * truncated markdown fragment through without a platform 400 beats perfect
 * fidelity.
 */

interface Segment {
  code: boolean;
  lang?: string;
  text: string;
}

/** Split markdown into alternating prose / fenced-code segments. */
export function segment(md: string): Segment[] {
  const segments: Segment[] = [];
  const fence = /^```([^\n`]*)\n?/;
  let rest = md;
  let inCode = false;
  let lang: string | undefined;
  let buf = '';
  while (rest.length > 0) {
    const idx = rest.indexOf('```');
    if (idx === -1) {
      buf += rest;
      rest = '';
      break;
    }
    buf += rest.slice(0, idx);
    rest = rest.slice(idx);
    if (!inCode) {
      if (buf) segments.push({ code: false, text: buf });
      buf = '';
      const m = fence.exec(rest);
      lang = m && m[1] ? m[1].trim() : undefined;
      rest = rest.slice(m ? m[0].length : 3);
      inCode = true;
    } else {
      segments.push({ code: true, lang, text: buf });
      buf = '';
      rest = rest.slice(3);
      if (rest.startsWith('\n')) rest = rest.slice(1);
      inCode = false;
      lang = undefined;
    }
  }
  if (buf || segments.length === 0) {
    segments.push({ code: inCode, lang, text: buf });
  }
  return segments;
}

/** Protect inline code spans, run transform on the rest, then restore. */
function outsideInlineCode(text: string, transform: (s: string) => string): string {
  const parts = text.split(/(`[^`\n]*`)/);
  return parts.map((p, i) => (i % 2 === 1 ? p : transform(p))).join('');
}

function proseToSlack(text: string): string {
  // Pass order is load-bearing: single-star italic must convert while bold
  // still wears double stars, and headings emit mrkdwn bold only after the
  // italic pass can no longer touch them.
  return outsideInlineCode(text, (s) =>
    s
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<$2|$1>')
      .replace(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, '_$1_')
      .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
      .replace(/^(#{1,6})\s+(.+)$/gm, (_m, _h, title: string) => `*${title.trim()}*`)
      .replace(/~~([^~\n]+)~~/g, '~$1~')
      .replace(/^(\s*)-\s+/gm, '$1• '),
  );
}

/** Convert CommonMark-ish markdown to Slack mrkdwn. */
export function toSlack(md: string): string {
  return segment(md)
    .map((s) => (s.code ? '```\n' + s.text.replace(/```/g, "''' ") + '\n```' : proseToSlack(s.text)))
    .join('')
    .trim();
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function proseToTelegramHtml(text: string): string {
  // Order matters here too: escape first, then italic before bold, then the
  // rest, all on the escaped text.
  const parts = text.split(/(`[^`\n]*`)/);
  return parts
    .map((p, i) => {
      if (i % 2 === 1) {
        return `<code>${escapeHtml(p.slice(1, -1))}</code>`;
      }
      return escapeHtml(p)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
        .replace(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, '<i>$1</i>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/^(#{1,6})\s+(.+)$/gm, (_m, _h, title: string) => `<b>${title.trim()}</b>`)
        .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?;:])/g, '$1<i>$2</i>')
        .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
        .replace(/^(\s*)-\s+/gm, '$1• ');
    })
    .join('');
}

/** Convert CommonMark-ish markdown to Telegram HTML (parse_mode: "HTML"). */
export function toTelegramHtml(md: string): string {
  return segment(md)
    .map((s) =>
      s.code
        ? `<pre><code${s.lang ? ` class="language-${s.lang}"` : ''}>${escapeHtml(s.text)}</code></pre>`
        : proseToTelegramHtml(s.text),
    )
    .join('')
    .trim();
}

/** Strip Telegram HTML back to plain text (fallback when a parse-mode 400 hits). */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Split raw markdown so the head stays under rawCap characters, never cutting
 * inside a code fence without closing and reopening it.
 *
 * Returns [head, rest]; rest is '' when no split was needed.
 */
export function splitMarkdown(raw: string, rawCap: number): [string, string] {
  if (raw.length <= rawCap) return [raw, ''];

  const window = raw.slice(0, rawCap);
  const paragraph = window.lastIndexOf('\n\n');
  const line = window.lastIndexOf('\n');
  // Prefer a paragraph break, then a line break; fall back to a hard cut when
  // the only breaks sit so early that the head would be nearly empty.
  const floor = rawCap / 4;
  const cut = paragraph >= floor ? paragraph : line >= floor ? line : rawCap;

  let head = raw.slice(0, cut);
  let rest = raw.slice(cut).replace(/^\n+/, '');

  // Count fence markers to know whether the cut landed inside a code block.
  const fences = head.match(/```/g)?.length ?? 0;
  if (fences % 2 === 1) {
    const openIdx = head.lastIndexOf('```');
    const langLine = head.slice(openIdx + 3).split('\n', 1)[0]?.trim() ?? '';
    head = head.trimEnd() + '\n```';
    rest = '```' + (langLine ? langLine : '') + '\n' + rest;
  }
  return [head, rest];
}
