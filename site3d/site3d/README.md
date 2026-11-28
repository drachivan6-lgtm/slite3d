# 3D-Мастерская

Сайт: текст → 3D, фото → силуэт, фото → литофания. Скачивание STL прямо в браузере.
ИИ-помощник работает через Netlify-функцию `netlify/functions/ai.mjs` (Groq, запасной вариант OpenRouter).

## Файлы
- `index.html`: страница сайта
- `contours.js`, `mesh.js`: построение 3D-моделей
- `netlify/functions/ai.mjs`: ИИ-помощник (ключи хранятся в настройках Netlify)
- `netlify.toml`: настройки Netlify

## Переменные окружения в Netlify
- `GROQ_API_KEY`: ключ с console.groq.com (обязательно для ИИ)
- `OPENROUTER_API_KEY`: ключ с openrouter.ai (необязательно, запасной)
