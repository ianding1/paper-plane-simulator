'use strict';
/* ================= 界面 / UI ================= */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const fmt = (v, d = 1) => (v == null || !isFinite(v)) ? '–' : v.toFixed(d);
function tokens() { const cs = getComputedStyle(document.documentElement); const g = n => cs.getPropertyValue(n).trim(); return { bg: g('--bg'), panel: g('--panel'), panel2: g('--panel-2'), ink: g('--ink'), muted: g('--muted'), line: g('--line'), accent: g('--accent'), paper: g('--paper'), sky: g('--sky'), ground: g('--ground'), grid: g('--grid'), good: g('--good'), warn: g('--warn'), bad: g('--bad'), s1: g('--series-1'), s2: g('--series-2') }; }
let T = tokens();
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };

const LAUNCHES = [
  { V: 3.5, angle: 0, h: 1.8, roll: 0, aoa: 0 },
  { V: 6, angle: 0, h: 1.8, roll: 0, aoa: 0 },
  { V: 10, angle: 4, h: 1.8, roll: 0, aoa: 0 },
  { V: 14, angle: 65, h: 2.0, roll: 0, aoa: 0 }
];
const state = {
  design: cloneDesign(PRESETS[1]), designKey: 'p:nakamura',
  saved: store.get('paperplane.saved.v1', []),
  launch: Object.assign({}, LAUNCHES[1]),
  env: { windX: 0, windZ: 0, windY: 0, turb: 0, flex: true, unsteady: true, ground: true, err: 0, room: 'none' },
  model: null, an: null, flight: null, prev: null,
  play: { t: 0, on: false, speed: 1 }, seed: 1
};

/* ---------- 滑块组件 ---------- */
function slider(parent, o, onInput) {
  const w = document.createElement('div'); w.className = 'sl';
  const id = 'sl-' + o.id;
  w.innerHTML = `<label for="${id}">${o.label}</label><output for="${id}"></output><input type="range" id="${id}" min="${o.min}" max="${o.max}" step="${o.step}">` + (o.hint ? `<span class="hint">${o.hint}</span>` : '');
  parent.appendChild(w);
  const inp = w.querySelector('input'), out = w.querySelector('output');
  const show = () => { out.textContent = (o.fmt ? o.fmt(+inp.value) : (+inp.value).toFixed(o.d ?? 1)) + (o.unit ? ' ' + o.unit : ''); };
  inp.value = o.get(); show();
  inp.addEventListener('input', () => { o.set(+inp.value); show(); onInput && onInput(); });
  return { set: () => { inp.value = o.get(); show(); }, inp };
}

/* ---------- 模型重建 ---------- */
function rebuild() {
  const M = buildModel(state.design);
  state.model = M; state.an = M ? analyze(M) : null;
  if (view) view.setPlane(M);
  if (prev) prev.setPlane(M);
  renderDesignInfo(); drawFoldCanvas(); renderFoldStats(); renderLabCharts();
  if (!state.flight) view && view.placeAtLaunch();
}
let rebuildQueued = false;
function queueRebuild() { if (rebuildQueued) return; rebuildQueued = true; requestAnimationFrame(() => { rebuildQueued = false; rebuild(); }); }
function markCustom() { if (!state.designKey.startsWith('c:')) { state.designKey = 'c:edit'; state.design.name = (state.design.name.replace(/（改）$/, '')) + '（改）'; } fillDesignSel(); }

function verdictChip(an, M) {
  if (!M || M.noWing) return '<span class="chip bad"><i>✕</i>没有机翼</span>';
  const v = an.verdict;
  if (v === 'ok') return `<span class="chip good"><i>✓</i>纵向稳定，可配平</span>`;
  if (v === 'stall') return `<span class="chip warn"><i>!</i>配平在失速边缘</span>`;
  if (v === 'nose') return `<span class="chip warn"><i>!</i>机头过重，会俯冲</span>`;
  if (v === 'tail') return `<span class="chip bad"><i>✕</i>机尾过重，会抬头失速</span>`;
  if (v === 'neg') return `<span class="chip warn"><i>!</i>配平在负升力</span>`;
  return `<span class="chip bad"><i>✕</i>纵向不稳定</span>`;
}
function advice(an, M) {
  if (!M) return '这个折法没有留下可用的纸面。';
  if (M.noWing) return '机翼折线外没有纸了。把“机身深度”调小，留出机翼。';
  const v = an.verdict;
  if (v === 'nose') return '整个攻角范围内力矩都是低头的。增大升降舵上翘角度，或减轻机头（少折几层、去掉回形针）。';
  if (v === 'tail') return '重心在压力中心之后，会一直抬头直到失速。在机头多折几层或加回形针，把重心前移。';
  if (v === 'unstable') return '只存在不稳定的平衡点：重心在中性点之后。前移重心是唯一的办法，升降舵只能改变配平攻角。';
  if (v === 'neg') return '配平在负攻角，飞机会低头俯冲。增大升降舵上翘。';
  if (v === 'stall') return '配平攻角接近失速角，飞行会有“抬头—失速—低头”的波动。稍微减小升降舵，或前移重心。';
  const t = an.trim;
  if (t.SM < 0.03) return '稳定但裕度很小，对投掷和气流很敏感。前移一点重心会更稳。';
  if (t.LD < 3) return '稳定，但配平速度偏高、升阻比低，属于“飞得快、落得快”的类型。适当增大升降舵上翘可以飞得更久。';
  return '稳定，配平在合理攻角。可以试试在研究实验室里继续优化。';
}

/* ---------- 机型选择 ---------- */
function fillDesignSel() {
  const opts = [];
  for (const p of PRESETS) opts.push([`p:${p.id}`, '预设 · ' + p.name]);
  state.saved.forEach((d, i) => opts.push([`s:${i}`, '已保存 · ' + d.name]));
  if (state.designKey.startsWith('c:')) opts.push([state.designKey, '当前 · ' + state.design.name]);
  for (const sel of [$('#designSel'), $('#fPreset')]) {
    const cur = sel.id === 'fPreset' ? '' : state.designKey;
    sel.innerHTML = (sel.id === 'fPreset' ? '<option value="">从机型开始…</option>' : '') + opts.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('');
  }
}
function loadKey(key) {
  let d = null;
  if (key.startsWith('p:')) d = PRESETS.find(p => 'p:' + p.id === key);
  else if (key.startsWith('s:')) d = state.saved[+key.slice(2)];
  if (!d) return;
  state.design = cloneDesign(d); state.designKey = key;
  fillDesignSel(); syncAllSliders(); rebuild();
}
function renderDesignInfo() {
  const M = state.model, an = state.an, d = state.design;
  $('#designNote').textContent = d.note || '自定义设计：' + (SHEETS[d.sheet] || SHEETS.A4).label + '，' + d.steps.length + ' 步折叠';
  $('#trimChip').innerHTML = verdictChip(an, M);
  if (!M) { $('#designKv').innerHTML = ''; return; }
  const t = an.trim && !an.trim.bad ? an.trim : null;
  $('#designKv').innerHTML = `<dt>质量</dt><dd>${fmt(M.mass * 1e3, 2)} g</dd><dt>翼展 / 翼面积</dt><dd>${fmt(M.span * 100, 1)} cm / ${fmt(M.S * 1e4, 0)} cm²</dd><dt>翼载荷</dt><dd>${fmt(M.mass * GRAV / M.S, 2)} N/m²</dd>` +
    (t ? `<dt>配平速度</dt><dd>${fmt(t.V, 2)} m/s</dd><dt>稳定滑翔下沉率</dt><dd>${fmt(t.sink, 2)} m/s</dd>` : '');
  $('#labDesign').textContent = d.name;
}

