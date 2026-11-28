// Модельный движок «С нуля»: простой OpenSCAD-подобный API поверх manifold-3d.
// Используется в worker.js (браузер) и в тестах (node).
// Все фигуры по умолчанию центрированы в начале координат; размеры в мм.

export function makeApi(wasm, opts = {}) {
  const { Manifold, CrossSection } = wasm;
  wasm.setMinCircularAngle(6);
  wasm.setMinCircularEdgeLength(0.4);

  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const pos = (v, d) => Math.max(0.01, Math.abs(num(v, d)));
  const flat = a => a.flat(Infinity).filter(Boolean);
  const v3 = (x, y, z) => Array.isArray(x) ? [num(x[0], 0), num(x[1], 0), num(x[2], 0)] : [num(x, 0), num(y, 0), num(z, 0)];
  const segs = r => Math.max(12, Math.min(128, Math.round(r * 6)));

  // --- удобные методы на всех фигурах ---
  const P = Object.getPrototypeOf(Manifold.cube([1, 1, 1]));
  const patched = P.__site3d; P.__site3d = true;
  if (!patched) { P._oT = P.translate; P._oR = P.rotate; P._oS = P.scale; P._oM = P.mirror; }
  const origTranslate = P._oT, origRotate = P._oR, origScale = P._oS, origMirror = P._oM;
  P.move = function (x, y, z) { return origTranslate.call(this, v3(x, y, z)); };
  P.translate = P.move;
  P.rotate = function (x, y, z) { return origRotate.call(this, v3(x, y, z)); };
  P.turn = P.rotate;
  P.scale = function (x, y, z) {
    if (typeof x === 'number' && y === undefined) return origScale.call(this, x);
    const s = Array.isArray(x) ? x : [x, num(y, 1), num(z, 1)];
    return origScale.call(this, [num(s[0], 1), num(s[1], 1), num(s[2], 1)]);
  };
  P.mirror = function (x, y, z) { return origMirror.call(this, v3(x, y, z)); };
  P.cut = function (...o) { const s = flat(o); return s.length ? this.subtract(Manifold.union(s)) : this; };
  P.minus = P.cut;
  P.plus = function (...o) { return Manifold.union([this, ...flat(o)]); };
  P.and = function (...o) { let r = this; for (const s of flat(o)) r = r.intersect(s); return r; };
  P.size = function () { const b = this.boundingBox(); return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]; };
  P.onFloor = function () { const b = this.boundingBox(); return this.move(0, 0, -b.min[2]); };
  P.center = function () { const b = this.boundingBox(); return this.move(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -(b.min[2] + b.max[2]) / 2); };
  P.top = function () { return this.boundingBox().max[2]; };
  P.smooth = function (n = 2) { return this.smoothOut(60, 0.5).refine(Math.max(1, Math.min(4, n | 0))); };
  P.copyTo = function (points) { return Manifold.union(points.map(p => this.move(p))); };
  P.ring = function (count, radius = 0) {
    const n = Math.max(1, count | 0), parts = [];
    for (let i = 0; i < n; i++) parts.push(this.move(radius, 0, 0).rotate(0, 0, 360 * i / n));
    return Manifold.union(parts);
  };
  P.grid = function (nx, ny, dx, dy = dx) {
    const parts = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) parts.push(this.move((i - (nx - 1) / 2) * dx, (j - (ny - 1) / 2) * dy, 0));
    return Manifold.union(parts);
  };

  // --- 2D профили ---
  const shape2 = pts => CrossSection.ofPolygons([pts.map(p => [num(p[0], 0), num(p[1], 0)])], 'Positive');
  const fixWinding = pts => {
    let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a < 0 ? pts.slice().reverse() : pts;
  };

  // --- примитивы ---
  const api = {
    box(w = 10, d = w, h = w) { return Manifold.cube([pos(w), pos(d), pos(h)], true); },
    cube(s = 10) { return api.box(s, s, s); },
    roundBox(w = 20, d = w, h = 10, r = 2) {
      w = pos(w); d = pos(d); h = pos(h); r = Math.min(pos(r), w / 2 - 0.01, d / 2 - 0.01, h / 2 - 0.01);
      if (r <= 0.05) return api.box(w, d, h);
      const s = api.sphere(r);
      const pts = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) pts.push(s.move(x * (w / 2 - r), y * (d / 2 - r), z * (h / 2 - r)));
      return Manifold.hull(pts);
    },
    plate(w = 40, d = 20, h = 3, r = 3) {
      w = pos(w); d = pos(d); r = Math.min(pos(r), w / 2 - 0.01, d / 2 - 0.01);
      const sq = CrossSection.square([w - 2 * r, d - 2 * r], true).offset(r, 'Round', 2, segs(r));
      return sq.extrude(pos(h)).move(0, 0, -pos(h) / 2);
    },
    sphere(r = 5) { r = pos(r); return Manifold.sphere(r, segs(r)); },
    ball(r) { return api.sphere(r); },
    ellipsoid(rx = 10, ry = rx, rz = rx) { return Manifold.sphere(1, 48).scale([pos(rx), pos(ry), pos(rz)]); },
    cylinder(r = 5, h = 10) { r = pos(r); return Manifold.cylinder(pos(h), r, r, segs(r), true); },
    cone(r1 = 5, r2 = 0, h = 10) { r1 = pos(r1); return Manifold.cylinder(pos(h), r1, Math.max(0, num(r2, 0)), segs(Math.max(r1, r2)), true); },
    tube(rOut = 10, rIn = 8, h = 10) {
      rOut = pos(rOut); rIn = Math.min(pos(rIn), rOut - 0.2);
      return api.cylinder(rOut, h).subtract(api.cylinder(rIn, pos(h) + 2));
    },
    torus(R = 10, r = 2) {
      R = pos(R); r = Math.min(pos(r), R - 0.01);
      return CrossSection.circle(r, segs(r)).translate([R, 0]).revolve(segs(R) * 2);
    },
    capsule(r = 3, h = 20) {
      r = pos(r); h = Math.max(pos(h), 2 * r + 0.01);
      const s = api.sphere(r); return Manifold.hull([s.move(0, 0, h / 2 - r), s.move(0, 0, -(h / 2 - r))]);
    },
    wedge(w = 10, d = 10, h = 10) {
      return api.prism([[0, 0], [pos(d), 0], [0, pos(h)]], pos(w)).rotate(90, 0, 90).center();
    },
    pyramid(w = 10, h = 10, sides = 4) {
      w = pos(w); return Manifold.cylinder(pos(h), w / Math.SQRT2, 0, Math.max(3, sides | 0), true).rotate(0, 0, 45);
    },
    polygonPrism(sides = 6, r = 10, h = 5) { return Manifold.cylinder(pos(h), pos(r), pos(r), Math.max(3, sides | 0), true); },
    // выдавить многоугольник по точкам [[x,y],...] на высоту h (снизу z=0)
    prism(points, h = 5, twist = 0, scaleTop = 1) {
      const st = Array.isArray(scaleTop) ? [num(scaleTop[0], 1), num(scaleTop[1], 1)] : [num(scaleTop, 1), num(scaleTop, 1)];
      return shape2(fixWinding(points)).extrude(pos(h), twist ? 32 : 0, num(twist, 0), st);
    },
    // профиль [[радиус, высота], ...] вращается вокруг оси Z (вазы, чашки, бутылки)
    revolve(profile, degrees = 360) {
      const pts = fixWinding(profile.map(p => [Math.max(0, num(p[0], 0)), num(p[1], 0)]));
      return shape2(pts).revolve(96, num(degrees, 360));
    },
    // плавный профиль: точки соединяются сплайном
    lathe(profile, degrees = 360) { return api.revolve(api.spline(profile, 12), degrees); },
    spline(points, steps = 10) {
      const p = points.map(q => [num(q[0], 0), num(q[1], 0)]), out = [];
      if (p.length < 3) return p;
      for (let i = 0; i < p.length - 1; i++) {
        const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)];
        for (let s = 0; s < steps; s++) {
          const t = s / steps, t2 = t * t, t3 = t2 * t;
          out.push([0, 1].map(k => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
        }
      }
      out.push(p[p.length - 1]);
      return out;
    },
    // выдавленная фигура с вращением/сужением — для спиральных ваз, витых колонн
    twist(points, h = 50, twistDeg = 90, scaleTop = 1) { return api.prism(points, h, twistDeg, scaleTop); },
    circlePoints(r = 10, n = 64) { const out = []; for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; out.push([r * Math.cos(a), r * Math.sin(a)]); } return out; },
    starPoints(n = 5, rOut = 20, rIn = 9) { const out = []; for (let i = 0; i < 2 * n; i++) { const a = Math.PI * i / n + Math.PI / 2, r = i % 2 ? rIn : rOut; out.push([r * Math.cos(a), r * Math.sin(a)]); } return out; },
    heartPoints(s = 20, n = 80) { const out = []; for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; out.push([s / 16 * 16 * Math.pow(Math.sin(t), 3), s / 16 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]); } return out; },
    star(n = 5, rOut = 20, rIn = 9, h = 4) { return api.prism(api.starPoints(n, rOut, rIn), h).move(0, 0, -pos(h) / 2); },
    heart(s = 20, h = 4) { return api.prism(api.heartPoints(s), h).center(); },
    gear(teeth = 20, r = 20, h = 6, hole = 3) {
      teeth = Math.max(6, teeth | 0); r = pos(r);
      const m = 2 * r / teeth, ro = r + m, rr = r - 1.25 * m, pts = [];
      for (let i = 0; i < teeth; i++) {
        const a = 2 * Math.PI * i / teeth, da = 2 * Math.PI / teeth;
        for (const [f, rad] of [[0, rr], [0.18, rr], [0.32, ro], [0.5, ro], [0.64, rr], [0.82, rr]]) pts.push([rad * Math.cos(a + f * da), rad * Math.sin(a + f * da)]);
      }
      let g = api.prism(pts, h).move(0, 0, -pos(h) / 2);
      if (hole > 0) g = g.subtract(api.cylinder(hole, pos(h) + 2));
      return g;
    },
    // трубка вдоль набора 3D точек (ручки, проволочные фигуры, буквы-трубки)
    path(points, r = 1.5) {
      const s = api.sphere(r), parts = [];
      for (let i = 0; i < points.length - 1; i++) parts.push(Manifold.hull([s.move(points[i]), s.move(points[i + 1])]));
      return parts.length ? Manifold.union(parts) : s.move(points[0] || [0, 0, 0]);
    },
    // пружина / спираль
    spring(R = 10, r = 1.2, h = 30, turns = 5) {
      const pts = [], n = Math.max(12, Math.round(turns * 24));
      for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * 2 * Math.PI; pts.push([R * Math.cos(a), R * Math.sin(a), t * h - h / 2]); }
      return api.path(pts, r);
    },
    union(...s) { s = flat(s); return s.length ? Manifold.union(s) : api.box(0.01); },
    difference(a, ...b) { return a.cut(...b); },
    intersection(a, ...b) { return a.and(...b); },
    hull(...s) { return Manifold.hull(flat(s)); },
    text(str = 'Текст', size = 10, h = 2, font = 'sans-serif') {
      if (!opts.textPolygons) throw new Error('text() недоступен');
      const polys = opts.textPolygons(String(str), pos(size), String(font));
      if (!polys.length) return api.box(0.01);
      return CrossSection.ofPolygons(polys, 'Positive').extrude(pos(h)).center().move(0, 0, 0);
    },
    // Частые мелочи для печати
    hole(r = 2, h = 100) { return api.cylinder(r, h); },
    keyring(rOut = 5, rIn = 2.5, h = 3) { return api.tube(rOut, rIn, h); },
    lerp(a, b, t) { return a + (b - a) * t; },
    range(n) { return Array.from({ length: Math.max(0, n | 0) }, (_, i) => i); },
    PI: Math.PI, sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, pow: Math.pow, round: Math.round, floor: Math.floor, ceil: Math.ceil, atan2: Math.atan2,
    rad: d => d * Math.PI / 180,
  };
  return api;
}

// Выполнить код пользователя/ИИ и вернуть итоговую фигуру
export function runCode(code, api, Manifold) {
  const names = Object.keys(api);
  // eslint-disable-next-line no-new-func
  const fn = new Function(...names, '"use strict";\n' + code);
  let res = fn(...names.map(n => api[n]));
  if (Array.isArray(res)) res = api.union(res);
  if (!res || typeof res.getMesh !== 'function') throw new Error('Код должен вернуть фигуру через return');
  if (res.isEmpty()) throw new Error('Получилась пустая фигура — проверьте вычитания и размеры');
  return res.onFloor();
}

export function meshToTriangles(m) {
  const mesh = m.getMesh();
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) {
    const v = tv[i] * np;
    out[i * 3] = vp[v]; out[i * 3 + 1] = vp[v + 1]; out[i * 3 + 2] = vp[v + 2];
  }
  return out;
}
