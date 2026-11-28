// Netlify Function: turns a user's description into text-model settings.
// Uses Groq (free tier) first, then OpenRouter free models as a fallback.
// Keys live in Netlify environment variables: GROQ_API_KEY, OPENROUTER_API_KEY (optional).

const SYSTEM = `Ты помощник сайта, который делает 3D-модели текста для 3D-печати (брелоки, таблички, надписи).
По описанию пользователя верни ТОЛЬКО JSON-объект без пояснений с полями:
{"text": string (сама надпись, до 40 символов),
 "font": одно из ["Russo One","Rubik Mono One","Comfortaa","Lobster","Caveat","Arial Black","Impact","Georgia"],
 "size": число 6-60 (размер шрифта в мм; для брелока обычно 10-16),
 "height": число 0.6-10 (высота букв в мм, обычно 1.5-3),
 "base": true/false (подложка под текстом; для брелоков и табличек true),
 "baseHeight": число 0.6-5 (толщина подложки, обычно 1.6-2.4),
 "padding": число 1-10 (отступ подложки, обычно 2-4),
 "loop": true/false (петелька для брелока/подвески),
 "reply": короткий дружелюбный ответ по-русски, 1 предложение}
Если пользователь просит размер всей модели (например "5 см"), подбери size так, чтобы ширина надписи была примерно такой (ширина ≈ size × 0.6 × число букв).
Красивые/рукописные шрифты: Lobster, Caveat. Строгие: Russo One, Arial Black. Округлые: Comfortaa.`;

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

async function callGroq(prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no groq key');
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
      temperature: 0.3,
      max_completion_tokens: 1200,
      reasoning_effort: 'low',
      response_format: { type: 'json_object' }
    })
  });
  if (!r.ok) throw new Error('groq ' + r.status);
  const j = await r.json();
  return parseJSON(j.choices?.[0]?.message?.content);
}

async function callOpenRouter(prompt) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('no openrouter key');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL || 'openrouter/free',
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
      temperature: 0.3
    })
  });
  if (!r.ok) throw new Error('openrouter ' + r.status);
  const j = await r.json();
  return parseJSON(j.choices?.[0]?.message?.content);
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let prompt = '';
  try { prompt = String((await req.json()).prompt || '').trim().slice(0, 300); } catch {}
  if (!prompt) return json({ error: 'пустой запрос' }, 400);
  const errors = [];
  for (const fn of [callGroq, callOpenRouter]) {
    try {
      const params = await fn(prompt);
      if (params && typeof params === 'object') return json({ params });
      errors.push(fn.name + ': bad json');
    } catch (e) { errors.push(e.message); }
  }
  console.log('AI failed:', errors.join('; '));
  return json({ error: 'ИИ занят, попробуйте через минуту' }, 503);
};

export const config = { path: '/api/ai' };
