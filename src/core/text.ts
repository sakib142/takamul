/**
 * Small text helpers shared by the activity store and the connectors. These
 * live in core because core must not import from connectors/.
 */

/** Strip the minimal HTML subset the renderer emits, back to readable text. */
export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Turn a first message into a short thread name ("add exportCsv…" → "add-exportcsv"). */
export function slugName(text: string, max = 32): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .join('-')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug || 'session';
}