/* ================= 三维视图 ================= */
function makeTextSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 48;
  const x = c.getContext('2d'); x.font = '600 26px "JetBrains Mono", monospace'; x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 64, 24);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sp.scale.set(0.8, 0.3, 1); return sp;
}
function planeObject(M, colPaper, colEdge, shadow) {
  const g = new THREE.Group(); g.userData.piv = [];
  if (!M) return g;
  const part = (pr, off) => {
    const grp = new THREE.Group(); if (!pr.tri.length) return grp;
    const tri = pr.tri.map((v, i) => v - off[i % 3]), edge = pr.edge.map((v, i) => v - off[i % 3]);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); geo.computeVertexNormals();
    const mat = shadow ? new THREE.MeshBasicMaterial({ color: colEdge, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
      : new THREE.MeshLambertMaterial({ color: colPaper, side: THREE.DoubleSide });
    grp.add(new THREE.Mesh(geo, mat));
    if (!shadow) { const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3)); grp.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: colEdge, transparent: true, opacity: 0.45 }))); }
    return grp;
  };
  ['R', 'L'].forEach((side, si) => {
    const r = M.render[side], hw = M.hinge.w[si], he = M.hinge.e[si];
    g.add(part(r.fus, [0, 0, 0]));
    const wp = new THREE.Group(); wp.position.set(hw.a[0], hw.a[1], hw.a[2]); wp.add(part(r.wing, hw.a)); g.add(wp);
    let ep = null;
    if (he && r.elev.tri.length) { ep = new THREE.Group(); ep.position.set(he.a[0] - hw.a[0], he.a[1] - hw.a[1], he.a[2] - hw.a[2]); ep.add(part(r.elev, he.a)); wp.add(ep); }
    else if (r.elev.tri.length) wp.add(part(r.elev, hw.a));
    g.userData.piv[si] = { wp, ep, dW: new THREE.Vector3(...hw.d), dE: he ? new THREE.Vector3(...he.d) : null };
  });
  return g;
}
function setFlex(obj, h) {
  if (!obj || !obj.userData.piv) return;
  obj.userData.piv.forEach((p, si) => { if (!p) return; p.wp.quaternion.setFromAxisAngle(p.dW, h ? h[si] : 0); if (p.ep) p.ep.quaternion.setFromAxisAngle(p.dE, h ? h[2 + si] : 0); });
}
function orbitInput(el, cam) {
  let drag = null, pinch = null;
  el.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, az: cam.az, el: cam.el, type: e.pointerType }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => { if (!drag) return; cam.az = drag.az - (e.clientX - drag.x) * 0.008; if (drag.type === 'mouse') cam.el = clamp(drag.el + (e.clientY - drag.y) * 0.006, -0.2, 1.45); cam.touched = true; });
  const end = () => { drag = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', e => { e.preventDefault(); cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.001), cam.min, cam.max); }, { passive: false });
  el.addEventListener('touchstart', e => { if (e.touches.length === 2) pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), dist: cam.dist }; }, { passive: true });
  el.addEventListener('touchmove', e => { if (pinch && e.touches.length === 2) { const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); cam.dist = clamp(pinch.dist * pinch.d / d, cam.min, cam.max); } }, { passive: true });
  el.addEventListener('touchend', () => { pinch = null; }, { passive: true });
}

let view = null, prev = null;
function createMainView() {
  const canvas = $('#c3d');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 400);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0.75); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 0.65); sun.position.set(-3, 8, 4); scene.add(sun);
  let deco = new THREE.Group(); scene.add(deco);
  const plane = new THREE.Group(); scene.add(plane);
  const shadow = new THREE.Group(); shadow.matrixAutoUpdate = false; scene.add(shadow);
  const trailGeo = new THREE.BufferGeometry(), trailPos = new Float32Array(3 * 4000);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3)); trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x3355cc })); scene.add(trail);
  const prevGeo = new THREE.BufferGeometry(), prevPos = new Float32Array(3 * 4000);
  prevGeo.setAttribute('position', new THREE.BufferAttribute(prevPos, 3)); prevGeo.setDrawRange(0, 0);
  const prevLine = new THREE.Line(prevGeo, new THREE.LineDashedMaterial({ color: 0x888888, dashSize: 0.15, gapSize: 0.1, transparent: true, opacity: 0.7 })); scene.add(prevLine);
  const flat = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 0, 0.003, 0, 0, 1, 0, 0, 0, 0, 1);
  const cam = { az: 0, el: 0.32, dist: 1.1, min: 0.3, max: 12, mode: 'chase', touched: false };
  orbitInput(canvas, cam);
  const smooth = { pos: new THREE.Vector3(-1, 2, 1), look: new THREE.Vector3(0, 1.8, 0) };

  function theme() {
    T = tokens();
    scene.background = new THREE.Color(T.sky); scene.fog = new THREE.Fog(T.sky, 25, 120);
    scene.remove(deco); deco = new THREE.Group(); scene.add(deco);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: T.ground }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.001; deco.add(ground);
    const g1 = new THREE.GridHelper(80, 80, T.grid, T.grid); g1.position.set(30, 0, 0); g1.material.transparent = true; g1.material.opacity = 0.45; deco.add(g1);
    const g5 = new THREE.GridHelper(80, 16, T.muted, T.muted); g5.position.set(30, 0.0005, 0); g5.material.transparent = true; g5.material.opacity = 0.5; deco.add(g5);
    for (let d = 5; d <= 60; d += 5) { const s = makeTextSprite(d + ' m', T.muted); s.position.set(d, 0.18, -1.2); deco.add(s); }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1, 8), new THREE.MeshBasicMaterial({ color: T.muted }));
    pole.name = 'pole'; deco.add(pole);
    trail.material.color.set(T.accent); prevLine.material.color.set(T.muted);
    setPlane(state.model); updatePole(); setRoom();
  }
  function updatePole() { const p = deco.getObjectByName('pole'); if (p) { p.scale.y = state.launch.h; p.position.set(-0.05, state.launch.h / 2, 0); } }
  let po = null, so = null, roomG = null;
  function setPlane(M) {
    plane.clear(); shadow.clear();
    po = planeObject(M, T.paper, T.ink); so = planeObject(M, T.paper, T.ink, true);
    plane.add(po); shadow.add(so);
  }
  function setRoom() {
    if (roomG) scene.remove(roomG); roomG = null;
    const R = ROOMS[state.env.room]; if (!R) return;
    roomG = new THREE.Group();
    const box = new THREE.BoxGeometry(R.L, R.H, R.W);
    const ed = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: T.muted, transparent: true, opacity: 0.8 }));
    const wall = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: T.grid, transparent: true, opacity: 0.12, side: THREE.BackSide, depthWrite: false }));
    for (const o of [ed, wall]) { o.position.set(R.x0 + R.L / 2, R.H / 2, 0); roomG.add(o); }
    scene.add(roomG);
  }
  function setPose(p, q, h) {
    setFlex(po, h); setFlex(so, h);
    plane.position.set(p[0], p[1], p[2]); plane.quaternion.set(q[1], q[2], q[3], q[0]); plane.updateMatrix();
    shadow.matrix.copy(flat).multiply(plane.matrix);
  }
  function placeAtLaunch() { const q = launchQuat(state.launch); setPose([0, state.launch.h, 0], q, null); trailGeo.setDrawRange(0, 0); updatePole(); }
  function setTrail(fl, upto) {
    const s = fl.samples, n = Math.min(s.length, 4000, upto);
    for (let i = 0; i < n; i++) { trailPos[3 * i] = s[i].x; trailPos[3 * i + 1] = s[i].y; trailPos[3 * i + 2] = s[i].z; }
    trailGeo.attributes.position.needsUpdate = true; trailGeo.setDrawRange(0, n);
  }
  function setPrev(fl) {
    if (!fl) { prevGeo.setDrawRange(0, 0); return; }
    const s = fl.samples, n = Math.min(s.length, 4000);
    for (let i = 0; i < n; i++) { prevPos[3 * i] = s[i].x; prevPos[3 * i + 1] = s[i].y; prevPos[3 * i + 2] = s[i].z; }
    prevGeo.attributes.position.needsUpdate = true; prevGeo.setDrawRange(0, n); prevLine.computeLineDistances();
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  }
  function frame(vel) {
    resize();
    const P = plane.position;
    let want = new THREE.Vector3(), look = P.clone();
    if (cam.mode === 'chase') {
      let hd = Math.atan2(-(vel ? vel[2] : 0), vel ? vel[0] : 1);
      if (!vel || Math.hypot(vel[0], vel[2]) < 0.3) hd = 0;
      const a = hd + Math.PI + cam.az;
      want.set(P.x + Math.cos(a) * cam.dist * Math.cos(cam.el), P.y + cam.dist * Math.sin(cam.el), P.z - Math.sin(a) * cam.dist * Math.cos(cam.el));
    } else if (cam.mode === 'side') {
      const D = Math.max(3, cam.dist * 4.5);
      want.set(P.x - D * Math.sin(cam.az), Math.max(0.6, P.y * 0.5 + 0.9), P.z + D * Math.cos(cam.az));
      look.set(P.x, P.y * 0.7 + 0.3, P.z);
    } else if (cam.mode === 'launch') {
      want.set(-1.6, state.launch.h + 0.25, 0.9);
    } else {
      want.set(P.x + cam.dist * Math.cos(cam.el) * Math.cos(cam.az), P.y + cam.dist * Math.sin(cam.el), P.z + cam.dist * Math.cos(cam.el) * Math.sin(cam.az));
    }
    if (want.y < 0.05) want.y = 0.05;
    const RM = ROOMS[state.env.room];
    if (RM) { want.x = clamp(want.x, RM.x0 + 0.1, RM.x0 + RM.L - 0.1); want.y = Math.min(want.y, RM.H - 0.1); want.z = clamp(want.z, -RM.W / 2 + 0.1, RM.W / 2 - 0.1); }
    smooth.pos.lerp(want, cam.mode === 'launch' ? 1 : 0.18); smooth.look.lerp(look, 0.35);
    camera.position.copy(smooth.pos); camera.lookAt(smooth.look);
    renderer.render(scene, camera);
  }
  const api = { theme, setPlane, setPose, placeAtLaunch, setTrail, setPrev, frame, cam, updatePole, setRoom };
  theme();
  return api;
}

