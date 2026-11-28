// Mesh engine: heightmaps -> triangle soup (Float32Array of xyz, 9 floats per triangle)

// Column mesher: each cell has a height (mm), 0 = empty. Builds a closed solid.
export function columnsMesh(heights, w, h, res) {
  const out = [];
  const H = (i, j) => (i < 0 || j < 0 || i >= w || j >= h) ? 0 : heights[j * w + i];
  const quad = (a, b, c, d) => { out.push(...a, ...b, ...c, ...a, ...c, ...d); };
  for (let j = 0; j < h; j++) {
    const y0 = (h - 1 - j) * res, y1 = y0 + res;
    // greedy runs for top & bottom faces
    let i = 0;
    while (i < w) {
      const z = H(i, j);
      if (z <= 0) { i++; continue; }
      let k = i + 1;
      while (k < w && H(k, j) === z) k++;
      const x0 = i * res, x1 = k * res;
      quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
      quad([x0, y1, 0], [x1, y1, 0], [x1, y0, 0], [x0, y0, 0]);
      i = k;
    }
    // walls
    for (let i2 = 0; i2 < w; i2++) {
      const z = H(i2, j);
      if (z <= 0) continue;
      const x0 = i2 * res, x1 = x0 + res;
      let n = H(i2 - 1, j);
      if (n < z) quad([x0, y1, n], [x0, y0, n], [x0, y0, z], [x0, y1, z]);
      n = H(i2 + 1, j);
      if (n < z) quad([x1, y0, n], [x1, y1, n], [x1, y1, z], [x1, y0, z]);
      n = H(i2, j + 1); // row below in image = lower y
      if (n < z) quad([x0, y0, n], [x1, y0, n], [x1, y0, z], [x0, y0, z]);
      n = H(i2, j - 1);
      if (n < z) quad([x1, y1, n], [x0, y1, n], [x0, y1, z], [x1, y1, z]);
    }
  }
  return new Float32Array(out);
}

// Smooth surface mesher for lithophanes: vertex grid (nx x ny) of heights > 0.
export function surfaceMesh(hv, nx, ny, res) {
  const out = [];
  const P = (i, j) => [i * res, (ny - 1 - j) * res, hv[j * nx + i]];
  const B = (i, j) => [i * res, (ny - 1 - j) * res, 0];
  const tri = (a, b, c) => out.push(...a, ...b, ...c);
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = P(i, j + 1), b = P(i + 1, j + 1), c = P(i + 1, j), d = P(i, j);
    tri(a, b, c); tri(a, c, d);
  }
  const W = (nx - 1) * res, Hh = (ny - 1) * res;
  // back as triangle fan per border vertex -> watertight with walls
  const center = [W / 2, Hh / 2, 0];
  const border = [];
  for (let i = 0; i < nx; i++) border.push([i, ny - 1]);
  for (let j = ny - 2; j >= 0; j--) border.push([nx - 1, j]);
  for (let i = nx - 2; i >= 0; i--) border.push([i, 0]);
  for (let j = 1; j < ny - 1; j++) border.push([0, j]);
  for (let k = 0; k < border.length; k++) {
    const p = B(...border[k]), q = B(...border[(k + 1) % border.length]);
    tri(center, q, p);
  }
  // side walls
  for (let k = 0; k < border.length; k++) {
    const [i0, j0] = border[k], [i1, j1] = border[(k + 1) % border.length];
    const a = B(i0, j0), b = B(i1, j1), c = P(i1, j1), d = P(i0, j0);
    tri(a, b, c); tri(a, c, d);
  }
  return new Float32Array(out);
}

export function stlBinary(tris) {
  const n = tris.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const hdr = 'site3d STL';
  for (let i = 0; i < hdr.length; i++) dv.setUint8(i, hdr.charCodeAt(i));
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const p = tris.subarray(t * 9, t * 9 + 9);
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2];
    const vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    o += 12;
    for (let k = 0; k < 9; k++) { dv.setFloat32(o, p[k], true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}
