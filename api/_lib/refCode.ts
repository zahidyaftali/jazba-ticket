// A tracking link's code (?ref=instagram), as kept on visits and orders:
// lower-case letters, digits and dashes, up to 40. See api/_lib/insights.ts.
export function cleanRef(v: unknown): string {
  return typeof v === 'string'
    ? v
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '')
    : '';
}
