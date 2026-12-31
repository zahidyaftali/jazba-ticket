// Stand-ins for the services the server talks to, so the real server code
// runs in tests: an in-memory Firestore (its REST interface), Stripe, and
// Firebase sign-in. Nothing here touches the internet or live data.
import { createServer } from 'node:http';
import https from 'node:https';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { fromFirestoreFields, toFirestoreFields } from '../api/_lib/firestoreAdmin';

type Doc = { fields: any; updateTime: string };
export const docs = new Map<string, Doc>();
let clock = 0;
const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();
export const put = (path: string, data: Record<string, unknown>) => docs.set(path, { fields: toFirestoreFields(data), updateTime: stamp() });
export const get = (path: string): any => (docs.has(path) ? fromFirestoreFields(docs.get(path)!.fields) : null);
export const list = (collection: string): any[] => [...docs.keys()].filter((k) => k.startsWith(`${collection}/`)).map((k) => ({ ...get(k), id: k.split('/')[1] }));

// ── Stripe ────────────────────────────────────────────────────────────────
export const stripe = { sessions: new Map<string, any>(), intents: new Map<string, any>(), charges: new Map<string, any>(), refunds: [] as any[] };
export function pay(sessionId: string): any {
  const s = stripe.sessions.get(sessionId);
  const n = sessionId.slice(-3);
  const charge = { id: `ch_${n}`, object: 'charge', amount: s.amount_total, amount_refunded: 0, currency: s.currency, refunded: false, payment_intent: `pi_${n}` };
  stripe.charges.set(charge.id, charge);
  stripe.intents.set(`pi_${n}`, { id: `pi_${n}`, object: 'payment_intent', status: 'succeeded', metadata: {}, latest_charge: charge });
  Object.assign(s, { payment_status: 'paid', status: 'complete', payment_intent: `pi_${n}` });
  return charge;
}
function nested(body: string): any {
  const out: any = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const keys = k.replace(/\]/g, '').split('[');
    let o = out;
    keys.forEach((key, i) => (i === keys.length - 1 ? (o[key] = v) : (o = o[key] ??= {})));
  }
  return out;
}
function stripeCall(method: string, path: string, body: string): [number, any] {
  const [, , kind, ...rest] = path.split('?')[0].split('/');
  const p = nested(body);
  if (kind === 'checkout' && method === 'POST' && rest.length === 1) {
    const id = `cs_test_${String(stripe.sessions.size + 1).padStart(3, '0')}`;
    const lines: any[] = Object.values(p.line_items);
    const s = { id, object: 'checkout.session', url: `https://checkout.stripe.com/${id}`, metadata: p.metadata, currency: lines[0].price_data.currency, amount_total: lines.reduce((n, l) => n + Number(l.price_data.unit_amount) * Number(l.quantity), 0), lines, status: 'open', payment_status: 'unpaid' };
    stripe.sessions.set(id, s);
    return [200, s];
  }
  if (kind === 'checkout') {
    const s = stripe.sessions.get(rest[1]);
    return s ? [200, { ...s, payment_intent: stripe.intents.get(s.payment_intent) || null }] : [404, { error: { message: 'none' } }];
  }
  if (kind === 'payment_intents') {
    const pi = stripe.intents.get(rest[0]);
    if (method === 'POST') Object.assign(pi.metadata, p.metadata);
    return [200, pi];
  }
  if (kind === 'charges') return [200, stripe.charges.get(rest[0])];
  if (kind === 'refunds') {
    const c = [...stripe.charges.values()].find((x) => x.payment_intent === p.payment_intent);
    if (Number(p.amount) > c.amount - c.amount_refunded) return [400, { error: { type: 'invalid_request_error', message: 'too much' } }];
    c.amount_refunded += Number(p.amount);
    c.refunded = c.amount_refunded === c.amount;
    stripe.refunds.push(p);
    return [200, { id: 're_1' }];
  }
  return [404, { error: { message: `no ${path}` } }];
}

