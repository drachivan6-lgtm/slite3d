// Trace a binary mask (Uint8Array, row 0 = top of image) into simplified closed polygons.
// Returns array of {pts:[[x,y],...], area} in pixel units with y pointing UP.
// Outer boundaries have area > 0 (CCW), holes area < 0 (CW).
export function traceMask(mask, w, h, eps = 0.7) {
  const F = (i, r) => (i >= 0 && r >= 0 && i < w && r < h) ? mask[(h - 1 - r) * w + i] : 0;
  const out = new Map(); // key "x,y" -> array of [x2,y2]
  const add = (x1, y1, x2, y2) => {
    const k = x1 + ',' + y1;
    let a = out.get(k); if (!a) out.set(k, a = []);
    a.push([x2, y2]);
  };
  for (let r = 0; r < h; r++) for (let i = 0; i < w; i++) {
    if (!F(i, r)) continue;
    if (!F(i, r - 1)) add(i, r, i + 1, r);
    if (!F(i + 1, r)) add(i + 1, r, i + 1, r + 1);
    if (!F(i, r + 1)) add(i + 1, r + 1, i, r + 1);
    if (!F(i - 1, r)) add(i, r + 1, i, r);
  }
  const loops = [];
  for (const [startKey, list] of out) {
    while (list.length) {
      const [sx, sy] = startKey.split(',').map(Number);
      const pts = [[sx, sy]];
      let [cx, cy] = list.pop();
      let px = sx, py = sy;
      let guard = 0;
      while (!(cx === sx && cy === sy) && guard++ < 10_000_000) {
        pts.push([cx, cy]);
        const opts = out.get(cx + ',' + cy);
        let idx = 0;
        if (opts.length > 1) {
          // choose the right-most turn (keeps diagonal pixels apart)
          const dx = cx - px, dy = cy - py;
          let best = -9;
          opts.forEach((o, n) => {
            const ex = o[0] - cx, ey = o[1] - cy;
            const cross = dx * ey - dy * ex, dot = dx * ex + dy * ey;
            const score = cross < 0 ? 2 : (dot > 0 ? 1 : 0); // right=2, straight=1, left=0
            if (score > best) { best = score; idx = n; }
          });
        }
        const [nx, ny] = opts.splice(idx, 1)[0];
        px = cx; py = cy; cx = nx; cy = ny;
      }
      const simp = simplifyClosed(pts, eps);
      if (simp.length >= 3) {
        const a = area(simp);
        if (Math.abs(a) >= 1) loops.push({ pts: simp, area: a });
      }
    }
  }
  return loops;
}

export function area(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

function dp(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  const L = Math.hypot(bx - ax, by - ay) || 1e-9;
  let md = -1, mi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
    if (d > md) { md = d; mi = i; }
  }
  if (md <= eps) return [pts[0], pts[pts.length - 1]];
  const l = dp(pts.slice(0, mi + 1), eps), r = dp(pts.slice(mi), eps);
  return l.slice(0, -1).concat(r);
}

function simplifyClosed(pts, eps) {
  if (pts.length < 8) return pts;
  // split at the point farthest from pts[0]
  let fi = 0, fd = -1;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; fi = i; } }
  const a = dp(pts.slice(0, fi + 1), eps);
  const b = dp(pts.slice(fi).concat([pts[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}

export function pointInPoly(x, y, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Group loops into {outer, holes[]}
export function groupLoops(loops) {
  const outers = loops.filter(l => l.area > 0).map(l => ({ outer: l.pts, a: l.area, holes: [] }));
  for (const hl of loops.filter(l => l.area < 0)) {
    // test point: midpoint of first edge nudged inside the hole is unnecessary; use vertex average of a few points
    const [x, y] = hl.pts[0];
    let best = null;
    for (const o of outers) {
      if (o.a > -hl.area && pointInPoly(x + 0.01, y + 0.013, o.outer)) {
        if (!best || o.a < best.a) best = o;
      }
    }
    if (best) best.holes.push(hl.pts);
  }
  return outers;
}
