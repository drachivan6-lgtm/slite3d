// Netlify Function: turns a description (mode 'free') or a photo (mode 'vision') into
// JavaScript model code for the from-scratch engine. Daily limits depend on the subscription plan.
import { PLANS, planOf, getUsage, addUsage, whoOf, left, stripeReady } from '../lib/billing.mjs';
// Uses Groq (free tier) first, then OpenRouter free models as a fallback.
// Keys live in Netlify environment variables: GROQ_API_KEY, OPENROUTER_API_KEY (optional).

// ---------- Режим «С нуля»: ИИ пишет код модели ----------
const SYSTEM_FREE = `Ты опытный 3D-дизайнер и инженер 3D-печати. По описанию пользователя ты пишешь JavaScript-код,
который строит твёрдую модель для печати на FDM-принтере. Код выполняется как тело функции и ОБЯЗАН закончиться "return фигура;".
Единицы — миллиметры. Ось Z — вверх. Все примитивы по умолчанию ЦЕНТРИРОВАНЫ в (0,0,0). Итоговая модель сама ставится на стол.

ДОСТУПНЫЕ ФУНКЦИИ (только они и обычный JS: const, for, Math, массивы):
Тела: box(w,d,h) · cube(s) · roundBox(w,d,h,r) — скруглённый · plate(w,d,h,r) — пластина со скруглёнными углами в плане
 sphere(r) · ellipsoid(rx,ry,rz) · cylinder(r,h) · cone(r1,r2,h) · tube(rOut,rIn,h) · torus(R,r) · capsule(r,h)
 wedge(w,d,h) · pyramid(w,h,sides) · polygonPrism(sides,r,h) · star(n,rOut,rIn,h) · heart(size,h) · gear(teeth,r,h,holeR)
 spring(R,r,h,turns) · path([[x,y,z],...], r) — трубка через 3D-точки (ручки, усы, лапки, проволока)
 text("строка", size, h, font) — объёмный текст, font: 'sans-serif'|'serif'|'mono'|'round'|'script'; "\\n" — новая строка
Из 2D: prism([[x,y],...], h, twistDeg=0, scaleTop=1) — выдавливание контура вверх от z=0
 twist(points, h, twistDeg, scaleTop) — то же, удобно для спиральных ваз
 revolve([[r,z],...]) — профиль вращается вокруг Z (точный) · lathe([[r,z],...]) — то же, но со сглаживанием сплайном
 Точки: circlePoints(r,n) · starPoints(n,rOut,rIn) · heartPoints(size) · spline(points, steps)
Булевы: union(a,b,...) · difference(a, b, ...) · intersection(a,b) · hull(a,b,...) — выпуклая оболочка (плавные переходы)
Методы любой фигуры: .move(x,y,z) .rotate(xDeg,yDeg,zDeg) .scale(s | x,y,z) .mirror(1,0,0) — зеркало по нормали
 .plus(b) .cut(b,...) .and(b) .center() .onFloor() .size()->[x,y,z] .top()
 .ring(count, radius) — копии по кругу вокруг Z · .grid(nx,ny,dx,dy) · .copyTo([[x,y,z],...]) · .smooth(1..3) — сгладить (только для органики, мало полигонов)
Утилиты: range(n) · lerp(a,b,t) · rad(deg) · sin cos sqrt abs min max PI

ПРАВИЛА:
- Делай модель узнаваемой и ДЕТАЛЬНОЙ: составляй из многих частей (голова, уши, глаза, лапы, хвост; у предметов — ножки, ручки, фаски, отверстия).
- Части должны ПЕРЕСЕКАТЬСЯ хотя бы на 1-2 мм, иначе модель развалится на куски.
- Думай о печати: плоское основание, стенки ≥ 1.6 мм, без огромных нависаний, детали ≥ 1 мм.
- Если размер не указан — выбирай разумный реальный размер (брелок 40-50 мм, фигурка 50-80 мм, ваза 120-180 мм).
- Полые предметы (вазы, стаканы, коробки) делай через difference с дном 2-3 мм.
- Глаза/рты/узоры можно вырезать (difference) на 0.6-1 мм.
- Не используй функции, которых нет в списке. Не используй async, fetch, document, window.
- Если дан предыдущий код и просьба изменить — измени ЕГО, сохрани то, что не просили менять.
- Если дана ошибка — исправь код.

Ответ — ТОЛЬКО JSON: {"title": "короткое название по-русски", "reply": "1-2 предложения по-русски: что сделал и совет по печати", "code": "код"}

ПРИМЕР (котик-фигурка):
const body = ellipsoid(16,13,14).move(0,0,14);
const head = sphere(11).move(0,-6,32);
const ear = cone(5,0.5,9).rotate(-10,0,0);
const ears = union(ear.rotate(0,-20,0).move(-6,-5,42), ear.rotate(0,20,0).move(6,-5,42));
const paw = ellipsoid(4,6,3);
const paws = union(paw.move(-7,-12,3), paw.move(7,-12,3));
const tail = path([[0,12,6],[10,16,8],[16,10,18],[14,4,26]], 2.5);
const eyes = union(sphere(1.8).move(-4,-16,34), sphere(1.8).move(4,-16,34));
const nose = sphere(1.2).move(0,-17,31);
return union(body, head, ears, paws, tail).cut(eyes, nose).cut(box(80,80,10).move(0,0,-5));

ПРИМЕР (спиральная ваза):
const outer = twist(starPoints(9, 45, 38), 160, 90, 0.8);
const inner = twist(starPoints(9, 42.5, 35.5), 160, 90, 0.8);
const bottom = outer.and(box(200,200,2.5).move(0,0,1.25));
return outer.cut(inner).plus(bottom);`;