function createPreview() {
  const canvas = $('#c3p');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.01, 10);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 0.8));
  const sun = new THREE.DirectionalLight(0xffffff, 0.6); sun.position.set(-1, 3, 2); scene.add(sun);
  const holder = new THREE.Group(); scene.add(holder);
  const cam = { az: 2.3, el: 0.45, dist: 0.62, min: 0.25, max: 2, touched: false };
  orbitInput(canvas, cam);
  let size = 0.3;
  function setPlane(M) {
    holder.clear(); holder.add(planeObject(M, T.paper, T.ink));
    if (M) size = Math.max(M.span, (M.flat.xmax - M.flat.xmin) * 1e-3);
    const ax = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(size * 0.55, 0, 0), size * 0.12, T.accent, size * 0.04, size * 0.025);
    holder.add(ax);
    if (M) { const cg = new THREE.Mesh(new THREE.SphereGeometry(size * 0.012, 12, 8), new THREE.MeshBasicMaterial({ color: T.bad })); holder.add(cg); }
  }
  function theme() { T = tokens(); scene.background = new THREE.Color(T.sky); setPlane(state.model); }
  function frame(dt) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    if (!cam.touched && !matchMedia('(prefers-reduced-motion: reduce)').matches) cam.az += dt * 0.25;
    const d = cam.dist * size / 0.3;
    camera.position.set(d * Math.cos(cam.el) * Math.cos(cam.az), d * Math.sin(cam.el), d * Math.cos(cam.el) * Math.sin(cam.az));
    camera.lookAt(0, 0, 0); renderer.render(scene, camera);
  }
  theme();
  return { setPlane, frame, theme };
}

/* ================= 图表 ================= */
class LineChart {
  constructor(canvas, tip, o) {
    this.c = canvas; this.tip = tip; this.o = o; this.series = []; this.marks = []; this.hx = null;
    canvas.addEventListener('pointermove', e => { const r = canvas.getBoundingClientRect(); this.hx = e.clientX - r.left; this.hy = e.clientY - r.top; this.draw(); });
    canvas.addEventListener('pointerleave', () => { this.hx = null; this.draw(); });
  }
  set(series, marks, cursor) { this.series = series; this.marks = marks || []; this.cursor = cursor; this.draw(); }
  draw() {
    const c = this.c, dpr = Math.min(devicePixelRatio, 2), W = c.clientWidth, H = c.clientHeight;
    if (!W) return;
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const o = this.o, L = 46, R = 12, Tp = 10, B = 30;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of this.series) for (const p of s.pts) { if (!isFinite(p[1])) continue; x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    if (!isFinite(x0)) { x.fillStyle = T.muted; x.font = '13px ' + getComputedStyle(document.body).fontFamily; x.fillText(o.empty || '暂无数据', L, H / 2); this.tip.hidden = true; return; }
    if (o.yMin != null) y0 = Math.min(y0, o.yMin); if (o.yMax != null) y1 = Math.max(y1, o.yMax);
    if (o.xMin != null) x0 = Math.min(x0, o.xMin);
    if (o.zero) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
    if (y1 - y0 < 1e-9) { y1 += 1; y0 -= 1; }
    const pw = W - L - R, ph = H - Tp - B;
    if (o.equal) { // 等比例
      const sx = (x1 - x0) / pw, sy = (y1 - y0) / ph, s = Math.max(sx, sy); x1 = x0 + s * pw; y1 = y0 + s * ph;
    }
    const nice = (a, b, n) => { const raw = (b - a) / n, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag, st = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag; return st; };
    const xs = o.xInt ? Math.max(1, nice(x0, x1, Math.max(3, Math.floor(pw / 70)))) : nice(x0, x1, Math.max(3, Math.floor(pw / 70))), ys = nice(y0, y1, 4);
    if (!o.equal) { y0 = Math.floor(y0 / ys) * ys; y1 = Math.ceil(y1 / ys) * ys; }
    const X = v => L + (v - x0) / (x1 - x0) * pw, Y = v => Tp + (1 - (v - y0) / (y1 - y0)) * ph;
    x.font = '11px "JetBrains Mono", monospace'; x.lineWidth = 1;
    x.strokeStyle = T.line; x.fillStyle = T.muted; x.textAlign = 'right'; x.textBaseline = 'middle';
    for (let v = Math.ceil(y0 / ys) * ys; v <= y1 + 1e-9; v += ys) { const yy = Math.round(Y(v)) + 0.5; x.beginPath(); x.moveTo(L, yy); x.lineTo(W - R, yy); x.stroke(); x.fillText((o.yFmt || (a => +a.toFixed(3)))(v), L - 6, yy); }
    x.textAlign = 'center'; x.textBaseline = 'top';
    for (let v = Math.ceil(x0 / xs) * xs; v <= x1 + 1e-9; v += xs) { const xx = X(v); x.fillText((o.xFmt || (a => +a.toFixed(3)))(v), xx, H - B + 6); }
    if (o.zero && y0 < 0 && y1 > 0) { x.strokeStyle = T.muted; x.beginPath(); x.moveTo(L, Y(0) + 0.5); x.lineTo(W - R, Y(0) + 0.5); x.stroke(); }
    x.textAlign = 'left'; x.fillText(o.xLabel || '', L, H - 13); x.textAlign = 'right'; x.fillText(o.xLabel2 || '', W - R, H - 13);
    x.save(); x.translate(10, Tp + ph / 2); x.rotate(-Math.PI / 2); x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(o.yLabel || '', 0, -6); x.restore();
    x.save(); x.beginPath(); x.rect(L, Tp, pw, ph); x.clip();
    for (const s of this.series) {
      x.strokeStyle = s.color; x.lineWidth = 2; x.setLineDash(s.dash ? [5, 4] : []); x.lineJoin = 'round'; x.beginPath();
      let st = false; for (const p of s.pts) { if (!isFinite(p[1])) { st = false; continue; } const a = X(p[0]), b = Y(p[1]); if (!st) { x.moveTo(a, b); st = true; } else x.lineTo(a, b); }
      x.stroke(); x.setLineDash([]);
    }
    for (const m of this.marks) { x.fillStyle = m.color || T.ink; x.strokeStyle = T.panel; x.lineWidth = 2; x.beginPath(); x.arc(X(m.x), Y(m.y), 5, 0, 7); x.fill(); x.stroke(); if (m.label) { x.fillStyle = T.ink; x.textAlign = X(m.x) > W - 120 ? 'right' : 'left'; x.textBaseline = 'bottom'; x.font = '600 11px "JetBrains Mono", monospace'; x.fillText(m.label, X(m.x) + (x.textAlign === 'left' ? 8 : -8), Y(m.y) - 4); } }
    if (this.cursor) { const cx = X(this.cursor[0]), cy = Y(this.cursor[1]); x.fillStyle = T.accent; x.beginPath(); x.arc(cx, cy, 4.5, 0, 7); x.fill(); }
    x.restore();
    // 悬停十字线
    if (this.hx != null && this.hx >= L && this.hx <= W - R && this.series.length) {
      const xv = x0 + (this.hx - L) / pw * (x1 - x0);
      x.strokeStyle = T.muted; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(this.hx + 0.5, Tp); x.lineTo(this.hx + 0.5, Tp + ph); x.stroke(); x.setLineDash([]);
      const rows = [];
      for (const s of this.series) {
        let best = null, bd = Infinity; for (const p of s.pts) { const d = Math.abs(p[0] - xv); if (d < bd && isFinite(p[1])) { bd = d; best = p; } }
        if (best && bd < (x1 - x0) * 0.05) { rows.push(`<div><span style="color:${s.color}">●</span> ${s.name ? s.name + ' ' : ''}${(o.tipFmt || ((p) => fmt(p[1], 2)))(best)}</div>`); x.fillStyle = s.color; x.strokeStyle = T.panel; x.lineWidth = 2; x.beginPath(); x.arc(X(best[0]), Y(best[1]), 4, 0, 7); x.fill(); x.stroke(); }
      }
      if (rows.length) { this.tip.innerHTML = `<div style="color:${T.muted}">${(o.tipX || (v => fmt(v, 2)))(xv)}</div>` + rows.join(''); this.tip.hidden = false; const tw = this.tip.offsetWidth; this.tip.style.left = Math.min(Math.max(0, this.hx + 12), W - tw) + 'px'; this.tip.style.top = Math.max(0, (this.hy || 20) - 50) + 'px'; }
      else this.tip.hidden = true;
    } else this.tip.hidden = true;
  }
}

