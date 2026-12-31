// Visitor statistics (Google Analytics 4 and the Meta Pixel). Nothing loads
// until the team has entered an id (admin → Marketing) AND the visitor has
// said yes to cookies. Order numbers and private ticket links never leave the
// site: page addresses are sent without them.
import type { EventItem } from './types';

export interface PublicSiteConfig { ga4: string; metaPixel: string; walletIssuer: string }

const KEY = 'jazba-cookies';
export type CookieChoice = 'yes' | 'no' | '';

export function cookieChoice(): CookieChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'yes' || v === 'no' ? v : '';
  } catch {
    return 'no';
  }
}

let config: Promise<PublicSiteConfig> | null = null;
export const siteConfig = (): Promise<PublicSiteConfig> =>
  (config ??= fetch('/api/site-config').then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => ({ ga4: '', metaPixel: '', walletIssuer: '' })));

/** There is something to ask about. */
export const usesCookies = async () => {
  const c = await siteConfig();
  return !!(c.ga4 || c.metaPixel);
};

const w = window as any;
let ids: PublicSiteConfig | null = null;
let lastPage = '';
/** Pages whose address holds a private key or order number. */
const isPrivate = () => /^\/ticket\//.test(location.pathname) || /session_id=/.test(location.search);
const cleanUrl = () => location.origin + location.pathname;

function script(src: string) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

async function start(): Promise<boolean> {
  if (cookieChoice() !== 'yes' || isPrivate()) return false;
  if (ids) return true;
  const c = await siteConfig();
  if (ids) return true;
  if ((!c.ga4 && !c.metaPixel) || isPrivate()) return false;
  ids = c;
  if (c.ga4) {
    w.dataLayer = w.dataLayer || [];
    // eslint-disable-next-line prefer-rest-params
    w.gtag = function gtag() { w.dataLayer.push(arguments); };
    w.gtag('js', new Date());
    w.gtag('config', c.ga4, { send_page_view: false, page_location: cleanUrl() });
    script(`https://www.googletagmanager.com/gtag/js?id=${c.ga4}`);
  }
  if (c.metaPixel) {
    const n: any = (w.fbq = function fbq(...args: unknown[]) {
      if (n.callMethod) n.callMethod(...args);
      else n.queue.push(args);
    });
    w._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    // Pages are counted by pageView() below, not by watching the address.
    n.disablePushState = true;
    n('set', 'autoConfig', false, c.metaPixel);
    n('init', c.metaPixel);
    script('https://connect.facebook.net/en_US/fbevents.js');
  }
  return true;
}

/** Say yes or no; a "no" after a "yes" also clears what was stored. */
export function chooseCookies(choice: 'yes' | 'no'): void {
  const before = cookieChoice();
  try {
    localStorage.setItem(KEY, choice);
  } catch { /* asked again next time */ }
  if (choice === 'yes') return void pageView(true);
  if (before === 'yes') {
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (!/^(_ga|_gid|_fbp|_fbc)/.test(name)) continue;
      for (const domain of ['', `;domain=${location.hostname}`, `;domain=.${location.hostname.replace(/^www\./, '')}`]) {
        document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/${domain}`;
      }
    }
    if (ids) location.reload();
  }
}

export async function pageView(again = false): Promise<void> {
  const page = location.pathname;
  if (page === lastPage && !again) return;
  if (!(await start())) return;
  if (page !== location.pathname) return;
  lastPage = page;
  w.gtag?.('set', { page_location: cleanUrl(), page_title: document.title });
  w.gtag?.('event', 'page_view', { page_location: cleanUrl(), page_title: document.title });
  w.fbq?.('track', 'PageView');
}

type Step = 'view_item' | 'begin_checkout' | 'purchase';
const META: Record<Step, string> = { view_item: 'ViewContent', begin_checkout: 'InitiateCheckout', purchase: 'Purchase' };

/** A step towards buying. `value` is in US dollars, as prices are stored. */
export async function trackStep(step: Step, event: Pick<EventItem, 'id' | 'title'>, value: number, quantity = 1, orderId = ''): Promise<void> {
  if (!(await start())) return;
  const amount = Math.round(value * 100) / 100;
  w.gtag?.('event', step, {
    currency: 'USD', value: amount, ...(orderId ? { transaction_id: orderId } : {}),
    items: [{ item_id: event.id, item_name: event.title, quantity, price: quantity ? Math.round((amount / quantity) * 100) / 100 : amount }],
  });
  w.fbq?.('track', META[step], { content_ids: [event.id], content_name: event.title, content_type: 'product', currency: 'USD', value: amount, num_items: quantity }, ...(orderId ? [{ eventID: orderId }] : []));
}
