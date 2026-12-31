// The page's title, description and address for search engines, kept in step
// with the page being shown.
const SITE = 'https://jazbatickets.com';
const HOME_DESCRIPTION = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';

function put(selector: string, make: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) document.head.appendChild((el = make()));
  el.setAttribute(attr, value);
}
const meta = (key: 'name' | 'property', name: string, value: string) =>
  put(`meta[${key}="${name}"]`, () => { const m = document.createElement('meta'); m.setAttribute(key, name); return m; }, 'content', value);

export function setPageHead(input: { title: string; description?: string; path: string; hidden?: boolean }): void {
  const url = `${SITE}${input.path}`;
  const description = input.description || HOME_DESCRIPTION;
  document.title = input.title;
  meta('name', 'description', description);
  meta('name', 'robots', input.hidden ? 'noindex, nofollow' : 'index, follow');
  meta('property', 'og:title', input.title);
  meta('property', 'og:description', description);
  meta('property', 'og:url', url);
  put('link[rel="canonical"]', () => { const l = document.createElement('link'); l.setAttribute('rel', 'canonical'); return l; }, 'href', url);
}

/** Structured data for the page; '' removes it. */
export function setStructuredData(json: string): void {
  document.getElementById('event-schema')?.remove();
  if (!json) return;
  const s = document.createElement('script');
  s.type = 'application/ld+json';
  s.id = 'event-schema';
  s.textContent = json;
  document.head.appendChild(s);
}