let profChart, ldChart, cmChart, optChart;
function renderProfile(cursor) {
  const ser = [], leg = [];
  const track = f => f.samples.map(s => [Math.hypot(s.x, s.z), s.y]);
  if (state.flight) { ser.push({ name: '本次', color: T.s1, pts: track(state.flight) }); leg.push(`<span style="--c:${T.s1}">本次</span>`); }
  if (state.prev) { ser.push({ name: '上次', color: T.muted, pts: track(state.prev), dash: true }); leg.push(`<span class="dash" style="--c:${T.muted}">上次</span>`); }
  $('#profLegend').innerHTML = ser.length > 1 ? leg.join('') : '';
  profChart.set(ser, [], cursor);
}
function renderLabCharts() {
  if (!ldChart) return;
  const an = state.an, M = state.model;
  if (!an || !M || M.noWing) { ldChart.set([]); cmChart.set([]); $('#labTrim').textContent = advice(an, M); return; }
  const c = an.curve.filter(p => p.a >= -2);
  const marks = [], mk = [];
  const t = an.trim && !an.trim.bad ? an.trim : null;
  if (t) { marks.push({ x: t.a, y: t.LD, label: `配平 ${fmt(t.a, 1)}°`, color: T.s1 }); mk.push({ x: t.a, y: 0, label: '配平点', color: T.s1 }); }
  ldChart.set([{ name: 'L/D', color: T.s1, pts: c.map(p => [p.a, clamp(p.LD, -2, 12)]) }], marks);
  cmChart.set([{ name: 'Cm', color: T.s1, pts: c.map(p => [p.a, p.Cm]) }], mk);
  $('#labTrim').innerHTML = (t ? `配平攻角 <b class="num">${fmt(t.a, 1)}°</b>，C<sub>L</sub> ${fmt(t.CL, 2)}，升阻比 ${fmt(t.LD, 2)}，配平速度 ${fmt(t.V, 2)} m/s，稳定下沉率 ${fmt(t.sink, 2)} m/s，静稳定裕度 ${fmt(t.SM * 100, 1)}% 平均弦长。` : '') + advice(an, M) +
    ` 涡格法升力线斜率 ${fmt(M.P.kp[[...M.P.gp].indexOf(0)] || 0, 2)} /rad，前缘后掠 ${fmt(M.sweep / D2R, 0)}°。`;
  $('#labLoad').textContent = `当前机型：翼载荷 ${fmt(M.mass * GRAV / M.S, 2)} N/m²，翼面积占整张纸面积的 ${fmt(M.S / ((SHEETS[state.design.sheet] || SHEETS.A4).L * (SHEETS[state.design.sheet] || SHEETS.A4).W * 1e-6) * 100, 0)}%。`;
}

/* ================= 试飞 ================= */
function fly() {
  if (!state.model || state.model.noWing) { $('#flyNote').textContent = '当前机型没有可用的机翼，先在折纸工坊调整。'; return; }
  const env = Object.assign({}, state.env, { seed: state.seed++ });
  const t0 = performance.now();
  const R = ROOMS[state.env.room];
  if (R && state.launch.h > R.H - 0.15) { $('#flyNote').textContent = `出手高度高于${R.name}的层高 ${R.H} m，请降低出手高度。`; return; }
  const fl = simulate(state.model, state.launch, env, { dt: 0.002, tMax: 60, rec: 0.02 });
  const ms = performance.now() - t0;
  if (state.flight) state.prev = state.flight;
  state.flight = fl; state.play.t = 0; state.play.on = true; $('#btnPlay').textContent = '暂停';
  view.setPrev(state.prev);
  $('#r-T').innerHTML = `${fmt(fl.T, 2)}<small>s</small>`;
  $('#r-d').innerHTML = `${fmt(fl.dist, 2)}<small>m</small>`;
  $('#r-h').innerHTML = `${fmt(fl.maxH, 2)}<small>m</small>`;
  $('#r-s').innerHTML = `${fmt(fl.h0 / fl.T, 2)}<small>m/s</small>`;
  $('#r-g').innerHTML = fmt(fl.dist / fl.h0, 1);
  $('#r-e').textContent = fl.reason;
  $('#r-hit').innerHTML = ROOMS[state.env.room] ? `${fl.hits}<small>次</small>` : '<small>室外</small>';
  $('#r-flex').innerHTML = state.env.flex ? `${fmt(fl.maxFlex, 1)}<small>°</small>` : '<small>未开启</small>';
  $('#flyNote').textContent = `计算 ${fl.samples.length} 帧用时 ${fmt(ms, 0)} ms（RK4，步长 2 ms，${state.model.P.n} 个气动面元）` + (state.env.turb > 0 ? `，湍流种子 ${env.seed}` : '') + (state.env.err > 0 ? `，本次制作误差：上反角 左 ${fmt(fl.rest[1], 1)}° 右 ${fmt(fl.rest[0], 1)}°，升降舵 左 ${fmt(fl.rest[3], 1)}° 右 ${fmt(fl.rest[2], 1)}°` : '');
  renderProfile();
}
function sampleAt(fl, t) {
  const s = fl.samples, i = clamp(Math.floor(t / 0.02), 0, s.length - 2), a = s[i], b = s[i + 1] || a;
  const f = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  let qb = b.q; if (a.q[0] * qb[0] + a.q[1] * qb[1] + a.q[2] * qb[2] + a.q[3] * qb[3] < 0) qb = qb.map(v => -v);
  const q = a.q.map((v, k) => v + (qb[k] - v) * f), ql = Math.hypot(...q);
  return { i, h: a.h.map((v, k) => v + (b.h[k] - v) * f), p: [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f], q: q.map(v => v / ql), V: a.V + (b.V - a.V) * f, a: a.a, vel: [(b.x - a.x) / 0.02, (b.y - a.y) / 0.02, (b.z - a.z) / 0.02] };
}
let lastProf = 0;
function tickFly(dt) {
  const fl = state.flight;
  let vel = [1, 0, 0];
  if (fl) {
    if (state.play.on) { state.play.t += dt * state.play.speed; if (state.play.t >= fl.T) { state.play.t = fl.T; state.play.on = false; $('#btnPlay').textContent = '重播'; } }
    const S = sampleAt(fl, state.play.t);
    view.setPose(S.p, S.q, S.h); view.setTrail(fl, S.i + 1); vel = S.vel;
    $('#h-t').textContent = fmt(state.play.t, 2) + ' s'; $('#h-v').textContent = fmt(S.V, 2) + ' m/s'; $('#h-h').textContent = fmt(S.p[1], 2) + ' m';
    $('#h-d').textContent = fmt(Math.hypot(S.p[0], S.p[2]), 2) + ' m'; $('#h-a').textContent = fmt(S.a, 1) + '°';
    if (!scrubbing) $('#scrub').value = Math.round(state.play.t / fl.T * 1000);
    const now = performance.now(); if (now - lastProf > 90) { lastProf = now; renderProfile([Math.hypot(S.p[0], S.p[2]), S.p[1]]); }
  }
  view.frame(vel);
}
let scrubbing = false;

