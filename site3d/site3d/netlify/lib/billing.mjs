// Подписки: тарифы, подписанные токены доступа, учёт дневных лимитов, запросы к Stripe.
// Переменные окружения Netlify:
//   STRIPE_SECRET_KEY   — секретный ключ Stripe (sk_test_... или sk_live_...)
//   STRIPE_PRICE_BASIC  — ID цены «Базовый» (price_...)
//   STRIPE_PRICE_PRO    — ID цены «Про» (price_...)
//   SITE_URL            — адрес сайта (необязательно, по умолчанию берётся из запроса)
import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const PLANS = {
  free:  { name: 'Бесплатный', models: 2,   edits: 5,   photo: false },
  basic: { name: 'Базовый',    models: 20,  edits: 60,  photo: false },
  pro:   { name: 'Про',        models: 150, edits: 500, photo: true, unlimited: true },
};

export const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }
});

// ---------- токены ----------
const secret = () => crypto.createHash('sha256').update('masterskaja3d:' + (process.env.TOKEN_SECRET || process.env.STRIPE_SECRET_KEY || 'dev')).digest();
const b64 = b => Buffer.from(b).toString('base64url');
export function signToken(payload) {
  const body = b64(JSON.stringify(payload));
  const sig = b64(crypto.createHmac('sha256', secret()).update(body).digest());
  return body + '.' + sig;
}
// Возвращает payload, если подпись верна (срок проверяется отдельно)
export function readToken(tok) {
  if (typeof tok !== 'string' || !tok.includes('.')) return null;
  const [body, sig] = tok.split('.');
  const good = b64(crypto.createHmac('sha256', secret()).update(body).digest());
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
}
export function tokenFromRequest(req) {
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}
// Текущий тариф по токену (истёкший токен = бесплатный; клиент обновит его через /api/billing)
export function planOf(req) {
  const p = readToken(tokenFromRequest(req));
  if (p && p.exp > Date.now() && PLANS[p.plan]) return { plan: p.plan, sub: p.sub };
  return { plan: 'free', sub: null };
}

// ---------- лимиты ----------
const today = () => new Date().toISOString().slice(0, 10);
function store() { try { return getStore({ name: 'usage', consistency: 'strong' }); } catch { return null; } }
export async function getUsage(who) {
  const s = store(); if (!s) return { models: 0, edits: 0 };
  try { return (await s.get(today() + ':' + who, { type: 'json' })) || { models: 0, edits: 0 }; } catch { return { models: 0, edits: 0 }; }
}
export async function addUsage(who, kind) {
  const s = store(); if (!s) return;
  try {
    const key = today() + ':' + who;
    const u = (await s.get(key, { type: 'json' })) || { models: 0, edits: 0 };
    u[kind] = (u[kind] || 0) + 1;
    await s.setJSON(key, u);
  } catch (e) { console.log('usage write failed', e.message); }
}
export function whoOf(req, context, sub) {
  if (sub) return 'sub_' + sub;
  const ip = context?.ip || req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown';
  return 'ip_' + crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 24);
}
export function left(plan, usage) {
  const P = PLANS[plan];
  return { plan, models: Math.max(0, P.models - (usage.models || 0)), edits: Math.max(0, P.edits - (usage.edits || 0)), unlimited: !!P.unlimited, photo: P.photo };
}

// ---------- ключи доступа (чтобы войти с другого устройства) ----------
function keyStore() { try { return getStore({ name: 'access-keys', consistency: 'strong' }); } catch { return null; } }
export async function makeAccessKey(subId, customer) {
  const s = keyStore(); if (!s) return null;
  const existing = await s.get('sub:' + subId, { type: 'text' }).catch(() => null);
  if (existing) return existing;
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const raw = [...crypto.randomBytes(12)].map(b => abc[b % abc.length]).join('');
  const key = raw.match(/.{4}/g).join('-');
  await s.setJSON('key:' + key, { sub: subId, customer });
  await s.set('sub:' + subId, key);
  return key;
}
export async function lookupAccessKey(key) {
  const s = keyStore(); if (!s) return null;
  const k = String(key || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') || '';
  return await s.get('key:' + k, { type: 'json' }).catch(() => null);
}

// ---------- Stripe ----------
export const stripeReady = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_BASIC && process.env.STRIPE_PRICE_PRO);
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === 'object') form(v, key, out); else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}
export async function stripe(method, path, params) {
  const url = 'https://api.stripe.com/v1/' + path + (method === 'GET' && params ? '?' + form(params) : '');
  const r = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params || {})
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || ('stripe ' + r.status));
  return j;
}
export const planOfPrice = priceId =>
  priceId === process.env.STRIPE_PRICE_PRO ? 'pro' : priceId === process.env.STRIPE_PRICE_BASIC ? 'basic' : null;

// Проверить подписку в Stripe и выдать свежий токен (действует 3 дня, потом обновляется)
export async function tokenForSubscription(subId) {
  const sub = await stripe('GET', 'subscriptions/' + encodeURIComponent(subId));
  const active = ['active', 'trialing', 'past_due'].includes(sub.status);
  const plan = planOfPrice(sub.items?.data?.[0]?.price?.id);
  if (!active || !plan) return { plan: 'free', token: null, status: sub.status };
  const periodEnd = (sub.current_period_end || sub.items?.data?.[0]?.current_period_end || 0) * 1000;
  const exp = Math.min(Date.now() + 3 * 864e5, Math.max(periodEnd, Date.now() + 3600e3));
  return {
    plan, status: sub.status,
    token: signToken({ sub: sub.id, cus: sub.customer, plan, exp }),
    renews: periodEnd || null, cancelAtEnd: !!sub.cancel_at_period_end
  };
}
