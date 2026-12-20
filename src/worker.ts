import { buildPushPayload, type PushSubscription, type VapidKeys } from '@block65/webcrypto-web-push';

export interface Env {
  ASSETS: Fetcher;
  DATA: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
}

type Cd = { id: string; perso: string; kind: 'el' | 'sr' | 'ar'; readyAt: number };
type Device = { subscription: PushSubscription | null; cds: Cd[]; notified: Record<string, number>; updatedAt: number };

const NAMES: Record<Cd['kind'], string> = { el: 'Étoffe lunaire', sr: 'Sel raffiné', ar: 'Barre d’arcanite' };
const ID_RE = /^[a-zA-Z0-9-]{16,64}$/;
const INDEX_KEY = 'index';
// A CD that became ready longer ago than this is not announced any more (avoids a burst after an outage).
const LATE_LIMIT_MS = 6 * 3600 * 1000;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

function cleanCds(input: unknown): Cd[] | null {
  if (!Array.isArray(input) || input.length > 100) return null;
  const out: Cd[] = [];
  for (const c of input) {
    if (!c || typeof c !== 'object') return null;
    const { id, perso, kind, readyAt } = c as Record<string, unknown>;
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    if (typeof perso !== 'string' || perso.length < 1 || perso.length > 40) return null;
    if (kind !== 'el' && kind !== 'sr' && kind !== 'ar') return null;
    if (typeof readyAt !== 'number' || !Number.isFinite(readyAt)) return null;
    out.push({ id, perso, kind, readyAt });
  }
  return out;
}

function cleanSubscription(input: unknown): PushSubscription | null | undefined {
  if (input === null) return null;
  if (!input || typeof input !== 'object') return undefined;
  const s = input as Record<string, any>;
  if (typeof s.endpoint !== 'string' || !s.endpoint.startsWith('https://') || s.endpoint.length > 1000) return undefined;
  if (!s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string') return undefined;
  return { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}

async function readIndex(env: Env): Promise<string[]> {
  return (await env.DATA.get<string[]>(INDEX_KEY, 'json')) ?? [];
}

async function writeIndex(env: Env, ids: string[]) {
  await env.DATA.put(INDEX_KEY, JSON.stringify([...new Set(ids)]));
}

async function sendPush(env: Env, sub: PushSubscription, data: Record<string, unknown>): Promise<number> {
  const vapid: VapidKeys = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const payload = await buildPushPayload({ data: JSON.stringify(data), options: { ttl: 6 * 3600, urgency: 'high' } }, sub, vapid);
  const res = await fetch(sub.endpoint, payload);
  return res.status;
}

function messageFor(due: Cd[]) {
  if (due.length === 1) {
    const c = due[0];
    return { title: `${NAMES[c.kind]} : CD prêt`, body: `${c.perso} peut relancer son CD.`, tag: `cd-${c.id}`, url: '/#cd' };
  }
  return { title: `${due.length} CD prêts`, body: due.map((c) => `${c.perso} : ${NAMES[c.kind]}`).join('\n'), tag: 'cd-multi', url: '/#cd' };
}

async function checkDevice(env: Env, id: string, now: number): Promise<'keep' | 'drop'> {
  const dev = await env.DATA.get<Device>(`dev:${id}`, 'json');
  if (!dev) return 'drop';
  if (!dev.subscription) return 'keep';
  const due = dev.cds.filter((c) => c.readyAt <= now && c.readyAt > now - LATE_LIMIT_MS && dev.notified[c.id] !== c.readyAt);
  if (!due.length) return 'keep';
  const status = await sendPush(env, dev.subscription, messageFor(due));
  if (status === 404 || status === 410) {
    // The phone dropped this subscription: forget it until the app sends a new one.
    dev.subscription = null;
  } else if (status >= 200 && status < 300) {
    for (const c of due) dev.notified[c.id] = c.readyAt;
  } else {
    console.log(`push to ${id} answered ${status}`);
    return 'keep';
  }
  await env.DATA.put(`dev:${id}`, JSON.stringify(dev));
  return 'keep';
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/config' && req.method === 'GET') {
    return json({ vapidPublicKey: env.VAPID_PUBLIC_KEY ?? null });
  }
  const m = url.pathname.match(/^\/api\/devices\/([^/]+)(\/test)?$/);
  if (!m || !ID_RE.test(m[1])) return json({ error: 'not_found' }, 404);
  const id = m[1];
  const key = `dev:${id}`;

  if (m[2]) {
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    const dev = await env.DATA.get<Device>(key, 'json');
    if (!dev?.subscription) return json({ error: 'no_subscription' }, 409);
    const status = await sendPush(env, dev.subscription, { title: 'Notifications activées', body: 'Tu seras prévenu quand un CD sera prêt.', tag: 'test', url: '/#cd' });
    return json({ status }, status >= 200 && status < 300 ? 200 : 502);
  }

  if (req.method === 'PUT') {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return json({ error: 'bad_json' }, 400);
    const cds = cleanCds(body.cds);
    const subscription = cleanSubscription(body.subscription);
    if (!cds || subscription === undefined) return json({ error: 'bad_body' }, 400);
    const old = await env.DATA.get<Device>(key, 'json');
    const notified: Record<string, number> = {};
    for (const c of cds) if (old?.notified[c.id] === c.readyAt) notified[c.id] = c.readyAt;
    // A CD that is already ready when it is saved needs no notification.
    for (const c of cds) if (c.readyAt <= Date.now() && !old?.cds.some((o) => o.id === c.id && o.readyAt === c.readyAt)) notified[c.id] = c.readyAt;
    const dev: Device = { subscription, cds, notified, updatedAt: Date.now() };
    await env.DATA.put(key, JSON.stringify(dev));
    const ids = await readIndex(env);
    if (!ids.includes(id)) await writeIndex(env, [...ids, id]);
    return json({ ok: true });
  }

  if (req.method === 'DELETE') {
    await env.DATA.delete(key);
    await writeIndex(env, (await readIndex(env)).filter((x) => x !== id));
    return json({ ok: true });
  }
  return json({ error: 'method' }, 405);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (e) {
        console.log('api error', e);
        return json({ error: 'server' }, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = Date.now();
    const ids = await readIndex(env);
    const results = await Promise.allSettled(ids.map((id) => checkDevice(env, id, now)));
    const drop = ids.filter((_, i) => results[i].status === 'fulfilled' && (results[i] as PromiseFulfilledResult<string>).value === 'drop');
    if (drop.length) ctx.waitUntil(writeIndex(env, ids.filter((x) => !drop.includes(x))));
  },
} satisfies ExportedHandler<Env>;