/* ================= 折纸编辑器 ================= */
const fe = { mode: 'idle', a: null, b: null, hover: null, fm: 'valley' };
let foldXf = null;
function foldTransform(canvas, design) {
  const sh = SHEETS[design.sheet] || SHEETS.A4, W = canvas.clientWidth, pad = 14;
  const bx0 = -sh.L / 2 - pad, bx1 = sh.L / 2 + pad, by0 = -sh.W / 2 - pad, by1 = sh.W / 2 + pad;
  const H = Math.min(520, Math.round(W * (by1 - by0) / (bx1 - bx0)));
  const s = Math.min(W / (bx1 - bx0), H / (by1 - by0)), ox = (W - (bx1 - bx0) * s) / 2, oy = (H - (by1 - by0) * s) / 2;
  return { W, H, s, X: x => ox + (x - bx0) * s, Y: y => oy + (by1 - y) * s, ix: px => bx0 + (px - ox) / s, iy: py => by1 - (py - oy) / s };
}
function drawFold(canvas, design, M, opt) {
  opt = opt || {};
  const dpr = Math.min(devicePixelRatio, 2), xf = foldTransform(canvas, design);
  if (!xf.W) return xf;
  canvas.style.height = xf.H + 'px';
  canvas.width = Math.round(xf.W * dpr); canvas.height = Math.round(xf.H * dpr);
  const x = canvas.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, xf.W, xf.H);
  const sh = SHEETS[design.sheet] || SHEETS.A4, facets = M ? M.flat.facets : foldAll(design);
  // 原纸轮廓
  x.strokeStyle = T.line; x.setLineDash([4, 4]); x.lineWidth = 1;
  x.strokeRect(xf.X(-sh.L / 2), xf.Y(sh.W / 2), sh.L * xf.s, sh.W * xf.s); x.setLineDash([]);
  // 中线
  x.strokeStyle = T.muted; x.setLineDash([2, 4]); x.beginPath(); x.moveTo(xf.X(-sh.L / 2 - 10), xf.Y(0)); x.lineTo(xf.X(sh.L / 2 + 10), xf.Y(0)); x.stroke(); x.setLineDash([]);
  const sorted = facets.slice().sort((a, b) => a.layer - b.layer);
  for (const mir of [1, -1]) {
    for (const f of sorted) {
      x.beginPath(); f.pts.forEach((p, i) => { const a = xf.X(p[0]), b = xf.Y(p[1] * mir); i ? x.lineTo(a, b) : x.moveTo(a, b); }); x.closePath();
      x.globalAlpha = mir > 0 ? 0.16 : 0.08; x.fillStyle = T.ink; x.fill();
      x.globalAlpha = mir > 0 ? 0.75 : 0.35; x.strokeStyle = T.ink; x.lineWidth = 1; x.stroke(); x.globalAlpha = 1;
    }
  }
  if (M && !opt.thumb) {
    const F = M.flat;
    x.strokeStyle = T.accent; x.lineWidth = 1.5; x.setLineDash([6, 4]);
    for (const mir of [1, -1]) {
      x.beginPath(); x.moveTo(xf.X(F.A[0]), xf.Y(F.A[1] * mir)); x.lineTo(xf.X(F.Bp[0]), xf.Y(F.Bp[1] * mir)); x.stroke();
      if (F.hasWL) { const a = [F.A[0] + F.dW * F.nF[0], F.A[1] + F.dW * F.nF[1]], b = [F.Bp[0] + F.dW * F.nF[0], F.Bp[1] + F.dW * F.nF[1]]; x.beginPath(); x.moveTo(xf.X(a[0]), xf.Y(a[1] * mir)); x.lineTo(xf.X(b[0]), xf.Y(b[1] * mir)); x.stroke(); }
      if (F.hasEl) { x.beginPath(); x.moveTo(xf.X(F.xh), xf.Y(F.A[1] * mir)); x.lineTo(xf.X(F.xh), xf.Y(F.ymax * mir)); x.stroke(); }
    }
    x.setLineDash([]);
    if (M.clipKg > 0) { x.fillStyle = T.muted; x.fillRect(xf.X(F.clipX) - 5, xf.Y(0) - 3, 10, 6); }
    const cx = xf.X(F.cgX), cy = xf.Y(0);
    x.strokeStyle = T.bad; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, 6, 0, 7); x.stroke(); x.beginPath(); x.moveTo(cx - 9, cy); x.lineTo(cx + 9, cy); x.moveTo(cx, cy - 9); x.lineTo(cx, cy + 9); x.stroke();
    x.fillStyle = T.muted; x.font = '11px "JetBrains Mono", monospace'; x.textAlign = 'left';
    x.fillText('机头 →', xf.X(sh.L / 2) - 46, xf.Y(-sh.W / 2) + 12);
  }
  // 编辑叠加
  if (opt.edit) {
    const e = opt.edit;
    if (e.a && e.b) {
      const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], L = Math.hypot(dx, dy) || 1, k = 1000;
      const p0 = [e.a[0] - dx / L * k, e.a[1] - dy / L * k], p1 = [e.a[0] + dx / L * k, e.a[1] + dy / L * k];
      if (e.hover && e.mode === 'side') {
        const sd = sideOf(e.a, e.b, e.hover), n = lineNormal(e.a, e.b);
        const big = clipPoly([[-1e3, 0], [1e3, 0], [1e3, 1e3], [-1e3, 1e3]], e.a, n, sd);
        x.globalAlpha = 0.18; x.fillStyle = T.accent; x.beginPath(); big.forEach((p, i) => i ? x.lineTo(xf.X(p[0]), xf.Y(p[1])) : x.moveTo(xf.X(p[0]), xf.Y(p[1]))); x.fill(); x.globalAlpha = 1;
      }
      x.save(); x.beginPath(); x.rect(0, 0, xf.W, xf.Y(0)); x.clip();
      x.strokeStyle = T.accent; x.lineWidth = 2; x.setLineDash(fe.fm === 'mountain' ? [8, 3, 2, 3] : [8, 4]); x.beginPath(); x.moveTo(xf.X(p0[0]), xf.Y(p0[1])); x.lineTo(xf.X(p1[0]), xf.Y(p1[1])); x.stroke(); x.setLineDash([]); x.restore();
    }
    for (const p of [e.a, e.b]) if (p) { x.fillStyle = T.accent; x.beginPath(); x.arc(xf.X(p[0]), xf.Y(p[1]), 5, 0, 7); x.fill(); }
    if (e.hover && e.mode !== 'side' && e.mode !== 'idle') { x.strokeStyle = T.accent; x.lineWidth = 1.5; x.beginPath(); x.arc(xf.X(e.hover[0]), xf.Y(e.hover[1]), 7, 0, 7); x.stroke(); x.fillStyle = T.ink; x.font = '11px "JetBrains Mono", monospace'; x.fillText(`(${fmt(e.hover[0], 0)}, ${fmt(e.hover[1], 0)})`, xf.X(e.hover[0]) + 10, xf.Y(e.hover[1]) - 8); }
  }
  return xf;
}
function drawFoldCanvas() { const c = $('#foldc'); if (!c.clientWidth) return; foldXf = drawFold(c, state.design, state.model, { edit: fe }); }
function snapPoint(px, py) {
  const xf = foldXf; let x = xf.ix(px), y = Math.abs(xf.iy(py));
  const facets = state.model ? state.model.flat.facets : foldAll(state.design);
  let best = null, bd = 12 / xf.s;
  const cand = [[x, 0]];
  for (const f of facets) for (let i = 0; i < f.pts.length; i++) {
    const p = f.pts[i], q = f.pts[(i + 1) % f.pts.length]; cand.push(p);
    const ex = q[0] - p[0], ey = q[1] - p[1], l2 = ex * ex + ey * ey; if (l2 > 1e-6) { const t = clamp(((x - p[0]) * ex + (y - p[1]) * ey) / l2, 0, 1); cand.push([p[0] + ex * t, p[1] + ey * t, 'edge']); }
  }
  for (const c of cand) { const d = Math.hypot(c[0] - x, c[1] - y) * (c[2] === 'edge' ? 1.6 : 1); if (d < bd) { bd = d; best = c; } }
  if (best) return [best[0], best[1]];
  return [Math.round(x), Math.round(y)];
}
function foldPointer(e, type) {
  const c = $('#foldc'), r = c.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  if (fe.mode === 'idle' || !foldXf) return;
  if (fe.mode === 'side') { const xf = foldXf; fe.hover = [xf.ix(px), Math.abs(xf.iy(py))]; }
  else fe.hover = snapPoint(px, py);
  if (type === 'down') {
    if (fe.mode === 'p1') { fe.a = fe.hover; fe.mode = 'p2'; setHint('再点第二个点确定折线。'); }
    else if (fe.mode === 'p2') { if (Math.hypot(fe.hover[0] - fe.a[0], fe.hover[1] - fe.a[1]) < 2) return; fe.b = fe.hover; fe.mode = 'side'; setHint('点折线的一侧：这一侧会被翻折过去。'); }
    else if (fe.mode === 'side') {
      const st = { a: fe.a, b: fe.b, side: sideOf(fe.a, fe.b, fe.hover), mode: fe.fm };
      const before = foldAll(state.design), after = applyFold(before, st);
      if (after === before) { setHint('这一侧没有纸可以折，换一侧或重新选折线。'); return; }
      state.design.steps.push(st); markCustom();
      fe.mode = 'idle'; fe.a = fe.b = fe.hover = null; c.classList.remove('editing'); $('#fAdd').textContent = '添加折痕';
      setHint(`已添加第 ${state.design.steps.length} 步。继续添加折痕，或在右侧调整成形参数。`);
      renderSteps(); rebuild(); return;
    }
  }
  drawFoldCanvas();
}
function setHint(t) { $('#fHint').textContent = t; }
function renderSteps() {
  const ul = $('#stepList');
  ul.innerHTML = state.design.steps.map((s, i) => `<li><span class="tag${s.mode === 'mountain' ? ' m' : ''}">${s.mode === 'mountain' ? '山折' : '谷折'}</span><span class="mono">(${fmt(s.a[0], 0)}, ${fmt(s.a[1], 0)}) → (${fmt(s.b[0], 0)}, ${fmt(s.b[1], 0)}) mm</span><button data-del="${i}" aria-label="删除第 ${i + 1} 步">删除</button></li>`).join('') || '<li style="color:var(--muted)">还没有折叠，这是一张平纸。</li>';
  $('#stepCount').textContent = state.design.steps.length + ' 步';
}
function renderFoldStats() {
  const M = state.model, an = state.an;
  $('#foldChip').innerHTML = verdictChip(an, M);
  $('#foldAdvice').textContent = advice(an, M);
  if (!M) { $('#foldKv').innerHTML = ''; return; }
  const t = an.trim && !an.trim.bad ? an.trim : null;
  $('#foldKv').innerHTML = `<dt>质量</dt><dd>${fmt(M.mass * 1e3, 2)} g</dd><dt>翼展</dt><dd>${fmt(M.span * 1000, 0)} mm</dd><dt>翼面积</dt><dd>${fmt(M.S * 1e4, 0)} cm²</dd><dt>展弦比</dt><dd>${fmt(M.AR, 2)}</dd><dt>翼载荷</dt><dd>${fmt(M.mass * GRAV / M.S, 2)} N/m²</dd>` +
    `<dt>重心（距机头）</dt><dd>${fmt(M.flat.xmax - M.flat.cgX, 0)} mm</dd><dt>前缘后掠</dt><dd>${fmt(M.sweep / D2R, 0)}°</dd><dt>折叠前缘占比</dt><dd>${fmt(M.leFolded * 100, 0)}%</dd>` +
    (t ? `<dt>配平攻角</dt><dd>${fmt(t.a, 1)}°</dd><dt>配平升阻比</dt><dd>${fmt(t.LD, 2)}</dd><dt>静稳定裕度</dt><dd>${fmt(t.SM * 100, 1)}%</dd><dt>稳定滑翔下沉</dt><dd>${fmt(t.sink, 2)} m/s</dd>` : '');
}

