// An event's description is plain text, or HTML once it was formatted in the
// editor (DescriptionField.tsx). These work on the server and in the browser;
// showing the HTML safely is src/descriptionHtml.tsx.

const TAG = /<\/?(?:p|br|b|strong|i|em|u|s|a|span|div|ul|ol|li|h[1-6]|blockquote|hr|img|table|tbody|thead|tr|td|th)(?:\s[^<>]*)?\/?>/i;

export function isHtmlDescription(description: string): boolean {
  return TAG.test(description);
}

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', pound: '£' };

/** The description as plain text, one line per paragraph. Plain text comes
 *  back as it is. */
export function descriptionText(description: string, { skipHeadings = false } = {}): string {
  if (!isHtmlDescription(description)) return description;
  let html = description.slice(0, 20000);
  for (const tag of ['script', 'style']) html = html.replace(new RegExp(`<${tag}\\b[^<]*(?:<(?!/${tag}>)[^<]*)*</${tag}>`, 'gi'), '');
  if (skipHeadings) html = html.replace(/<h[1-6]\b[^<>]*>.*?<\/h[1-6]>/gis, '\n');
  return html
    .replace(/<(?:br|hr)\b[^<>]*>|<\/(?:p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<\/?[a-z!][^<>]*>/gi, '')
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,6}));/gi, (all, dec, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
