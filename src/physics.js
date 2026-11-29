'use strict';
/* ================= 物理核心 / Physics core =================
   坐标: 机体系 x 向前(机头), y 向上, z 向右; 世界系 x 前, y 上, z 右 (与 three.js 一致)
   折纸平面坐标(mm): 半张纸, x 沿中线(机头 +x), y ≥ 0 为离中线的距离 */
const RHO = 1.204, NU = 1.516e-5, GRAV = 9.81, D2R = Math.PI / 180;
const SHEETS = {
  A4:  { L: 297,   W: 210,   label: 'A4 竖向' },
  A4L: { L: 210,   W: 297,   label: 'A4 横向' },
  LTR: { L: 279.4, W: 215.9, label: 'Letter 竖向' },
  SQ:  { L: 210,   W: 210,   label: '正方形 210' }
};
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------- 2D 折叠 ---------- */
function polyArea(p) { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[i], r = p[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; } return a / 2; }
function clipPoly(poly, a, n, s) { // 保留 s*((p-a)·n) >= 0 的部分
  const out = [], m = poly.length;
  for (let i = 0; i < m; i++) {
    const P = poly[i], Q = poly[(i + 1) % m];
    const dp = s * ((P[0] - a[0]) * n[0] + (P[1] - a[1]) * n[1]);
    const dq = s * ((Q[0] - a[0]) * n[0] + (Q[1] - a[1]) * n[1]);
    if (dp >= 0) out.push(P);
    if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
function lineNormal(a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return [-dy / L, dx / L]; }
function sideOf(a, b, p) { const n = lineNormal(a, b); return ((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]) >= 0 ? 1 : -1; }
function reflectPt(p, a, n) { const d = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]; return [p[0] - 2 * d * n[0], p[1] - 2 * d * n[1]]; }
const okPoly = p => p.length >= 3 && Math.abs(polyArea(p)) > 0.02;

function initialFacets(sheet) { const s = SHEETS[sheet] || SHEETS.A4, hx = s.L / 2, w = s.W / 2; return [{ pts: [[-hx, 0], [hx, 0], [hx, w], [-hx, w]], layer: 0 }]; }

function applyFold(facets, st) {
  const L = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]);
  if (L < 0.5) return facets;
  const n = lineNormal(st.a, st.b), s = st.side;
  const keep = [], move = [];
  for (const f of facets) {
    const k = clipPoly(f.pts, st.a, n, -s), m = clipPoly(f.pts, st.a, n, s);
    if (okPoly(k)) keep.push({ pts: k, layer: f.layer });
    if (okPoly(m)) move.push({ pts: m, layer: f.layer });
  }
  if (!move.length || !keep.length) return facets;
  let top = -1e9, bot = 1e9, mt = -1e9, mb = 1e9;
  for (const f of facets) { top = Math.max(top, f.layer); bot = Math.min(bot, f.layer); }
  for (const f of move) { mt = Math.max(mt, f.layer); mb = Math.min(mb, f.layer); }
  const out = keep;
  for (const f of move) {
    const pts = f.pts.map(p => reflectPt(p, st.a, n)).reverse();
    const layer = st.mode === 'mountain' ? bot - 1 - (f.layer - mb) : top + 1 + (mt - f.layer);
    // 对称折叠: 越过中线的部分等价于另一半镜像过来的纸
    const pos = clipPoly(pts, [0, 0], [0, 1], 1), neg = clipPoly(pts, [0, 0], [0, 1], -1);
    if (okPoly(pos)) out.push({ pts: pos, layer });
    if (okPoly(neg)) out.push({ pts: neg.map(p => [p[0], -p[1]]).reverse(), layer });
  }
  return out;
}
function foldAll(design, upto) {
  let f = initialFacets(design.sheet);
  const n = upto == null ? design.steps.length : upto;
  for (let i = 0; i < n; i++) f = applyFold(f, design.steps[i]);
  return f;
}
function inConvex(pts, x, y) {
  let sgn = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(c) < 1e-9) continue;
    const s = c > 0 ? 1 : -1;
    if (sgn === 0) sgn = s; else if (s !== sgn) return false;
  }
  return true;
}

/* ---------- 3D 向量工具 ---------- */
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sc: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  sub3: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  lin: (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb]
};
function qmul(a, b) {
  return [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
          a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
          a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
          a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
}
function qaxis(ax, ang) { const s = Math.sin(ang / 2); return [Math.cos(ang / 2), ax[0] * s, ax[1] * s, ax[2] * s]; }
function qrot(q, v) { // 机体 -> 世界
  const w = q[0], x = q[1], y = q[2], z = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
function qrotInv(q, v) { return qrot([q[0], -q[1], -q[2], -q[3]], v); }

function invert6(M) {
  const n = 6, A = M.map((r, i) => r.concat([0, 0, 0, 0, 0, 0].map((_, j) => i === j ? 1 : 0)));
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c]; for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c]; if (f) for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map(r => r.slice(n));
}

/* ---------- 由折纸几何生成刚体 + 气动面元模型 ---------- */
const kpOf = AR => 2 * Math.PI * AR / (2 + Math.sqrt(AR * AR + 4));           // Helmbold 低展弦比升力线斜率
const stallOf = AR => clamp(12 + 18 * Math.exp(-(AR - 0.5) / 1.5), 10, 32) * D2R; // 低展弦比平板失速推迟
const thinAirfoilF = xi => { xi = clamp(xi, 0, 1); return Math.sqrt(xi * (1 - xi)) + Math.asin(Math.sqrt(xi)); };


/* ---------- 涡格法 (VLM): 由真实平面形状求附着流升力分布与升力线斜率 ---------- */
function segV(P, A, B, out) { // 单位环量直线涡段在 P 点的诱导速度 (Biot–Savart)
  const r1x = P[0] - A[0], r1y = P[1] - A[1], r1z = P[2] - A[2], r2x = P[0] - B[0], r2y = P[1] - B[1], r2z = P[2] - B[2];
  const cx = r1y * r2z - r1z * r2y, cy = r1z * r2x - r1x * r2z, cz = r1x * r2y - r1y * r2x, c2 = cx * cx + cy * cy + cz * cz;
  const l1 = Math.hypot(r1x, r1y, r1z), l2 = Math.hypot(r2x, r2y, r2z);
  if (c2 < 1e-14 || l1 < 1e-9 || l2 < 1e-9) return;
  const r0x = B[0] - A[0], r0y = B[1] - A[1], r0z = B[2] - A[2];
  const k = (r0x * (r1x / l1 - r2x / l2) + r0y * (r1y / l1 - r2y / l2) + r0z * (r1z / l1 - r2z / l2)) / (4 * Math.PI * c2);
  out[0] += k * cx; out[1] += k * cy; out[2] += k * cz;
}
function solveDense(A, b, n) {
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (p !== c) { for (let j = 0; j < n; j++) { const t = A[c * n + j]; A[c * n + j] = A[p * n + j]; A[p * n + j] = t; } const t = b[c]; b[c] = b[p]; b[p] = t; }
    const d = A[c * n + c] || 1e-12;
    for (let r = c + 1; r < n; r++) { const f = A[r * n + c] / d; if (!f) continue; for (let j = c; j < n; j++) A[r * n + j] -= f * A[c * n + j]; b[r] -= f * b[c]; }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let j = r + 1; j < n; j++) s -= A[r * n + j] * x[j]; x[r] = s / (A[r * n + r] || 1e-12); }
  return x;
}
// strips: [{z0,z1,xle,xte}] (m), 两侧都给出; 返回每个面元的载荷密度比与 CLα
function vlm(strips, Nc, hg) {
  const pan = [];
  for (let j = 0; j < strips.length; j++) {
    const s = strips[j], c = s.xle - s.xte, dx = c / Nc;
    for (let k = 0; k < Nc; k++) { const x0 = s.xle - k * dx; pan.push({ j, k, xb: x0 - 0.25 * dx, xc: x0 - 0.75 * dx, z0: s.z0, z1: s.z1, zc: 0.5 * (s.z0 + s.z1), area: dx * (s.z1 - s.z0) }); }
  }
  const n = pan.length; if (!n) return null;
  let span = 0; for (const s of strips) span = Math.max(span, Math.abs(s.z0), Math.abs(s.z1));
  const far = -50 * Math.max(span, 0.3);
  const A = new Float64Array(n * n), rhs = new Float64Array(n), v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const P = [pan[i].xc, 0, pan[i].zc];
    for (let m = 0; m < n; m++) {
      const q = pan[m]; v[0] = v[1] = v[2] = 0;
      segV(P, [far, 0, q.z0], [q.xb, 0, q.z0], v); segV(P, [q.xb, 0, q.z0], [q.xb, 0, q.z1], v); segV(P, [q.xb, 0, q.z1], [far, 0, q.z1], v);
      if (hg) { const yi = -2 * hg; segV(P, [far, yi, q.z1], [q.xb, yi, q.z1], v); segV(P, [q.xb, yi, q.z1], [q.xb, yi, q.z0], v); segV(P, [q.xb, yi, q.z0], [far, yi, q.z0], v); } // 地面镜像涡
      A[i * n + m] = v[1];
    }
    rhs[i] = -1; // 单位迎角 * 单位速度时的来流法向分量
  }
  const G = solveDense(A, rhs, n);
  let Ltot = 0, Stot = 0;
  for (let i = 0; i < n; i++) { pan[i].L = G[i] * (pan[i].z1 - pan[i].z0); Ltot += pan[i].L; Stot += pan[i].area; }
  if (Ltot < 0) { for (const p of pan) p.L = -p.L; Ltot = -Ltot; }
  const mean = Ltot / Stot;
  for (const p of pan) p.dens = p.area > 0 ? (p.L / p.area) / mean : 1;
  return { pan, CLa: 2 * Ltot / Stot, Nc }; // L' = ρVΓΔz, q=½ρV² → CLα = 2ΣΓΔz / S
}

