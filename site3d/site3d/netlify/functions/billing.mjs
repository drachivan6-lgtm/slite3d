// /api/billing — оплата и доступ:
//   {action:'status'}                    — текущий тариф и сколько осталось на сегодня
//   {action:'checkout', plan}            — ссылка на оплату Stripe
//   {action:'activate', session_id}      — после оплаты: выдать токен и ключ доступа
//   {action:'refresh'}                   — обновить токен (подпись старого токена + проверка в Stripe)
//   {action:'restore', key}              — войти по ключу доступа на другом устройстве
//   {action:'portal'}                    — ссылка на управление/отмену подписки
import {
  PLANS, json, readToken, tokenFromRequest, planOf, getUsage, whoOf, left,
  stripe, stripeReady, tokenForSubscription, makeAccessKey, lookupAccessKey
} from '../lib/billing.mjs';

const siteUrl = req => (process.env.SITE_URL || new URL(req.url).origin).replace(/\/$/, '');

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body = {}; try { body = await req.json(); } catch {}
  const action = body.action;
  try {
    if (action === 'status') {
      if (!stripeReady()) return json({ plan: 'free', payments: false });
      const { plan, sub } = planOf(req);
      const usage = await getUsage(whoOf(req, context, sub));
      return json({ ...left(plan, usage), payments: true, plans: PLANS });
    }

    if (!stripeReady()) return json({ error: 'Оплата скоро появится — подписки ещё не подключены' }, 503);

    if (action === 'checkout') {
      const plan = body.plan === 'pro' ? 'pro' : 'basic';
      const price = plan === 'pro' ? process.env.STRIPE_PRICE_PRO : process.env.STRIPE_PRICE_BASIC;
      const s = await stripe('POST', 'checkout/sessions', {
        mode: 'subscription',
        line_items: { 0: { price, quantity: 1 } },
        success_url: siteUrl(req) + '/?session_id={CHECKOUT_SESSION_ID}',
        cancel_url: siteUrl(req) + '/?pay=cancel',
        allow_promotion_codes: 'true',
        locale: 'auto'
      });
      return json({ url: s.url });
    }

    if (action === 'activate') {
      const id = String(body.session_id || '');
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return json({ error: 'неверная ссылка' }, 400);
      const s = await stripe('GET', 'checkout/sessions/' + id);
      if (s.status !== 'complete' || !s.subscription) return json({ error: 'Оплата ещё не завершена' }, 402);
      const t = await tokenForSubscription(s.subscription);
      if (!t.token) return json({ error: 'Подписка не активна' }, 402);
      const key = await makeAccessKey(s.subscription, s.customer);
      return json({ ...t, key });
    }

    if (action === 'refresh') {
      const p = readToken(tokenFromRequest(req));
      if (!p?.sub) return json({ plan: 'free', token: null });
      return json(await tokenForSubscription(p.sub));
    }

    if (action === 'restore') {
      const rec = await lookupAccessKey(body.key);
      if (!rec) return json({ error: 'Ключ не найден. Проверьте, нет ли опечатки.' }, 404);
      const t = await tokenForSubscription(rec.sub);
      if (!t.token) return json({ error: 'Подписка по этому ключу закончилась или отменена' }, 402);
      return json({ ...t, key: String(body.key).toUpperCase() });
    }

    if (action === 'portal') {
      const p = readToken(tokenFromRequest(req));
      if (!p?.cus) return json({ error: 'Сначала войдите в подписку' }, 401);
      const s = await stripe('POST', 'billing_portal/sessions', { customer: p.cus, return_url: siteUrl(req) + '/' });
      return json({ url: s.url });
    }

    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.log('billing error:', action, e.message);
    return json({ error: 'Ошибка оплаты: ' + e.message }, 500);
  }
};

export const config = { path: '/api/billing' };