/* ---------- 滑块定义 ---------- */
const sliders = [];
function buildSliders() {
  const L = state.launch, E = state.env;
  const onL = () => { view.updatePole(); if (!state.flight) view.placeAtLaunch(); $('#cmpLaunch').textContent = launchText(); };
  const ls = $('#launchSl');
  sliders.push(slider(ls, { id: 'V', label: '出手速度', min: 0.5, max: 20, step: 0.1, unit: 'm/s', get: () => L.V, set: v => L.V = v }, onL));
  sliders.push(slider(ls, { id: 'ang', label: '出手仰角', min: -30, max: 85, step: 1, d: 0, unit: '°', get: () => L.angle, set: v => L.angle = v }, onL));
  sliders.push(slider(ls, { id: 'h', label: '出手高度', min: 0.3, max: 5, step: 0.05, d: 2, unit: 'm', get: () => L.h, set: v => L.h = v }, onL));
  sliders.push(slider(ls, { id: 'aoa', label: '机头额外上仰', min: -15, max: 25, step: 1, d: 0, unit: '°', get: () => L.aoa, set: v => L.aoa = v, hint: '出手时机头相对速度方向的角度，即初始攻角' }, onL));
  sliders.push(slider(ls, { id: 'roll', label: '出手滚转', min: -45, max: 45, step: 1, d: 0, unit: '°', get: () => L.roll, set: v => L.roll = v }, onL));
  const es = $('#envSl');
  sliders.push(slider(es, { id: 'wx', label: '顺风 / 逆风', min: -4, max: 4, step: 0.1, unit: 'm/s', get: () => E.windX, set: v => E.windX = v, hint: '正值为顺风，负值为逆风' }));
  sliders.push(slider(es, { id: 'wz', label: '侧风（从左吹向右）', min: -3, max: 3, step: 0.1, unit: 'm/s', get: () => E.windZ, set: v => E.windZ = v }));
  sliders.push(slider(es, { id: 'wy', label: '上升气流', min: -0.5, max: 1.5, step: 0.05, d: 2, unit: 'm/s', get: () => E.windY, set: v => E.windY = v }));
  sliders.push(slider(es, { id: 'tb', label: '湍流强度', min: 0, max: 1.5, step: 0.05, d: 2, unit: 'm/s', get: () => E.turb, set: v => E.turb = v }));

  sliders.push(slider($('#errSl'), { id: 'err', label: '制作误差（标准差）', min: 0, max: 3, step: 0.1, unit: '°', get: () => E.err, set: v => E.err = v, hint: '每次起飞随机生成左右上反角和升降舵角的偏差' }));
  const S = () => state.design.shape, ch = () => { markCustom(); queueRebuild(); };
  const ps = $('#paperSl');
  sliders.push(slider(ps, { id: 'gsm', label: '克重', min: 40, max: 160, step: 5, d: 0, unit: 'g/m²', get: () => state.design.gsm, set: v => state.design.gsm = v, hint: '复印纸 70–80，卡纸 120 以上' }, ch));
  const ss = $('#shapeSl');
  sliders.push(slider(ss, { id: 'hF', label: '机身深度（机头）', min: 1, max: 60, step: 1, d: 0, unit: 'mm', get: () => S().hF, set: v => S().hF = v }, ch));
  sliders.push(slider(ss, { id: 'hR', label: '机身深度（机尾）', min: 1, max: 80, step: 1, d: 0, unit: 'mm', get: () => S().hR, set: v => S().hR = v, hint: '前后深度不同时，机翼会获得安装角' }, ch));
  sliders.push(slider(ss, { id: 'dih', label: '上反角', min: -15, max: 30, step: 1, d: 0, unit: '°', get: () => S().dih, set: v => S().dih = v, hint: '正值翼尖向上，带来横向（滚转）稳定性' }, ch));
  sliders.push(slider(ss, { id: 'spread', label: '机身张开角', min: 0, max: 40, step: 1, d: 0, unit: '°', get: () => S().spread, set: v => S().spread = v }, ch));
  sliders.push(slider(ss, { id: 'eH', label: '升降舵弦长', min: 0, max: 50, step: 1, d: 0, unit: 'mm', get: () => S().eH, set: v => S().eH = v, hint: '从机翼后缘往前量，0 表示不折' }, ch));
  sliders.push(slider(ss, { id: 'eA', label: '升降舵上翘', min: -10, max: 40, step: 1, d: 0, unit: '°', get: () => S().eA, set: v => S().eA = v }, ch));
  sliders.push(slider(ss, { id: 'eD', label: '副翼差动', min: -10, max: 10, step: 0.5, d: 1, unit: '°', get: () => S().eD, set: v => S().eD = v, hint: '正值左侧更上翘，飞机向左转' }, ch));
  sliders.push(slider(ss, { id: 'wlW', label: '翼尖小翼宽度', min: 0, max: 40, step: 1, d: 0, unit: 'mm', get: () => S().wlW, set: v => S().wlW = v }, ch));
  sliders.push(slider(ss, { id: 'wlA', label: '小翼角度', min: -90, max: 90, step: 5, d: 0, unit: '°', get: () => S().wlA, set: v => S().wlA = v, hint: '90° 竖直向上，负值向下' }, ch));
  sliders.push(slider(ss, { id: 'clipM', label: '回形针质量', min: 0, max: 2, step: 0.05, d: 2, unit: 'g', get: () => S().clipM, set: v => S().clipM = v, hint: '小号回形针约 0.4 g，大号约 1 g' }, ch));
  sliders.push(slider(ss, { id: 'clipX', label: '回形针距机头', min: 0, max: 150, step: 1, d: 0, unit: 'mm', get: () => S().clipX, set: v => S().clipX = v }, ch));

  const os = $('#optSl');
  sliders.push(slider(os, { id: 'gens', label: '优化代数', min: 6, max: 40, step: 1, d: 0, unit: '代', get: () => optCfg.gens, set: v => optCfg.gens = v }));
}
function syncAllSliders() { for (const s of sliders) s.set(); $('#sheetSel').value = state.design.sheet; renderSteps(); }
function launchText() { const L = state.launch, E = state.env, R = ROOMS[E.room]; const on = [E.flex && '弹性', E.unsteady && '非定常', E.ground && '地面效应'].filter(Boolean); return `${fmt(L.V, 1)} m/s，仰角 ${fmt(L.angle, 0)}°，高度 ${fmt(L.h, 2)} m，${R ? R.name : '室外'}` + (E.windX || E.windY || E.turb ? '，含风/湍流' : '') + (E.err ? `，制作误差 ${fmt(E.err, 1)}°` : '') + `；物理：${on.length ? on.join('、') : '刚体准定常'}`; }