function buildModel(design, quality) {
  const q = quality || { g: 5, B: 3 };
  const g = q.g, sh = SHEETS[design.sheet] || SHEETS.A4;
  const S0 = design.shape;
  const facets = foldAll(design);
  let xmin = 1e9, xmax = -1e9, ymax = 0;
  for (const f of facets) for (const p of f.pts) { if (p[0] < xmin) xmin = p[0]; if (p[0] > xmax) xmax = p[0]; if (p[1] > ymax) ymax = p[1]; }
  const S = Object.assign({}, S0);
  S.hF = clamp(S.hF, 1, Math.max(1, ymax - 8)); S.hR = clamp(S.hR, 1, Math.max(1, ymax - 8));
  const A = [xmax, S.hF], Bp = [xmin, S.hR];
  let u = [Bp[0] - A[0], Bp[1] - A[1]]; { const l = Math.hypot(u[0], u[1]); u = [u[0] / l, u[1] / l]; }
  let nF = [u[1], -u[0]]; if (nF[1] < 0) nF = [-nF[0], -nF[1]];
  const dOf = (x, y) => (x - A[0]) * nF[0] + (y - A[1]) * nF[1];
  const sOf = (x, y) => (x - A[0]) * u[0] + (y - A[1]) * u[1];
  let dMax = 0; for (const f of facets) for (const p of f.pts) dMax = Math.max(dMax, dOf(p[0], p[1]));
  const hasWL = S.wlW >= 3 && dMax - S.wlW > 8, dW = hasWL ? dMax - S.wlW : 1e9;
  const hasEl = S.eH >= 2, xh = xmin + S.eH;
  const region = (x, y) => { const d = dOf(x, y); if (d <= 0) return 0; if (d > dW) return 2; if (hasEl && x < xh) return 3; return 1; };

  function frame(sg, elevDeg) {
    const sp = S.spread * D2R, cs = Math.cos(sp), ss = Math.sin(sp);
    const fus = (x, y) => [x, y * cs, y * ss];
    const A3 = fus(A[0], A[1]), u3 = [u[0], u[1] * cs, u[1] * ss], Fp = [nF[0], nF[1] * cs, nF[1] * ss], Nf = [0, -ss, cs];
    const sd = Math.sin(S.dih * D2R), R = Math.hypot(Fp[1], Nf[1]), del = Math.atan2(Nf[1], Fp[1]), ac = Math.acos(clamp(sd / R, -1, 1));
    let W = null;
    for (const ph of [del + ac, del - ac]) { const c = v3.lin(Fp, Math.cos(ph), Nf, Math.sin(ph)); if (!W || c[2] > W[2]) W = c; }
    let Nw = v3.norm(v3.cross(u3, W)); if (Nw[1] < 0) Nw = v3.sc(Nw, -1);
    const wing = (x, y) => { const s = sOf(x, y), d = dOf(x, y); return [A3[0] + s * u3[0] + d * W[0], A3[1] + s * u3[1] + d * W[1], A3[2] + s * u3[2] + d * W[2]]; };
    const wa = S.wlA * D2R, Wl = v3.lin(W, Math.cos(wa), Nw, Math.sin(wa)), Nwl = v3.lin(W, -Math.sin(wa), Nw, Math.cos(wa));
    const winglet = (x, y) => { const s = sOf(x, y), d = dOf(x, y); const b = v3.add(A3, v3.lin(u3, s, W, dW)); return v3.add(b, v3.sc(Wl, d - dW)); };
    const ex3 = v3.lin(u3, u[0], W, nF[0]);
    const de = elevDeg * D2R, back = v3.lin(ex3, -Math.cos(de), Nw, Math.sin(de)), Ne = v3.lin(Nw, Math.cos(de), ex3, Math.sin(de));
    const elev = (x, y) => v3.add(wing(xh, y), v3.sc(back, xh - x));
    const maps = [fus, wing, winglet, elev], normals = [Nf, Nw, Nwl, Ne];
    const mz = v => [v[0], v[1], v[2] * sg], ey3 = v3.lin(u3, u[1], W, nF[1]);
    return { map: (r, x, y) => { const p = maps[r](x, y); return [p[0], p[1], p[2] * sg]; }, normal: normals.map(mz),
      hg: { A3: mz(A3), u3: mz(u3), W: mz(W), Nw: mz(Nw), ey3: mz(ey3), back: mz(back), E3: mz(wing(xh, A[1])) } };
  }
  const frames = { R: frame(1, S.eA - S.eD / 2), L: frame(-1, S.eA + S.eD / 2) };

  // ---- 网格采样: 层数(质量) 与 区域 ----
  const fb = facets.map(f => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const p of f.pts) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); } return [a, b, c, d]; });
  const nx = Math.ceil((xmax - xmin) / g), ny = Math.ceil(ymax / g), cells = [];
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
    const x = xmin + (ix + 0.5) * g, y = (iy + 0.5) * g; let c = 0;
    for (let k = 0; k < facets.length; k++) { const b = fb[k]; if (x < b[0] || x > b[1] || y < b[2] || y > b[3]) continue; if (inConvex(facets[k].pts, x, y)) c++; }
    if (c > 0) cells.push({ x, y, ix, iy, c, r: region(x, y) });
  }
  if (cells.length < 4) return null;
  const grp = r => r === 0 ? 1 : r === 2 ? 2 : 0;
  const strips = new Map();
  for (const c of cells) { c.gp = grp(c.r); const k = c.gp * 100000 + c.iy; const s = strips.get(k); if (!s) strips.set(k, { le: c.x, te: c.x }); else { s.le = Math.max(s.le, c.x); s.te = Math.min(s.te, c.x); } }
  for (const c of cells) {
    const s = strips.get(c.gp * 100000 + c.iy), chord = s.le - s.te + g;
    const x0 = (s.le - c.x) / chord, x1 = x0 + g / chord;
    c.w = (2 / Math.PI) * (thinAirfoilF(x1) - thinAirfoilF(x0)) / (x1 - x0); c.chord = chord;
  }
  let msum = 0; for (const c of cells) { c.m = c.c * g * g * design.gsm * 1e-9; msum += c.m; }
  const kmass = (sh.L * sh.W * design.gsm * 1e-9 / 2) / msum; for (const c of cells) c.m *= kmass;

  // ---- 质量分布 ----
  const pts = [];
  for (const side of ['R', 'L']) for (const c of cells) { const p = frames[side].map(c.r, c.x, c.y); pts.push([p[0] * 1e-3, p[1] * 1e-3, p[2] * 1e-3, c.m]); }
  const clipKg = (S.clipM || 0) * 1e-3;
  if (clipKg > 0) pts.push([(xmax - S.clipX) * 1e-3, -1e-3, 0, clipKg]);
  let mass = 0, cg = [0, 0, 0];
  for (const p of pts) { mass += p[3]; cg[0] += p[0] * p[3]; cg[1] += p[1] * p[3]; cg[2] += p[2] * p[3]; }
  cg = v3.sc(cg, 1 / mass); cg[2] = 0;
  const I = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) {
    const x = p[0] - cg[0], y = p[1] - cg[1], z = p[2] - cg[2], m = p[3], r2 = x * x + y * y + z * z;
    I[0][0] += m * (r2 - x * x); I[1][1] += m * (r2 - y * y); I[2][2] += m * (r2 - z * z);
    I[0][1] -= m * x * y; I[0][2] -= m * x * z; I[1][2] -= m * y * z;
  }
  I[1][0] = I[0][1]; I[2][0] = I[0][2]; I[2][1] = I[1][2];

  // ---- 涡格法: 翼面(含升降舵)附着流载荷分布 ----
  const zbins = new Map();
  for (const c of cells) {
    if (c.gp !== 0) continue;
    const p = frames.R.map(c.r, c.x, c.y); c.zb = Math.max(0, Math.floor(p[2] / g)); c.x3 = p[0];
    const s = zbins.get(c.zb); if (!s) zbins.set(c.zb, { le: p[0], te: p[0], lc: c.c }); else { if (p[0] > s.le) { s.le = p[0]; s.lc = c.c; } s.te = Math.min(s.te, p[0]); }
  }
  const wingStrips = [], stripIdx = new Map();
  for (const [zb, s] of [...zbins].sort((a, b) => a[0] - b[0])) {
    stripIdx.set(zb, wingStrips.length);
    wingStrips.push({ z0: zb * g * 1e-3, z1: (zb + 1) * g * 1e-3, xle: (s.le + g / 2) * 1e-3, xte: (s.te - g / 2) * 1e-3, folded: s.lc >= 2 });
  }
  const nR = wingStrips.length;
  const allStrips = wingStrips.concat(wingStrips.map(s => ({ z0: -s.z1, z1: -s.z0, xle: s.xle, xte: s.xte })));
  const Nc = q.g >= 6 ? 4 : 5;
  const V = nR ? vlm(allStrips, Nc) : null;
  // 地面效应: 用镜像涡格法求不同离地高度下的升力线斜率比
  const geTab = [];
  if (nR) {
    let sp = 0; for (const st of wingStrips) sp = Math.max(sp, st.z1); sp *= 2;
    const c0 = vlm(allStrips, 3).CLa;
    for (const hb of [0.03, 0.06, 0.12, 0.25, 0.5]) geTab.push([hb, vlm(allStrips, 3, hb * sp).CLa / c0]);
    geTab.push([1.5, 1]);
  }
  if (V) for (const c of cells) {
    if (c.gp !== 0) continue;
    const j = stripIdx.get(c.zb); if (j == null) continue;
    const s = wingStrips[j], dx = (s.xle - s.xte) / Nc, k = clamp(Math.floor((s.xle - c.x3 * 1e-3) / dx), 0, Nc - 1);
    c.w = V.pan[j * Nc + k].dens;
  }
  // ---- 全局气动参数 ----
  const ga = (g * 1e-3) ** 2;
  let Sw = 0, zmax = 0, Sv = 0, H = 0, Swl = 0;
  for (const c of cells) {
    const p = frames.R.map(c.r, c.x, c.y), n = frames.R.normal[c.r];
    if (c.gp === 0) { Sw += 2 * ga * Math.abs(n[1]); }
    if (c.gp !== 1) zmax = Math.max(zmax, p[2] * 1e-3);
    if (c.gp === 1) { Sv += ga; H = Math.max(H, -dOf(c.x, c.y) * 1e-3); }
    if (c.gp === 2) Swl += ga;
  }
  const noWing = Sw < 1e-4;
  if (noWing) Sw = Math.max(Sw, 1e-4);
  const span = Math.max(2 * zmax + g * 1e-3, 0.01), AR = span * span / Sw, cref = Sw / span;
  const ARv = Sv > 0 ? clamp(2 * H * H / Sv, 0.05, 4) : 0.5, ARwl = Swl > 0 ? clamp(2 * (S.wlW * 1e-3) ** 2 / Swl, 0.05, 4) : 0.5;
  // 前缘后掠角 -> 前缘涡升力 (Polhamus)
  const le = []; for (const [k, s] of strips) if (Math.floor(k / 100000) === 0) le.push([((k % 100000) + 0.5) * g, s.le + g / 2]);
  let sweep = 0;
  if (le.length >= 3) {
    let my = 0, mx = 0; for (const p of le) { my += p[0]; mx += p[1]; } my /= le.length; mx /= le.length;
    let sxy = 0, syy = 0; for (const p of le) { sxy += (p[0] - my) * (p[1] - mx); syy += (p[0] - my) ** 2; }
    sweep = Math.atan(Math.abs(syy > 0 ? sxy / syy : 0));
  }
  const vortexF = clamp((sweep / D2R - 35) / 35, 0, 1);
  const par = [
    { kp: V ? V.CLa : kpOf(AR), kv: Math.PI * vortexF, as: stallOf(AR), ar: AR },
    { kp: kpOf(ARv), kv: 0, as: stallOf(ARv), ar: ARv },
    { kp: kpOf(ARwl), kv: 0, as: stallOf(ARwl), ar: ARwl }
  ];
  // 前缘吸力: 折叠出的圆钝前缘能恢复部分吸力, 剪切出的锐边几乎没有 (低雷诺数平板实验)
  let fold = 0; for (const s of wingStrips) if (s.folded) fold++;
  const leFolded = wingStrips.length ? fold / wingStrips.length : 0;
  const eta = (0.08 + 0.32 * leFolded) * (1 - vortexF);
  const kpw = V ? V.CLa : kpOf(AR), suck = eta * Math.max(0, 1 - kpw / (Math.PI * Math.max(AR, 0.1) * 0.9));
  par[0].ks = kpw * suck;
  const fk = 0.5 + 0.5 * Math.min(1, S.spread / 45); // 两片机身贴合时只算一片

  // ---- 合并为气动面元 ----
  const B = q.B, pm = new Map();
  for (const side of ['R', 'L']) {
    const fr = frames[side];
    for (const c of cells) {
      const key = side + c.r + '_' + ((c.ix / B) | 0) + '_' + ((c.iy / B) | 0);
      let P = pm.get(key);
      if (!P) { P = { A: 0, Aw: 0, s: [0, 0, 0], w: [0, 0, 0], ch: 0, n: fr.normal[c.r], gp: c.gp, r: c.r, sd: side === 'R' ? 0 : 1 }; pm.set(key, P); }
      const p = fr.map(c.r, c.x, c.y), r = [p[0] * 1e-3 - cg[0], p[1] * 1e-3 - cg[1], p[2] * 1e-3 - cg[2]];
      const a = ga * (c.r === 0 ? fk : 1);
      P.A += a; P.Aw += a * c.w; P.ch += a * c.chord * 1e-3;
      for (let j = 0; j < 3; j++) { P.s[j] += a * r[j]; P.w[j] += a * c.w * r[j]; }
    }
  }
  const list = [...pm.values()], np = list.length;
  const F = k => new Float64Array(np);
  const P = { n: np, rg: new Int8Array(np), sd: new Int8Array(np), c: F(), ma: F(), ks: F(), px: F(), py: F(), pz: F(), nx: F(), ny: F(), nz: F(), A: F(), Aw: F(), ax: F(), ay: F(), az: F(), kp: F(), kv: F(), as: F(), gp: new Int8Array(np) };
  const M6 = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < 3; i++) M6[i][i] = mass;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M6[3 + i][3 + j] = I[i][j];
  list.forEach((L, i) => {
    P.px[i] = L.s[0] / L.A; P.py[i] = L.s[1] / L.A; P.pz[i] = L.s[2] / L.A;
    const aw = L.Aw > 1e-12 ? L.Aw : L.A;
    P.ax[i] = (L.Aw > 1e-12 ? L.w[0] : L.s[0]) / aw; P.ay[i] = (L.Aw > 1e-12 ? L.w[1] : L.s[1]) / aw; P.az[i] = (L.Aw > 1e-12 ? L.w[2] : L.s[2]) / aw;
    P.nx[i] = L.n[0]; P.ny[i] = L.n[1]; P.nz[i] = L.n[2]; P.A[i] = L.A; P.Aw[i] = L.Aw; P.gp[i] = L.gp;
    const pr = par[L.gp]; P.kp[i] = pr.kp; P.kv[i] = pr.kv; P.as[i] = pr.as; P.ks[i] = pr.ks || 0;
    // 附加质量 (沿面元法向), 组装成 6x6 广义质量矩阵
    const chord = L.ch / L.A, kAR = pr.ar / (pr.ar + 0.7), ma = RHO * Math.PI / 4 * chord * L.A * kAR;
    P.rg[i] = L.r; P.sd[i] = L.sd; P.c[i] = Math.max(chord, 0.01); P.ma[i] = ma;
    const r = [P.px[i], P.py[i], P.pz[i]], n = L.n, rn = v3.cross(r, n), j6 = [n[0], n[1], n[2], rn[0], rn[1], rn[2]];
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) M6[a][b] += ma * j6[a] * j6[b];
  });
  const Minv = invert6(M6);
  for (const k of ['px', 'py', 'pz', 'ax', 'ay', 'az', 'nx', 'ny', 'nz']) P['b' + k] = P[k].slice(); // 未变形的基准几何
  const Iinv = invert6([[...I[0], 0, 0, 0], [...I[1], 0, 0, 0], [...I[2], 0, 0, 0], [0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 1, 0], [0, 0, 0, 0, 0, 1]]).slice(0, 3).map(r => r.slice(0, 3));

  // ---- 折痕铰链: 机翼根部折痕(动态) 与 升降舵折痕(准静态) ----
  // 折痕刚度 κ ≈ 0.05 N·m/m/rad (80 g/m² 复印纸, 量级取自折痕力学实验), 随厚度三次方变化, 随层数线性叠加
  const kappa = 0.05 * Math.pow(design.gsm / 80, 3);
  const toM = p => [p[0] * 1e-3 - cg[0], p[1] * 1e-3 - cg[1], p[2] * 1e-3 - cg[2]];
  const hinge = { w: [], e: [] };
  let bandW = 0, layW = 0, bandE = 0, layE = 0;
  for (const c of cells) {
    if (Math.abs(dOf(c.x, c.y)) < 0.75 * g) { bandW++; layW += c.c; }
    if (hasEl && c.gp === 0 && c.r !== 2 && Math.abs(c.x - xh) < 0.75 * g) { bandE++; layE += c.c; }
  }
  const lenW = bandW * g / 1.5 * 1e-3, lenE = bandE * g / 1.5 * 1e-3;
  ['R', 'L'].forEach((side, si) => {
    const hg = frames[side].hg;
    const aW = toM(hg.A3); let dW = hg.u3; if (v3.dot(v3.cross(dW, hg.W), hg.Nw) < 0) dW = v3.sc(dW, -1);
    let aE = null, dE = null; if (hasEl) { aE = toM(hg.E3); dE = v3.norm(hg.ey3); if (v3.dot(v3.cross(dE, hg.back), hg.Nw) < 0) dE = v3.sc(dE, -1); }
    const sub = (a, d, test) => { let m = 0, cm = [0, 0, 0], J = 0;
      for (const c of cells) { if (!test(c)) continue; const p = toM(frames[side].map(c.r, c.x, c.y)), rr = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], t = v3.cross(d, rr); m += c.m; J += c.m * v3.dot(t, t); for (let j = 0; j < 3; j++) cm[j] += c.m * p[j]; }
      for (let i = 0; i < np; i++) { if (P.sd[i] !== si || !test({ r: P.rg[i] })) continue; const rr = [P.px[i] - a[0], P.py[i] - a[1], P.pz[i] - a[2]], t = v3.cross(d, rr); const vn = t[0] * P.nx[i] + t[1] * P.ny[i] + t[2] * P.nz[i]; J += P.ma[i] * vn * vn; }
      return { m, cm: m ? v3.sc(cm, 1 / m) : a, J: Math.max(J, 1e-9) }; };
    const sw = sub(aW, dW, c => c.r > 0), kW = Math.max(1e-4, kappa * lenW * (bandW ? layW / bandW : 1));
    hinge.w[si] = { a: aW, d: dW, m: sw.m, cm: sw.cm, J: sw.J, k: kW, c: 2 * 0.08 * Math.sqrt(kW * sw.J) };
    if (hasEl && bandE) { const se = sub(aE, dE, c => c.r === 3); hinge.e[si] = { a: aE, d: dE, m: se.m, cm: se.cm, k: Math.max(1e-5, kappa * lenE * layE / bandE) }; }
    else hinge.e[si] = null;
  });

  // ---- 外形包络点 (落地检测) ----
  const rel = pts.map(p => [p[0] - cg[0], p[1] - cg[1], p[2] - cg[2]]);
  const dirs = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a || b || c) dirs.push([a, b, c]);
  const hull = [];
  for (const d of dirs) { let best = null, bv = -1e9; for (const p of rel) { const v = v3.dot(p, d); if (v > bv) { bv = v; best = p; } } if (best && !hull.includes(best)) hull.push(best); }

  // ---- 渲染网格 ----
  let minLayer = 1e9; for (const f of facets) minLayer = Math.min(minLayer, f.layer);
  const render = {};
  for (const side of ['R', 'L']) {
    const fr = frames[side], grp = { fus: { tri: [], edge: [] }, wing: { tri: [], edge: [] }, elev: { tri: [], edge: [] } };
    for (const f of facets) {
      const pieces = [];
      pieces.push([clipPoly(f.pts, A, nF, -1), 0]);
      const wi = clipPoly(f.pts, A, nF, 1);
      let inner = wi;
      if (hasWL && wi.length >= 3) { const a2 = [A[0] + dW * nF[0], A[1] + dW * nF[1]]; pieces.push([clipPoly(wi, a2, nF, 1), 2]); inner = clipPoly(wi, a2, nF, -1); }
      if (hasEl && inner.length >= 3) { pieces.push([clipPoly(inner, [xh, 0], [1, 0], -1), 3]); pieces.push([clipPoly(inner, [xh, 0], [1, 0], 1), 1]); }
      else pieces.push([inner, 1]);
      const off = (f.layer - minLayer) * 0.00028;
      for (const [poly, r] of pieces) {
        if (!okPoly(poly)) continue;
        const n = fr.normal[r];
        const vs = poly.map(p => { const m = fr.map(r, p[0], p[1]); return [m[0] * 1e-3 - cg[0] + n[0] * off, m[1] * 1e-3 - cg[1] + n[1] * off, m[2] * 1e-3 - cg[2] + n[2] * off]; });
        const G = grp[r === 0 ? 'fus' : r === 3 ? 'elev' : 'wing'];
        for (let i = 1; i < vs.length - 1; i++) G.tri.push(...vs[0], ...vs[i], ...vs[i + 1]);
        for (let i = 0; i < vs.length; i++) G.edge.push(...vs[i], ...vs[(i + 1) % vs.length]);
      }
    }
    render[side] = grp;
  }

  return {
    mass, cg, I, Iinv, P, M6, Minv, hull, render, hinge, geTab, S: Sw, span, AR, ARv, cref, sweep, vortexF, noWing,
    cd0: 0.010, clipKg, leFolded, eta, stallDeg: par[0].as / D2R,
    flat: { facets, xmin, xmax, ymax, A, Bp, nF, dW, hasWL, hasEl, xh, cgX: cg[0] * 1e3, clipX: xmax - S.clipX, shape: S },
    cells: cells.length, vlm: V ? { CLa: V.CLa, n: V.pan.length } : null
  };
}

