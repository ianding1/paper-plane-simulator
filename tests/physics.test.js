// 物理核心的回归测试: npm test*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/physics.js');

const near = (v, ref, tol, msg) => assert.ok(Math.abs(v - ref) <= tol, `${msg}: ${v.toFixed(3)}，期望 ${ref} ± ${tol}`);

test('涡格法: 矩形翼升力线斜率与 Helmbold 公式一致', () => {
  for (const [AR, tol] of [[0.7, 0.08], [2, 0.08], [6, 0.25]]) {
    const c = 0.1, b = AR * c, n = 20, st = [];
    for (let i = 0; i < n; i++) { const z0 = -b / 2 + i * b / n; st.push({ z0, z1: z0 + b / n, xle: 0, xte: -c }); }
    const helm = 2 * Math.PI * AR / (2 + Math.sqrt(AR * AR + 4));
    near(P.vlm(st, 5).CLa, helm, tol, `AR ${AR}`);
  }
});

test('质量: 80 g/m² 的 A4 纸为 4.99 g，折叠不改变质量', () => {
  for (const d of P.PRESETS) {
    const M = P.buildModel(d);
    const extra = (d.shape.clipM || 0) * 1e-3;
    near(M.mass - extra, 0.00499, 0.00002, d.name);
  }
});

test('预设机型: 静态分析给出稳定配平 (平纸除外)', () => {
  for (const d of P.PRESETS.filter(p => p.id !== 'flat')) {
    const an = P.analyze(P.buildModel(d));
    assert.ok(['ok', 'stall'].includes(an.verdict), `${d.name}: ${an.verdict}`);
    assert.ok(an.trim.LD > 1.5 && an.trim.LD < 8, `${d.name}: L/D ${an.trim.LD}`);
  }
});

test('飞行结果在合理范围内 (1.8 m 出手, 刚体模型)', () => {
  const cases = { dart: [9, 1.2, 3, 6, 16], nakamura: [6, 2, 4, 6, 14], glider: [5, 3, 6, 8, 18] };
  for (const [id, [V, tMin, tMax, dMin, dMax]] of Object.entries(cases)) {
    const d = P.PRESETS.find(p => p.id === id);
    const r = P.simulate(P.buildModel(d), { V, angle: 0, h: 1.8 }, {});
    assert.equal(r.reason, '着陆', d.name);
    assert.ok(r.T >= tMin && r.T <= tMax, `${d.name} 滞空 ${r.T.toFixed(2)} s`);
    assert.ok(r.dist >= dMin && r.dist <= dMax, `${d.name} 距离 ${r.dist.toFixed(1)} m`);
  }
});

test('全部物理选项开启后数值稳定, 且结果与刚体模型接近', () => {
  for (const d of P.PRESETS.slice(0, 3)) {
    const M = P.buildModel(d), L = { V: 6, angle: 0, h: 1.8 };
    const a = P.simulate(M, L, {}), b = P.simulate(M, L, { flex: true, unsteady: true, ground: true, err: 1, seed: 5 });
    assert.equal(b.reason, '着陆', d.name);
    assert.ok(Math.abs(b.T - a.T) / a.T < 0.25, `${d.name}: ${a.T.toFixed(2)} → ${b.T.toFixed(2)} s`);
  }
});

test('室内场地: 高抛撞天花板不发散, 且不会穿出房间', () => {
  const M = P.buildModel(P.PRESETS[1]);
  for (const room of ['living', 'class']) {
    const R = P.ROOMS[room];
    const r = P.simulate(M, { V: 14, angle: 65, h: 2 }, { flex: true, unsteady: true, ground: true, room });
    assert.equal(r.reason, '着陆', room);
    assert.ok(r.hits > 0, `${room} 应撞到天花板`);
    assert.ok(r.maxH <= R.H + 0.05, `${room} 最高 ${r.maxH.toFixed(2)} m`);
  }
});

test('平纸会翻滚, 不能稳定滑翔', () => {
  const M = P.buildModel(P.PRESETS.find(p => p.id === 'flat'));
  assert.notEqual(P.analyze(M).verdict, 'ok');
  const r = P.simulate(M, { V: 6, angle: 0, h: 1.8 }, {});
  assert.ok(r.samples.some(s => Math.abs(s.a) > 90), '攻角应超过 90°');
});

test('仿真之后几何复原, 不影响后续静态分析', () => {
  const M = P.buildModel(P.PRESETS[2]);
  const before = P.analyze(M).trim.a;
  P.simulate(M, { V: 10, angle: 0, h: 1.8 }, { flex: true, err: 2, seed: 9 });
  near(P.analyze(M).trim.a, before, 1e-9, '配平攻角');
});