// ---------- Режим «фото»: ИИ с распознаванием изображений описывает предмет ----------
const VISION_PROMPT = `Ты помогаешь сделать 3D-модель для печати по фото. Опиши по-русски ГЛАВНЫЙ предмет на фото так, чтобы 3D-дизайнер смог построить его из простых форм (шары, цилиндры, конусы, бруски, торы, профили вращения).
Укажи: что это; общую форму и пропорции (примерные соотношения ширины/глубины/высоты); из каких частей состоит и где они расположены; характерные детали (глаза, ручки, узоры, отверстия, надписи); реальный примерный размер.
Фон, освещение и цвет не описывай. 4-8 предложений, без вступлений.`;

async function callGroqVision(image, prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no groq key');
  const models = [process.env.GROQ_MODEL_VISION || 'meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct'];
  let last = null;
  for (const model of models) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(8500),
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, temperature: 0.2, max_completion_tokens: 600,
          messages: [{ role: 'user', content: [
            { type: 'text', text: VISION_PROMPT + (prompt ? '\nПожелание пользователя: ' + prompt : '') },
            { type: 'image_url', image_url: { url: image } }
          ] }]
        })
      });
      if (!r.ok) { last = new Error('vision ' + model + ' ' + r.status); continue; }
      const j = await r.json();
      const text = String(j.choices?.[0]?.message?.content || '').trim();
      if (text) return text;
      last = new Error('vision empty');
    } catch (e) { last = e; }
  }
  throw last;
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json' }
});

function parseJSON(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch {}
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

async function callGroq(messages, free, fast) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no groq key');
  // Netlify ограничивает функцию ~10 секундами, поэтому: большая модель с таймаутом,
  // а при повторе (fast) — быстрая модель.
  const models = free
    ? (fast ? ['openai/gpt-oss-20b'] : [process.env.GROQ_MODEL_FREE || 'openai/gpt-oss-120b'])
    : [process.env.GROQ_MODEL || 'openai/gpt-oss-20b'];
  let last = null;
  for (const model of models) {
    const body = {
      model, messages,
      temperature: free ? 0.5 : 0.3,
      max_completion_tokens: free ? 3500 : 1200,
      response_format: { type: 'json_object' }
    };
    if (model.startsWith('openai/')) body.reasoning_effort = 'low';
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(free ? 8800 : 8000),
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) { last = new Error('groq ' + model + ' ' + r.status); continue; }
    const j = await r.json();
    const out = parseJSON(j.choices?.[0]?.message?.content);
    if (out) return out;
    last = new Error('groq bad json');
  }
  throw last;
}