/* ---------- 面元气动力: 准定常 + 可选非定常(Wagner 环量滞后, 动态失速) + 地面效应 ---------- */
const STALL_W = 4 * D2R, CN90 = 1.2, WA1 = 0.165, WB1 = 0.0455, WA2 = 0.335, WB2 = 0.3;
function geFactor(M, h) {
  const t = M.geTab; if (!t || !t.length) return 1;
  const x = h / M.span; if (x <= t[0][0]) return Math.min(2, t[0][1]);
  for (let i = 1; i < t.length; i++) if (x < t[i][0]) { const f = (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0]); return Math.min(2, t[i - 1][1] + (t[i][1] - t[i - 1][1]) * f); }
  return 1;
}
// ctx (可选): { S, dS, off, unsteady, ground:{py, ry}, hrate:[θ̇R, θ̇L], hm:[4], eax:[{a,d},{a,d}] }
function aero(M, v0, v1, v2, w0, w1, w2, g0, g1, g2, F, Mo, ctx) {
  let fx = 0, fy = 0, fz = 0, mx = 0, my = 0, mz = 0;
  const Vc = Math.sqrt(v0 * v0 + v1 * v1 + v2 * v2), Re = Math.max(3000, Vc * M.cref / NU);
  const cf2 = 2.656 / Math.sqrt(Re) + M.cd0;
  const P = M.P, H = M.hinge;
  const us = ctx && ctx.unsteady, S = ctx && ctx.S, dS = ctx && ctx.dS, off = ctx ? ctx.off : 0;
  const gr = ctx && ctx.ground, hm = ctx && ctx.hm, hr = ctx && ctx.hrate;
  if (hm) { hm[0] = hm[1] = hm[2] = hm[3] = 0; }
  for (let i = 0; i < P.n; i++) {
    const rx = P.px[i], ry = P.py[i], rz = P.pz[i], rg = P.rg[i], sd = P.sd[i];
    let ux = v0 + w1 * rz - w2 * ry, uy = v1 + w2 * rx - w0 * rz, uz = v2 + w0 * ry - w1 * rx;
    if (hr && rg > 0) { // 机翼绕根部折痕转动带来的速度
      const h = H.w[sd], om = hr[sd], d = h.d, dx = rx - h.a[0], dy = ry - h.a[1], dz = rz - h.a[2];
      ux += om * (d[1] * dz - d[2] * dy); uy += om * (d[2] * dx - d[0] * dz); uz += om * (d[0] * dy - d[1] * dx);
    }
    const ax = -ux + g0, ay = -uy + g1, az = -uz + g2;
    const V2 = ax * ax + ay * ay + az * az; if (V2 < 1e-10) continue;
    const V = Math.sqrt(V2), nx = P.nx[i], ny = P.ny[i], nz = P.nz[i];
    const wn = ax * nx + ay * ny + az * nz;
    let u = wn / V; if (u > 1) u = 1; else if (u < -1) u = -1;
    let ue = u, sig;
    if (us) {
      const j = off + 3 * i, k = 2 * V / P.c[i], x1 = S[j], x2 = S[j + 1];
      dS[j] = k * WB1 * (WA1 * u - x1); dS[j + 1] = k * WB2 * (WA2 * u - x2);
      ue = u * (1 - WA1 - WA2) + x1 + x2; if (ue > 1) ue = 1; else if (ue < -1) ue = -1;
      const ss = 1 / (1 + Math.exp(-(Math.asin(Math.abs(ue)) - P.as[i]) / STALL_W));
      sig = S[j + 2] < 0 ? 0 : S[j + 2] > 1 ? 1 : S[j + 2];
      dS[j + 2] = (ss - S[j + 2]) * Math.max(V, 0.3) / (1.5 * P.c[i]);
    } else sig = 1 / (1 + Math.exp(-(Math.asin(Math.abs(u)) - P.as[i]) / STALL_W));
    const sa = Math.abs(u), se = Math.abs(ue), ce = Math.sqrt(1 - se * se);
    let kp = P.kp[i];
    if (gr && P.gp[i] === 0) kp *= geFactor(M, gr.py + gr.ry[0] * rx + gr.ry[1] * ry + gr.ry[2] * rz);
    const qd = 0.5 * RHO * V2;
    const fa = qd * P.Aw[i] * (kp * se * ce + P.kv[i] * se * se) * (1 - sig) * (ue >= 0 ? 1 : -1);
    const fs = qd * P.A[i] * CN90 * sa * sig * (u >= 0 ? 1 : -1);
    const tl = Math.sqrt(Math.max(0, V2 - wn * wn));
    const tc = 0.5 * RHO * V * P.A[i] * cf2 - (tl > 1e-6 ? qd * P.Aw[i] * P.ks[i] * se * se * (1 - sig) / tl : 0);
    const Fax = fa * nx, Fay = fa * ny, Faz = fa * nz;
    const Fbx = fs * nx + (ax - wn * nx) * tc, Fby = fs * ny + (ay - wn * ny) * tc, Fbz = fs * nz + (az - wn * nz) * tc;
    fx += Fax + Fbx; fy += Fay + Fby; fz += Faz + Fbz;
    const qx = P.ax[i], qy = P.ay[i], qz = P.az[i];
    mx += qy * Faz - qz * Fay + ry * Fbz - rz * Fby;
    my += qz * Fax - qx * Faz + rz * Fbx - rx * Fbz;
    mz += qx * Fay - qy * Fax + rx * Fby - ry * Fbx;
    if (hm && rg > 0) { // 折痕铰链力矩
      const hinges = [[H.w[sd], sd]]; if (rg === 3 && ctx.eax[sd]) hinges.push([ctx.eax[sd], 2 + sd]);
      for (const [h, idx] of hinges) {
        const a = h.a, d = h.d;
        const pax = qx - a[0], pay = qy - a[1], paz = qz - a[2], pbx = rx - a[0], pby = ry - a[1], pbz = rz - a[2];
        hm[idx] += d[0] * (pay * Faz - paz * Fay + pby * Fbz - pbz * Fby) + d[1] * (paz * Fax - pax * Faz + pbz * Fbx - pbx * Fbz) + d[2] * (pax * Fay - pay * Fax + pbx * Fby - pby * Fbx);
      }
    }
  }
  F[0] = fx; F[1] = fy; F[2] = fz; Mo[0] = mx; Mo[1] = my; Mo[2] = mz;
}