/* ================= 研究: 对比与优化 ================= */
function runCompare() {
  const rows = [], list = PRESETS.map(p => p).concat(state.saved);
  if (state.designKey.startsWith('c:')) list.push(state.design);
  for (const d of list) {
    const M = buildModel(d); if (!M) continue;
    const an = analyze(M), r = simulate(M, state.launch, Object.assign({}, state.env, { seed: 7 }), { dt: 0.002, tMax: 60, rec: 0.1 });
    const t = an.trim && !an.trim.bad ? an.trim : null;
    rows.push({ name: d.name, T: r.T, dist: r.dist, LD: t ? t.LD : NaN, sink: t ? t.sink : NaN });
  }
  const mx = Math.max(...rows.map(r => r.T));
  rows.sort((a, b) => b.T - a.T);
  $('#cmpT tbody').innerHTML = rows.map((r, i) => `<tr class="${i === 0 ? 'best' : ''}"><td>${r.name}</td><td class="num">${fmt(r.T, 2)}</td><td style="width:30%"><div class="bar" style="width:${(r.T / mx * 100).toFixed(1)}%"></div></td><td class="num">${fmt(r.dist, 1)}</td><td class="num">${fmt(r.LD, 2)}</td><td class="num">${fmt(r.sink, 2)}</td></tr>`).join('');
  $('#cmpLaunch').textContent = launchText();
}
const optCfg = { gens: 16, running: false, stop: false, best: null, hist: [] };
async function runOpt() {
  if (optCfg.running) return;
  optCfg.running = true; optCfg.stop = false; optCfg.hist = [];
  $('#btnOpt').disabled = true; $('#btnOptStop').disabled = false;
  const tune = $('#optSpace').value === 'tune', robust = $('#optRobust').checked;
  const base = cloneDesign(state.design), Lc = Object.assign({}, state.launch), Ec = Object.assign({}, state.env);
  const D = tune ? 9 : 14, N = 16, NE = 4;
  let mu = tune ? encodeShape(base.shape) : new Array(D).fill(0.5), sd = new Array(D).fill(tune ? 0.15 : 0.3);
  const r = rng(Date.now() & 0xffff);
  let best = null, sims = 0;
  if (tune) { const d0 = decodeDesign(mu, base, true), f0 = fitness(d0, Lc, Ec, robust); best = { x: mu.slice(), f: f0.f, d: d0, dist: f0.dist }; sims++; }
  for (let gen = 0; gen < optCfg.gens && !optCfg.stop; gen++) {
    const pop = [];
    if (best) pop.push(best);
    for (let i = pop.length; i < N && !optCfg.stop; i++) {
      const x = mu.map((m, j) => clamp(m + sd[j] * gauss(r), 0, 1));
      const d = decodeDesign(x, base, tune), fr = fitness(d, Lc, Ec, robust); sims++;
      const c = { x, f: fr.f, d, dist: fr.dist }; pop.push(c);
      if (!best || c.f > best.f) best = c;
      $('#optStatus').innerHTML = `<span class="spin"></span> 第 ${gen + 1}/${optCfg.gens} 代 · 已模拟 ${sims} 架 · 目前最佳 ${fmt(best.f, 2)} s`;
      await new Promise(res => setTimeout(res, 0));
    }
    pop.sort((a, b) => b.f - a.f);
    const el = pop.slice(0, NE);
    mu = mu.map((_, j) => el.reduce((s, e) => s + e.x[j], 0) / NE);
    sd = sd.map((s, j) => Math.max(0.025, 0.7 * s + 0.3 * Math.sqrt(el.reduce((a, e) => a + (e.x[j] - mu[j]) ** 2, 0) / NE)));
    optCfg.hist.push({ g: gen + 1, best: best.f, mean: pop.reduce((s, p) => s + p.f, 0) / pop.length });
    optChart.set([{ name: '最佳', color: T.s1, pts: optCfg.hist.map(h => [h.g, h.best]) }, { name: '平均', color: T.s2, pts: optCfg.hist.map(h => [h.g, h.mean]) }]);
    optCfg.best = best; showOptBest(tune);
  }
  $('#optStatus').textContent = `${optCfg.stop ? '已停止' : '完成'}：共模拟 ${sims} 架纸飞机，最佳滞空 ${fmt(best ? best.f : 0, 2)} s。`;
  optCfg.running = false; $('#btnOpt').disabled = false; $('#btnOptStop').disabled = true;
}
function showOptBest(tune) {
  const b = optCfg.best; if (!b) return;
  b.d.name = (tune ? state.design.name.replace(/（.*?）$/, '') + '（优化）' : '优化折法 ' + fmt(b.f, 1) + ' s');
  $('#optBest').hidden = false;
  const M = buildModel(b.d), an = analyze(M), t = an.trim && !an.trim.bad ? an.trim : null, s = b.d.shape;
  const cv = $('#optThumb'); cv.style.height = 'auto'; drawFold(cv, b.d, M, { thumb: false });
  $('#optBestTitle').textContent = `${b.d.name} · ${(SHEETS[b.d.sheet] || SHEETS.A4).label} · ${b.d.steps.length} 步折叠`;
  $('#optKv').innerHTML = `<dt>滞空（优化用快速模型）</dt><dd>${fmt(b.f, 2)} s</dd><dt>距离</dt><dd>${fmt(b.dist, 1)} m</dd><dt>质量</dt><dd>${fmt(M.mass * 1e3, 2)} g</dd><dt>翼载荷</dt><dd>${fmt(M.mass * GRAV / M.S, 2)} N/m²</dd>` +
    (t ? `<dt>配平攻角 / 升阻比</dt><dd>${fmt(t.a, 1)}° / ${fmt(t.LD, 2)}</dd><dt>稳定下沉</dt><dd>${fmt(t.sink, 2)} m/s</dd>` : '') +
    `<dt>机身深度 前/后</dt><dd>${fmt(s.hF, 0)} / ${fmt(s.hR, 0)} mm</dd><dt>上反角</dt><dd>${fmt(s.dih, 0)}°</dd><dt>升降舵</dt><dd>${s.eH > 2 ? fmt(s.eH, 0) + ' mm · ' + fmt(s.eA, 0) + '°' : '无'}</dd><dt>回形针</dt><dd>${s.clipM > 0 ? fmt(s.clipM, 2) + ' g @ ' + fmt(s.clipX, 0) + ' mm' : '无'}</dd>`;
  const cur = state.model, ca = state.an && state.an.trim && !state.an.trim.bad ? state.an.trim : null;
  let ins = '';
  if (cur && t) ins = `与当前机型相比：翼载荷 ${fmt(cur.mass * GRAV / cur.S, 2)} → ${fmt(M.mass * GRAV / M.S, 2)} N/m²` + (ca ? `，稳定下沉率 ${fmt(ca.sink, 2)} → ${fmt(t.sink, 2)} m/s` : '') + '。';
  $('#optInsight').textContent = ins + ' 优化器用较粗的网格和 3 ms 步长以提高速度，载入后用精细模型试飞，数字会有小幅差异。';
}