// ── Firestore ─────────────────────────────────────────────────────────────
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
function firestoreCall(method: string, url: URL, body: any): [number, any] {
  const path = decodeURIComponent(url.pathname.split('/documents')[1] || '').replace(/^\//, '');
  const name = (k: string) => `projects/p/databases/(default)/documents/${k}`;
  const rel = (n: string) => n.split('/documents/')[1];
  if (path === ':commit') {
    for (const w of body.writes) {
      const key = rel(w.update?.name || w.delete || w.transform?.document);
      const c = w.currentDocument || {};
      if (c.exists === false && docs.has(key)) return [409, { error: { status: 'ALREADY_EXISTS' } }];
      if (c.exists === true && !docs.has(key)) return [404, { error: { status: 'NOT_FOUND' } }];
      if (c.updateTime && docs.get(key)?.updateTime !== c.updateTime) return [400, { error: { status: 'FAILED_PRECONDITION' } }];
    }
    for (const w of body.writes) {
      if (w.delete) docs.delete(rel(w.delete));
      else if (w.transform) {
        const d = docs.get(rel(w.transform.document))!;
        for (const t of w.transform.fieldTransforms) d.fields[t.fieldPath] = { integerValue: String(Number(d.fields[t.fieldPath]?.integerValue || 0) + Number(t.increment.integerValue)) };
      } else {
        const key = rel(w.update.name);
        const fields = w.updateMask ? { ...docs.get(key)!.fields } : {};
        for (const f of w.updateMask?.fieldPaths || []) delete fields[f];
        docs.set(key, { fields: { ...fields, ...w.update.fields }, updateTime: stamp() });
      }
    }
    return [200, {}];
  }
  if (path === ':runQuery') {
    const q = body.structuredQuery;
    const all = q.where ? (q.where.compositeFilter?.filters || [q.where]).map((x: any) => x.fieldFilter) : [];
    const hits = [...docs].filter(([k, d]) => k.startsWith(`${q.from[0].collectionId}/`) && all.every((f: any) =>
      f.op === 'IN' ? f.value.arrayValue.values.some((v: any) => same(v, d.fields[f.field.fieldPath])) : same(f.value, d.fields[f.field.fieldPath])));
    return [200, hits.map(([k, d]) => ({ document: { name: name(k), fields: d.fields, updateTime: d.updateTime } }))];
  }
  if (method === 'PATCH') {
    docs.set(path, { fields: { ...(docs.get(path)?.fields || {}), ...body.fields }, updateTime: stamp() });
    return [200, {}];
  }
  if (method === 'DELETE') return docs.delete(path), [200, {}];
  const d = docs.get(path);
  return d ? [200, { name: name(path), fields: d.fields, updateTime: d.updateTime }] : [404, {}];
}

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
export const sa: any = { client_email: 'test@test.iam.gserviceaccount.com', private_key: privateKey, project_id: 'gen-lang-client-0037466749' };
/** Sign-in tokens the fake Firebase accepts: token → user. */
export const users: Record<string, { uid: string; email: string }> = {
  buyer: { uid: 'u1', email: 'buyer@example.com' },
  other: { uid: 'u2', email: 'other@example.com' },
  guest: { uid: 'guest-abc', email: '' },
};

export async function startFakes(): Promise<() => void> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const isStripe = /^\/v1\/(checkout|payment_intents|charges|refunds)/.test(url.pathname);
      const [status, out] = isStripe ? stripeCall(req.method!, req.url!, raw) : firestoreCall(req.method!, url, raw ? JSON.parse(raw) : {});
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${port}`;
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify(sa);
  // Stripe's library uses node's https: send it to the stand-in.
  (https as any).request = (o: any, cb: any) => {
    const req = http.request({ host: '127.0.0.1', port, path: o.path, method: o.method, headers: o.headers, agent: false }, cb);
    // It waits for the secure connection before writing.
    req.once('socket', (s) => s.once('connect', () => s.emit('secureConnect')));
    return req;
  };
  syncBuiltinESMExports();
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input?.url || input);
    if (url.startsWith(`http://127.0.0.1:${port}`)) return real(input, init);
    if (url.includes('accounts:lookup')) {
      const u = users[JSON.parse(init.body).idToken];
      return new Response(JSON.stringify(u ? { users: [{ localId: u.uid, email: u.email }] } : {}), { status: u ? 200 : 400 });
    }
    if (url.includes('firestore.googleapis.com')) return real(`http://127.0.0.1:${port}${new URL(url).pathname}`, { ...init, headers: undefined });
    throw new Error(`Tests don't use the internet: ${url}`);
  }) as any;
  return () => {
    server.closeAllConnections();
    server.close();
  };
}