/* ---------- 折痕变形: 更新面元几何 ---------- */
function rodr(v, d, c, s) {
  const dt = d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
  return [v[0] * c + (d[1] * v[2] - d[2] * v[1]) * s + d[0] * dt * (1 - c), v[1] * c + (d[2] * v[0] - d[0] * v[2]) * s + d[1] * dt * (1 - c), v[2] * c + (d[0] * v[1] - d[1] * v[0]) * s + d[2] * dt * (1 - c)];
}
function flexGeom(M, th, de, eax) {
  const P = M.P, H = M.hinge, cs = [0, 1].map(k => [Math.cos(th[k]), Math.sin(th[k]), Math.cos(de[k]), Math.sin(de[k])]);
  for (let k = 0; k < 2; k++) {
    const w = H.w[k], e = H.e[k];
    if (e) { const r = rodr([e.a[0] - w.a[0], e.a[1] - w.a[1], e.a[2] - w.a[2]], w.d, cs[k][0], cs[k][1]); eax[k] = { a: [w.a[0] + r[0], w.a[1] + r[1], w.a[2] + r[2]], d: rodr(e.d, w.d, cs[k][0], cs[k][1]) }; }
    else eax[k] = null;
  }
  const tf = (x, y, z, i, isPt) => {
    const k = P.sd[i], w = H.w[k], e = H.e[k], c = cs[k];
    let v = isPt ? [x - w.a[0], y - w.a[1], z - w.a[2]] : [x, y, z];
    if (P.rg[i] === 3 && e) {
      if (isPt) { const q = rodr([x - e.a[0], y - e.a[1], z - e.a[2]], e.d, c[2], c[3]); v = [e.a[0] + q[0] - w.a[0], e.a[1] + q[1] - w.a[1], e.a[2] + q[2] - w.a[2]]; }
      else v = rodr(v, e.d, c[2], c[3]);
    }
    const r = rodr(v, w.d, c[0], c[1]);
    return isPt ? [r[0] + w.a[0], r[1] + w.a[1], r[2] + w.a[2]] : r;
  };
  for (let i = 0; i < P.n; i++) {
    if (P.rg[i] === 0) continue;
    let r = tf(P.bpx[i], P.bpy[i], P.bpz[i], i, true); P.px[i] = r[0]; P.py[i] = r[1]; P.pz[i] = r[2];
    r = tf(P.bax[i], P.bay[i], P.baz[i], i, true); P.ax[i] = r[0]; P.ay[i] = r[1]; P.az[i] = r[2];
    r = tf(P.bnx[i], P.bny[i], P.bnz[i], i, false); P.nx[i] = r[0]; P.ny[i] = r[1]; P.nz[i] = r[2];
  }
}
function resetGeom(M) { const P = M.P; for (const k of ['px', 'py', 'pz', 'ax', 'ay', 'az', 'nx', 'ny', 'nz']) P[k].set(P['b' + k]); }