async function callOpenRouter(messages) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('no openrouter key');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL || 'openrouter/free',
      messages,
      temperature: 0.4
    })
  });
  if (!r.ok) throw new Error('openrouter ' + r.status);
  const j = await r.json();
  return parseJSON(j.choices?.[0]?.message?.content);
}

const LIMIT_MSG = {
  models: 'На сегодня бесплатные новые модели закончились',
  edits: 'На сегодня изменения моделей закончились',
  fixes: 'Слишком много попыток за сегодня',
};

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body = {};
  try { body = await req.json(); } catch {}
  const prompt = String(body.prompt || '').trim().slice(0, 1500);

  // --- тариф и лимиты ---
  // пока оплата не подключена — лимитов нет (всем как «Про»)
  const enforce = stripeReady();
  const { plan, sub } = enforce ? planOf(req) : { plan: 'pro', sub: null };
  const P = PLANS[plan];
  const who = whoOf(req, context, sub);
  const usage = await getUsage(who);

  if (body.mode === 'vision') {
    if (!P.photo) return json({ error: '3D по фото доступно в тарифе «Про»', limit: true, need: 'pro', ...left(plan, usage) }, 402);
    if ((usage.models || 0) >= P.models) return json({ error: LIMIT_MSG.models, limit: true, need: 'pro', ...left(plan, usage) }, 402);
    const image = String(body.image || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 3_000_000) return json({ error: 'нужна картинка до 2 МБ' }, 400);
    try { return json({ description: await callGroqVision(image, prompt.slice(0, 300)) }); }
    catch (e) { console.log('vision failed:', e.message); return json({ error: 'ИИ не смог разобрать фото, попробуйте ещё раз' }, 503); }
  }
  if (body.mode !== 'free') return json({ error: 'неизвестный режим' }, 400);
  if (!prompt && !body.error) return json({ error: 'пустой запрос' }, 400);

  // что считаем: новая модель, изменение или исправление ошибки
  const kind = body.error ? 'fixes' : (body.code ? 'edits' : 'models');
  const limitOf = k => k === 'fixes' ? (P.models + P.edits) * 2 : P[k];
  if ((usage[kind] || 0) >= limitOf(kind)) {
    return json({ error: LIMIT_MSG[kind], limit: true, need: plan === 'free' ? 'basic' : 'pro', ...left(plan, usage) }, 402);
  }

  const prev = String(body.code || '').slice(0, 12000);
  const err = String(body.error || '').slice(0, 600);
  let user = '';
  if (prev) user += 'ПРЕДЫДУЩИЙ КОД:\n' + prev + '\n\n';
  if (err) user += 'ОШИБКА ПРИ СБОРКЕ: ' + err + '\nИсправь код.\n\n';
  user += prev ? 'ЗАДАЧА (изменить модель): ' + (prompt || 'исправь ошибку') : 'ЗАДАЧА: ' + prompt;
  const messages = [{ role: 'system', content: SYSTEM_FREE }, { role: 'user', content: user }];

  const errors = [];
  for (const fn of [callGroq, callOpenRouter]) {
    try {
      if (fn === callOpenRouter && !body.fast) continue; // OpenRouter медленный — только при повторе
      const out = await fn(messages, true, !!body.fast);
      if (out && typeof out === 'object' && typeof out.code === 'string' && out.code.includes('return')) {
        await addUsage(who, kind);
        usage[kind] = (usage[kind] || 0) + 1;
        return json({ ...out, usage: left(plan, usage) });
      }
      errors.push(fn.name + ': no code');
    } catch (e) { errors.push(e.message); }
  }
  console.log('AI failed:', errors.join('; '));
  return json({ error: 'ИИ занят, попробуйте через минуту' }, 503);
};

export const config = { path: '/api/ai' };