/* ================= 启动 ================= */
function setTab(name) {
  if (!['fly', 'fold', 'lab', 'model'].includes(name)) name = 'fly';
  for (const s of $$('[data-view]')) s.hidden = s.dataset.view !== name;
  for (const a of $$('.tabs a')) a.setAttribute('aria-current', a.dataset.tab === name ? 'page' : 'false');
  state.tab = name;
  requestAnimationFrame(() => { drawFoldCanvas(); renderLabCharts(); renderProfile(); optChart && optChart.draw(); });
}
function init() {
  fillDesignSel();
  $('#sheetSel').innerHTML = Object.entries(SHEETS).map(([k, s]) => `<option value="${k}">${s.label}（${s.L}×${s.W} mm）</option>`).join('');
  buildSliders(); renderSteps(); $('#sheetSel').value = state.design.sheet;
  profChart = new LineChart($('#profC'), $('#profTip'), { equal: true, xLabel: '水平距离 m', yLabel: '高度 m', yMin: 0, xMin: 0, empty: '还没有飞行记录', tipX: v => '距离 ' + fmt(v, 2) + ' m', tipFmt: p => '高 ' + fmt(p[1], 2) + ' m' });
  ldChart = new LineChart($('#ldC'), $('#ldTip'), { xLabel: '攻角 °', yLabel: 'L/D', zero: true, tipX: v => '攻角 ' + fmt(v, 1) + '°', tipFmt: p => fmt(p[1], 2) });
  cmChart = new LineChart($('#cmC'), $('#cmTip'), { xLabel: '攻角 °', xLabel2: '正值抬头', yLabel: 'Cm', zero: true, tipX: v => '攻角 ' + fmt(v, 1) + '°', tipFmt: p => fmt(p[1], 3) });
  optChart = new LineChart($('#optC'), $('#optTip'), { xLabel: '代', yLabel: '滞空 s', yMin: 0, empty: '点“开始优化”后，这里显示每一代的进展', tipX: v => '第 ' + Math.round(v) + ' 代', tipFmt: p => fmt(p[1], 2) + ' s', xFmt: v => Math.round(v), xInt: true });
  try { view = createMainView(); prev = createPreview(); } catch (e) { $('#vp').insertAdjacentHTML('beforeend', '<p class="hintbar" style="position:absolute;inset:auto 10px 10px">这个浏览器无法启动 WebGL，三维视图不可用；计算和图表仍然可用。</p>'); }
  rebuild();
  $('#cmpLaunch').textContent = launchText();

  $('#designSel').addEventListener('change', e => { loadKey(e.target.value); state.flight = null; state.prev = null; view && view.setPrev(null); view && view.placeAtLaunch(); renderProfile(); });
  $('#fPreset').addEventListener('change', e => { if (e.target.value) loadKey(e.target.value); e.target.value = ''; });
  $('#btnFly').addEventListener('click', fly);
  $('#roomSel').addEventListener('change', e => { state.env.room = e.target.value; view && view.setRoom(); $('#cmpLaunch').textContent = launchText(); });
  for (const [id, k] of [['#phFlex', 'flex'], ['#phUns', 'unsteady'], ['#phGround', 'ground']]) $(id).addEventListener('change', e => { state.env[k] = e.target.checked; $('#cmpLaunch').textContent = launchText(); });
  $('#btnPlay').addEventListener('click', () => { if (!state.flight) return fly(); if (!state.play.on && state.play.t >= state.flight.T) state.play.t = 0; state.play.on = !state.play.on; $('#btnPlay').textContent = state.play.on ? '暂停' : '继续'; });
  $('#scrub').addEventListener('input', e => { if (!state.flight) return; scrubbing = true; state.play.on = false; $('#btnPlay').textContent = '继续'; state.play.t = +e.target.value / 1000 * state.flight.T; });
  $('#scrub').addEventListener('change', () => { scrubbing = false; });
  $('#pspeed').addEventListener('change', e => state.play.speed = +e.target.value);
  $$('#camsw button').forEach(b => b.addEventListener('click', () => { view.cam.mode = b.dataset.cam; view.cam.az = 0; view.cam.dist = b.dataset.cam === 'orbit' ? 1.4 : 1.1; $$('#camsw button').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
  $$('#launchPresets button').forEach(b => b.addEventListener('click', () => { Object.assign(state.launch, LAUNCHES[+b.dataset.lp]); syncAllSliders(); view && view.placeAtLaunch(); $('#cmpLaunch').textContent = launchText(); }));

  const fc = $('#foldc');
  fc.addEventListener('pointermove', e => foldPointer(e, 'move'));
  fc.addEventListener('pointerdown', e => foldPointer(e, 'down'));
  $('#fAdd').addEventListener('click', () => {
    if (fe.mode !== 'idle') { fe.mode = 'idle'; fe.a = fe.b = fe.hover = null; fc.classList.remove('editing'); $('#fAdd').textContent = '添加折痕'; setHint('已取消。'); drawFoldCanvas(); return; }
    fe.mode = 'p1'; fc.classList.add('editing'); $('#fAdd').textContent = '取消'; setHint('点第一个点（靠近顶点和边会自动吸附，坐标单位 mm）。');
  });
  $$('#fMode button').forEach(b => b.addEventListener('click', () => { fe.fm = b.dataset.m; $$('#fMode button').forEach(x => x.setAttribute('aria-pressed', x === b)); drawFoldCanvas(); }));
  $('#fUndo').addEventListener('click', () => { if (state.design.steps.length) { state.design.steps.pop(); markCustom(); renderSteps(); rebuild(); } });
  $('#fClear').addEventListener('click', () => { if (!state.design.steps.length) return; state.design.steps = []; markCustom(); renderSteps(); rebuild(); setHint('已清空，回到平纸。'); });
  $('#stepList').addEventListener('click', e => { const i = e.target.dataset.del; if (i == null) return; state.design.steps.splice(+i, 1); markCustom(); renderSteps(); rebuild(); });
  $('#sheetSel').addEventListener('change', e => { if (e.target.value === state.design.sheet) return; state.design.sheet = e.target.value; state.design.steps = []; markCustom(); renderSteps(); rebuild(); setHint('换了纸张，折叠步骤已清空。'); });
  $('#btnSave').addEventListener('click', () => {
    const name = $('#saveName').value.trim() || ('我的设计 ' + (state.saved.length + 1));
    const d = cloneDesign(state.design); d.name = name; delete d.note;
    state.saved.push(d); const ok = store.set('paperplane.saved.v1', state.saved);
    state.design.name = name; state.designKey = 's:' + (state.saved.length - 1); fillDesignSel();
    $('#saveNote').textContent = ok ? `已保存“${name}”，在机型列表里可以找到。` : '这个浏览器不允许本地存储，设计只在本次打开期间有效。';
  });
  $('#btnToFly').addEventListener('click', () => { location.hash = 'fly'; });
  $('#btnCmp').addEventListener('click', () => { $('#btnCmp').disabled = true; setTimeout(() => { runCompare(); $('#btnCmp').disabled = false; }, 20); });
  $('#btnOpt').addEventListener('click', runOpt);
  $('#btnOptStop').addEventListener('click', () => { optCfg.stop = true; });
  const takeBest = () => { const b = optCfg.best; if (!b) return; state.design = cloneDesign(b.d); state.designKey = 'c:opt'; fillDesignSel(); syncAllSliders(); rebuild(); };
  $('#btnOptFly').addEventListener('click', () => { takeBest(); location.hash = 'fly'; setTimeout(fly, 60); });
  $('#btnOptEdit').addEventListener('click', () => { takeBest(); location.hash = 'fold'; });

  window.addEventListener('hashchange', () => setTab(location.hash.slice(1)));
  setTab(location.hash.slice(1));
  window.addEventListener('resize', () => { drawFoldCanvas(); profChart.draw(); ldChart.draw(); cmChart.draw(); optChart.draw(); });
  const retheme = () => { T = tokens(); view && view.theme(); prev && prev.theme(); drawFoldCanvas(); renderProfile(); renderLabCharts(); optChart.draw(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  let last = performance.now();
  const loop = now => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (view && state.tab === 'fly') tickFly(dt);
    if (prev && state.tab === 'fold') prev.frame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  setTimeout(runCompare, 400);
}
if (typeof THREE === 'undefined') { document.addEventListener('DOMContentLoaded', () => { document.querySelector('main').insertAdjacentHTML('afterbegin', '<p class="hintbar">三维库没有加载成功，请检查网络后刷新。</p>'); }); }
else init();