/* ---------- 6 自由度动力学 (Kirchhoff 方程, 含附加质量) + 折痕铰链 ---------- */
// 状态: 0-2 位置, 3-6 四元数, 7-9 机体速度(相对空气), 10-12 角速度, 13-14 左右机翼折痕偏转, 15-16 其角速度, 17+ 每个面元 3 个非定常状态
function makeSim(M, opt) {
  const F = [0, 0, 0], Mo = [0, 0, 0], rhs = new Float64Array(6), Mi = M.Minv, H = M.hinge;
  const ctx = { off: 17, unsteady: !!opt.unsteady, hm: [0, 0, 0, 0], hrate: opt.flex ? [0, 0] : null, ground: opt.ground ? { py: 0, ry: [0, 1, 0] } : null, eax: [null, null], F };
  const deriv = function (s, env, out) {
    const q = [s[3], s[4], s[5], s[6]];
    if (opt.flex) { flexGeom(M, [s[13], s[14]], env.de, ctx.eax); ctx.hrate[0] = s[15]; ctx.hrate[1] = s[16]; }
    if (ctx.ground) { ctx.ground.py = s[1]; ctx.ground.ry = [qrot(q, [1, 0, 0])[1], qrot(q, [0, 1, 0])[1], qrot(q, [0, 0, 1])[1]]; }
    ctx.S = s; ctx.dS = out;
    const gb = qrotInv(q, env.gust);
    const v0 = s[7], v1 = s[8], v2 = s[9], w0 = s[10], w1 = s[11], w2 = s[12];
    aero(M, v0, v1, v2, w0, w1, w2, gb[0], gb[1], gb[2], F, Mo, ctx);
    const gw = qrotInv(q, [0, -GRAV * M.mass, 0]);
    const m = M.mass, I = M.I; // 定常附加质量效应(Munk 力矩)已包含在定常气动系数中, 这里只保留刚体动量
    const Pm = [m * v0, m * v1, m * v2], Hm = [0, 1, 2].map(i => I[i][0] * w0 + I[i][1] * w1 + I[i][2] * w2);
    rhs[0] = F[0] + gw[0] - (w1 * Pm[2] - w2 * Pm[1]);
    rhs[1] = F[1] + gw[1] - (w2 * Pm[0] - w0 * Pm[2]);
    rhs[2] = F[2] + gw[2] - (w0 * Pm[1] - w1 * Pm[0]);
    rhs[3] = Mo[0] - (w1 * Hm[2] - w2 * Hm[1]);
    rhs[4] = Mo[1] - (w2 * Hm[0] - w0 * Hm[2]);
    rhs[5] = Mo[2] - (w0 * Hm[1] - w1 * Hm[0]);
    for (let i = 0; i < 6; i++) { let a = 0; for (let j = 0; j < 6; j++) a += Mi[i][j] * rhs[j]; out[7 + i] = a; }
    const pv = qrot(q, [v0, v1, v2]);
    out[0] = pv[0] + env.wind[0]; out[1] = pv[1] + env.wind[1]; out[2] = pv[2] + env.wind[2];
    const qw = q[0], qx = q[1], qy = q[2], qz = q[3];
    out[3] = 0.5 * (-qx * w0 - qy * w1 - qz * w2);
    out[4] = 0.5 * (qw * w0 + qy * w2 - qz * w1);
    out[5] = 0.5 * (qw * w1 + qz * w0 - qx * w2);
    out[6] = 0.5 * (qw * w2 + qx * w1 - qy * w0);
    if (opt.flex) for (let k = 0; k < 2; k++) {
      const h = H.w[k], f = -h.m / m; // 惯性卸载: 翼面质量承受 m(g - a) = -m·F_aero/M
      const rr = [h.cm[0] - h.a[0], h.cm[1] - h.a[1], h.cm[2] - h.a[2]], c = v3.cross(rr, [f * F[0], f * F[1], f * F[2]]);
      out[13 + k] = s[15 + k];
      out[15 + k] = (ctx.hm[k] + v3.dot(c, h.d) - h.k * (s[13 + k] - env.rest[k]) - h.c * s[15 + k]) / h.J;
    } else { out[13] = out[14] = out[15] = out[16] = 0; }
  };
  return { deriv, ctx };
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

function launchQuat(L) {
  const th = ((L.angle || 0) + (L.aoa || 0)) * D2R, ph = (L.roll || 0) * D2R;
  return qmul(qaxis([0, 0, 1], th), qaxis([1, 0, 0], ph));
}
const ROOMS = {
  none: null,
  living: { name: '客厅', L: 6, W: 4, H: 2.6, x0: -0.8 },
  class: { name: '教室', L: 9, W: 7, H: 3.2, x0: -1 },
  gym: { name: '体育馆', L: 40, W: 25, H: 12, x0: -3 }
};
function collide(M, s, hb, n, depth) { // 冲量法碰撞: 恢复系数 0.25, 摩擦 0.4
  const q = [s[3], s[4], s[5], s[6]], nb = qrotInv(q, n), r = hb;
  const w = [s[10], s[11], s[12]], vp = v3.add([s[7], s[8], s[9]], v3.cross(w, r));
  const vn = v3.dot(vp, nb);
  s[0] += n[0] * depth; s[1] += n[1] * depth; s[2] += n[2] * depth;
  if (vn >= 0) return false;
  const Iv = v => [0, 1, 2].map(i => M.Iinv[i][0] * v[0] + M.Iinv[i][1] * v[1] + M.Iinv[i][2] * v[2]);
  const eff = d => 1 / M.mass + v3.dot(d, v3.cross(Iv(v3.cross(r, d)), r));
  const jn = -(1 + 0.25) * vn / eff(nb);
  const vt = v3.lin(vp, 1, nb, -vn), vtl = Math.hypot(vt[0], vt[1], vt[2]);
  let imp = v3.sc(nb, jn);
  if (vtl > 1e-6) { const t = v3.sc(vt, -1 / vtl), jt = Math.min(0.4 * jn, vtl / eff(t)); imp = v3.add(imp, v3.sc(t, jt)); }
  for (let j = 0; j < 3; j++) s[7 + j] += imp[j] / M.mass;
  const dw = Iv(v3.cross(r, imp)); for (let j = 0; j < 3; j++) s[10 + j] += dw[j];
  return true;
}
// E: { windX, windY, windZ, turb, seed, flex, unsteady, ground, err(°), room }
function simulate(M, L, E, opt) {
  opt = Object.assign({ dt: 0.002, tMax: 60, rec: 0.02 }, opt || {});
  const phys = { flex: !!E.flex, unsteady: !!E.unsteady, ground: !!E.ground };
  const { deriv, ctx } = makeSim(M, phys), dt = opt.dt, H = M.hinge;
  const NS = 17 + (phys.unsteady ? 3 * M.P.n : 0);
  const s = new Float64Array(NS), k1 = new Float64Array(NS), k2 = new Float64Array(NS), k3 = new Float64Array(NS), k4 = new Float64Array(NS), tmp = new Float64Array(NS);
  const q0 = launchQuat(L), gam = (L.angle || 0) * D2R;
  const wind = [E.windX || 0, E.windY || 0, E.windZ || 0];
  const vrel = [L.V * Math.cos(gam) - wind[0], L.V * Math.sin(gam) - wind[1], -wind[2]];
  const vb = qrotInv(q0, vrel);
  s[0] = 0; s[1] = L.h; s[2] = 0; s[3] = q0[0]; s[4] = q0[1]; s[5] = q0[2]; s[6] = q0[3];
  s[7] = vb[0]; s[8] = vb[1]; s[9] = vb[2];
  s[12] = (L.spin || 0) * D2R;
  const r = rng(E.seed || 1), sig = E.turb || 0, tau = 0.6;
  // 制作误差: 左右机翼上反角与升降舵角的随机偏差
  const er = (E.err || 0) * D2R, rest = [gauss(r) * er, gauss(r) * er, H.e[0] ? gauss(r) * er : 0, H.e[1] ? gauss(r) * er : 0];
  const env = { wind, gust: [0, 0, 0], rest, de: [rest[2], rest[3]] };
  resetGeom(M);
  if (phys.flex) { s[13] = rest[0]; s[14] = rest[1]; }
  else if (er > 0) flexGeom(M, [rest[0], rest[1]], env.de, ctx.eax);
  if (phys.unsteady) for (let i = 0; i < M.P.n; i++) { // 非定常状态从定常解开始
    const P = M.P, ux = -(vb[0]), uy = -(vb[1]), uz = -(vb[2]), V = Math.hypot(ux, uy, uz) || 1;
    const u = clamp((ux * P.nx[i] + uy * P.ny[i] + uz * P.nz[i]) / V, -1, 1);
    s[17 + 3 * i] = WA1 * u; s[18 + 3 * i] = WA2 * u; s[19 + 3 * i] = 1 / (1 + Math.exp(-(Math.asin(Math.abs(u)) - P.as[i]) / STALL_W));
  }
  const room = typeof E.room === 'string' ? ROOMS[E.room] : E.room;
  const samples = [];
  let t = 0, nextRec = 0, maxH = L.h, reason = '到达时间上限', minY = 0, hits = 0, maxFlex = 0, touching = false;
  const rec = () => {
    const V = Math.hypot(s[7], s[8], s[9]);
    samples.push({ t, x: s[0], y: s[1], z: s[2], q: [s[3], s[4], s[5], s[6]], V, a: Math.atan2(-s[8], s[7]) / D2R, b: Math.asin(clamp(s[9] / (V || 1), -1, 1)) / D2R,
      h: phys.flex ? [s[13], s[14], env.de[0], env.de[1]] : rest.slice() });
  };
  const decay = Math.exp(-dt / tau), kick = Math.sqrt(1 - decay * decay);
  while (t < opt.tMax) {
    if (t >= nextRec) { rec(); nextRec += opt.rec; }
    if (sig > 0) for (let j = 0; j < 3; j++) env.gust[j] = env.gust[j] * decay + kick * sig * (j === 1 ? 0.6 : 1) * gauss(r);
    deriv(s, env, k1);
    for (let i = 0; i < NS; i++) tmp[i] = s[i] + 0.5 * dt * k1[i]; deriv(tmp, env, k2);
    for (let i = 0; i < NS; i++) tmp[i] = s[i] + 0.5 * dt * k2[i]; deriv(tmp, env, k3);
    for (let i = 0; i < NS; i++) tmp[i] = s[i] + dt * k3[i]; deriv(tmp, env, k4);
    for (let i = 0; i < NS; i++) s[i] += dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    const ql = Math.hypot(s[3], s[4], s[5], s[6]); for (let i = 3; i < 7; i++) s[i] /= ql;
    if (phys.flex) {
      for (let k = 0; k < 2; k++) { s[13 + k] = clamp(s[13 + k], -1.2, 1.2); maxFlex = Math.max(maxFlex, Math.abs(s[13 + k] - rest[k])); }
      for (let k = 0; k < 2; k++) { const e = H.e[k]; if (!e) continue; // 升降舵: 准静态, 气动力矩 + 惯性卸载 与折痕弹簧平衡
        const f = -e.m / M.mass, c = v3.cross(v3.sub3(e.cm, e.a), v3.sc(ctx.F, f));
        const target = rest[2 + k] + (ctx.hm[2 + k] + v3.dot(c, e.d)) / e.k;
        env.de[k] = clamp(env.de[k] + 0.5 * (target - env.de[k]), -0.7, 0.7);
      }
    }
    t += dt;
    if (!isFinite(s[0] + s[1] + s[7] + s[10])) { reason = '数值发散'; break; }
    if (s[1] > maxH) maxH = s[1];
    const qq = [s[3], s[4], s[5], s[6]]; minY = 1e9; let hitNow = 0;
    for (const h of M.hull) {
      const w = qrot(qq, h), wy = s[1] + w[1];
      if (wy < minY) minY = wy;
      if (room) {
        const wx = s[0] + w[0], wz = s[2] + w[2];
        if (wy > room.H) hitNow += collide(M, s, h, [0, -1, 0], wy - room.H) ? 1 : 0;
        else if (wx > room.x0 + room.L) hitNow += collide(M, s, h, [-1, 0, 0], wx - room.x0 - room.L) ? 1 : 0;
        else if (wx < room.x0) hitNow += collide(M, s, h, [1, 0, 0], room.x0 - wx) ? 1 : 0;
        else if (wz > room.W / 2) hitNow += collide(M, s, h, [0, 0, -1], wz - room.W / 2) ? 1 : 0;
        else if (wz < -room.W / 2) hitNow += collide(M, s, h, [0, 0, 1], -room.W / 2 - wz) ? 1 : 0;
      }
    }
    if (hitNow && !touching) hits++; touching = hitNow > 0;
    if (minY <= 0) { reason = '着陆'; break; }
  }
  rec();
  resetGeom(M);
  const last = samples[samples.length - 1];
  return { samples, T: t, dist: Math.hypot(last.x, last.z), range: last.x, maxH, reason, h0: L.h, hits, maxFlex: maxFlex / D2R, rest: rest.map(v => v / D2R) };
}

/* ---------- 静态配平分析 ---------- */
function analyze(M) {
  const F = [0, 0, 0], Mo = [0, 0, 0];
  const run = V => {
    const qS = 0.5 * RHO * V * V * M.S, curve = [];
    for (let a = -8; a <= 45; a += 0.5) {
      const al = a * D2R; aero(M, V * Math.cos(al), -V * Math.sin(al), 0, 0, 0, 0, 0, 0, 0, F, Mo);
      const Lf = F[0] * Math.sin(al) + F[1] * Math.cos(al), Df = -(F[0] * Math.cos(al) - F[1] * Math.sin(al));
      curve.push({ a, CL: Lf / qS, CD: Df / qS, Cm: Mo[2] / (qS * M.cref), LD: Lf / Df });
    }
    return curve;
  };
  let curve = run(5), trim = null;
  const find = c => {
    let pick = -1;
    for (let i = 0; i < c.length - 1; i++) if (c[i].Cm > 0 && c[i + 1].Cm <= 0) { if (pick < 0) pick = i; if (c[i].CL > 0.02) { pick = i; break; } }
    for (let i = pick; i >= 0 && i === pick; i++) {
      const f = c[i].Cm / (c[i].Cm - c[i + 1].Cm), lerp = k => c[i][k] + (c[i + 1][k] - c[i][k]) * f;
      const a = lerp('a'), CL = lerp('CL'), CD = lerp('CD');
      const dCm = c[i + 1].Cm - c[i].Cm, dCL = c[i + 1].CL - c[i].CL;
      return { a, CL, CD, LD: CL / CD, SM: dCL !== 0 ? -dCm / dCL : 0, Cma: dCm / (0.5 * D2R) };
    }
    return null;
  };
  trim = find(curve);
  if (trim && trim.CL > 0.02) {
    for (let it = 0; it < 2; it++) {
      const gm = Math.atan(trim.CD / trim.CL), V = Math.sqrt(2 * M.mass * GRAV * Math.cos(gm) / (RHO * M.S * trim.CL));
      curve = run(clamp(V, 0.5, 40)); const t2 = find(curve); if (!t2 || t2.CL <= 0.02) break; trim = t2;
    }
    const gm = Math.atan(trim.CD / trim.CL);
    trim.V = Math.sqrt(2 * M.mass * GRAV * Math.cos(gm) / (RHO * M.S * trim.CL));
    trim.sink = trim.V * Math.sin(gm); trim.gamma = gm / D2R;
  } else if (trim) trim.bad = true;
  let verdict = 'ok';
  if (!trim) {
    const pos = curve.filter(c => c.a >= 0 && c.a <= 40);
    verdict = !pos.some(c => c.Cm > 0) ? 'nose' : !pos.some(c => c.Cm < 0) ? 'tail' : 'unstable';
  } else if (trim.bad) verdict = 'neg';
  else if (trim.a > M.stallDeg - 2) verdict = 'stall';
  return { curve, trim, verdict };
}

/* ---------- 预设机型 ---------- */
function foldStep(a, b, movePt, mode) { return { a, b, side: sideOf(a, b, movePt), mode: mode || 'valley' }; }
function baseShape(o) { return Object.assign({ hF: 10, hR: 20, dih: 4, spread: 8, eH: 0, eA: 0, eD: 0, wlW: 0, wlA: 70, clipM: 0, clipX: 30 }, o); }
const PRESETS = [
  { id: 'dart', name: '经典飞镖', note: '速度快、飞得直，滞空时间短', sheet: 'A4', gsm: 80,
    steps: [foldStep([148.5, 0], [43.5, 105], [148.5, 105]), foldStep([148.5, 0], [-105, 105], [43.5, 100])],
    shape: baseShape({ hF: 6, hR: 30, dih: 4, eH: 15, eA: 16 }) },
  { id: 'nakamura', name: '中村锁滑翔机', note: '机头多层加重，重心靠前，稳定的慢速滑翔', sheet: 'A4', gsm: 80,
    steps: [foldStep([148.5, 0], [43.5, 105], [148.5, 105]), foldStep([64.25, 0], [64.25, 105], [140, 2]), foldStep([64.25, 0], [-40.75, 105], [60, 80])],
    shape: baseShape({ hF: 10, hR: 16, dih: 5, eH: 14, eA: 4 }) },
  { id: 'glider', name: '宽翼滑翔机', note: '横向 A4，切角后机头卷三折，再夹一枚小回形针', sheet: 'A4L', gsm: 80,
    steps: [foldStep([105, 40], [-33, 148.5], [105, 148.5]), foldStep([78, 0], [78, 148.5], [105, 1]), foldStep([51, 0], [51, 148.5], [78, 1]), foldStep([24, 0], [24, 148.5], [51, 1])],
    shape: baseShape({ hF: 14, hR: 18, dih: 5, eH: 10, eA: 6, clipM: 0.5, clipX: 5 }) },
  { id: 'flat', name: '未折的白纸', note: '对照组：一张平纸会翻滚、飘落', sheet: 'A4', gsm: 80, steps: [],
    shape: baseShape({ hF: 1, hR: 1, dih: 0, spread: 3 }) }
];
function cloneDesign(d) { return JSON.parse(JSON.stringify(d)); }

/* ---------- 研究: 参数化折法 ---------- */
const PARAMS_FULL = ['纸张方向', '折角沿上边长度', '折角起点离中线', '机头卷折次数', '每折宽度', '机身深度(前)', '机身深度(后)', '上反角', '升降舵弦长', '升降舵角度', '翼尖小翼宽', '小翼角度', '回形针质量', '回形针位置'];
function decodeDesign(x, base, tuneOnly) {
  let d;
  if (tuneOnly) d = cloneDesign(base);
  else {
    const sheet = x[0] < 0.5 ? 'A4' : 'A4L', sh = SHEETS[sheet], hx = sh.L / 2, hw = sh.W / 2;
    const steps = [];
    const a = x[1] * Math.min(sh.L * 0.75, hw * 1.6), b = x[2] * hw * 0.85;
    if (a > 8) steps.push(foldStep([hx, b], [hx - a, hw], [hx, hw]));
    const n = Math.round(x[3] * 3), w = 8 + x[4] * 37;
    let xf = hx;
    for (let i = 0; i < n && (hx - xf) + w < sh.L * 0.55; i++) { const xl = xf - w; steps.push(foldStep([xl, 0], [xl, hw], [xf, 1])); xf = xl; }
    d = { name: '优化结果', sheet, gsm: base.gsm || 80, steps, shape: baseShape({}) };
  }
  const o = tuneOnly ? 0 : 5, s = d.shape;
  s.hF = 3 + x[o] * 37; s.hR = 3 + x[o + 1] * 50; s.dih = -5 + x[o + 2] * 25;
  s.eH = x[o + 3] * 40; s.eA = x[o + 4] * 35;
  s.wlW = x[o + 5] * 30 < 4 ? 0 : x[o + 5] * 30; s.wlA = x[o + 6] * 90;
  s.clipM = x[o + 7] * 1.5 < 0.15 ? 0 : x[o + 7] * 1.5; s.clipX = 5 + x[o + 8] * 100;
  s.eD = 0; s.spread = 8;
  return d;
}
function encodeShape(s) {
  return [(s.hF - 3) / 37, (s.hR - 3) / 50, (s.dih + 5) / 25, s.eH / 40, s.eA / 35, s.wlW / 30, s.wlA / 90, s.clipM / 1.5, (s.clipX - 5) / 100].map(v => clamp(v, 0, 1));
}
function fitness(design, L, E, robust) {
  const M = buildModel(design, { g: 6, B: 4 });
  if (!M || M.noWing) return { f: 0, M };
  const runs = robust ? [[1, 11, 0.25], [0.88, 23, 0.25], [1.12, 37, 0.25]] : [[1, 1, E.turb || 0]];
  let tot = 0, dist = 0;
  for (const [k, seed, tb] of runs) {
    const r = simulate(M, Object.assign({}, L, { V: L.V * k }), Object.assign({}, E, { seed, turb: Math.max(tb, E.turb || 0) }), { dt: 0.003, tMax: 40, rec: 0.1 });
    tot += r.reason === '数值发散' ? 0 : r.T; dist += r.dist;
  }
  return { f: tot / runs.length, dist: dist / runs.length, M };
}
if (typeof module !== 'undefined') module.exports = { ROOMS, vlm, buildModel, simulate, analyze, PRESETS, decodeDesign, fitness, foldAll, cloneDesign, SHEETS, encodeShape };
