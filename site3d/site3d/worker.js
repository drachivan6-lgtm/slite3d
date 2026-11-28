// Web Worker: собирает модель из кода в отдельном потоке, чтобы страница не зависала.
import Module from 'https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/manifold.js';
import { makeApi, runCode, meshToTriangles } from './engine.js';
import { traceMask } from './contours.js';

const FONT_MAP = {
  'sans-serif': '900 {px}px Arial, Helvetica, sans-serif',
  'serif': 'bold {px}px Georgia, "Times New Roman", serif',
  'mono': 'bold {px}px "Courier New", monospace',
  'round': 'bold {px}px "Trebuchet MS", Verdana, sans-serif',
  'script': 'italic bold {px}px "Segoe Script", "Brush Script MT", cursive',
};

// Растрируем текст в OffscreenCanvas и обводим контуры -> многоугольники в мм
function textPolygons(str, size, font) {
  const res = 0.08;
  const fpx = size / res;
  const f = (FONT_MAP[font] || FONT_MAP['sans-serif']).replace('{px}', Math.round(fpx));
  const probe = new OffscreenCanvas(8, 8).getContext('2d');
  probe.font = f;
  const lines = str.split('\n');
  const widths = lines.map(l => probe.measureText(l).width);
  const lineH = fpx * 1.15;
  const W = Math.ceil(Math.max(...widths) + fpx * 0.4), H = Math.ceil(lineH * lines.length + fpx * 0.4);
  const cv = new OffscreenCanvas(Math.min(W, 6000), Math.min(H, 4000));
  const ctx = cv.getContext('2d');
  ctx.font = f; ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
  lines.forEach((l, i) => ctx.fillText(l, cv.width / 2, fpx * 0.2 + fpx * 0.85 + i * lineH));
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  const mask = new Uint8Array(cv.width * cv.height);
  for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] > 120 ? 1 : 0;
  return traceMask(mask, cv.width, cv.height, 0.7).map(l => l.pts.map(p => [p[0] * res, p[1] * res]));
}

let api = null, M = null;
const ready = (async () => {
  const wasm = await Module({ locateFile: f => 'https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/' + f });
  wasm.setup();
  M = wasm.Manifold;
  api = makeApi(wasm, { textPolygons });
  // код модели не должен ходить в сеть
  self.fetch = undefined; self.XMLHttpRequest = undefined; self.importScripts = undefined; self.WebSocket = undefined;
})();

self.onmessage = async e => {
  const { id, code } = e.data;
  try {
    await ready;
    const t0 = performance.now();
    const m = runCode(code, api, M);
    const tris = meshToTriangles(m);
    if (tris.length / 9 > 1_500_000) throw new Error('Слишком детальная модель (больше 1,5 млн треугольников)');
    self.postMessage({ id, ok: true, tris, volume: m.volume(), parts: m.decompose().length, ms: performance.now() - t0 }, [tris.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
