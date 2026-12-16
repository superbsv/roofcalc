// ============================================
// Оформлення креслення добору за правилами робочих креслень:
// • розмір сторони — розмірна лінія паралельно стороні із зовнішнього боку, виносні лінії, стрілки,
//   число над розмірною лінією посередині; короткий розмір — стрілки зовні, число за стрілкою;
//   якщо місця нема — розмір цілком (лінія + число) відсувається далі від креслення, число НІКОЛИ не відривається від своєї лінії;
// • кут — дуга всередині загину і число біля дуги; при тісноті дуга збільшується;
// • завальцювання і RAL — виноски зі стрілкою й полицею, число / напис над полицею.
// Перевірка перетинів — справжня геометрія (повернуті прямокутники підписів, відрізки).
// ============================================
import React from 'react';
import { Pt, textBox } from './flashing';

type Seg = [Pt, Pt];
type Poly = Pt[];

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt, k = 1): Pt => [a[0] + b[0] * k, a[1] + b[1] * k];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const segHit = (p1: Pt, p2: Pt, q1: Pt, q2: Pt) => {
  const r = sub(p2, p1), s = sub(q2, q1), d = cross(r, s);
  if (Math.abs(d) < 1e-9) return false;
  const t = cross(sub(q1, p1), s) / d, u = cross(sub(q1, p1), r) / d;
  return t > 0 && t < 1 && u > 0 && u < 1;
};
const inPoly = (P: Poly, p: Pt) => {
  let sg = 0;
  for (let i = 0; i < P.length; i++) {
    const c = cross(sub(P[(i + 1) % P.length], P[i]), sub(p, P[i]));
    if (Math.abs(c) < 1e-9) continue;
    const s = Math.sign(c);
    if (!sg) sg = s; else if (s !== sg) return false;
  }
  return true;
};
const edges = (P: Poly): Seg[] => P.map((p, i) => [p, P[(i + 1) % P.length]] as Seg);
const polySeg = (P: Poly, s: Seg) => inPoly(P, s[0]) || inPoly(P, s[1]) || edges(P).some(e => segHit(e[0], e[1], s[0], s[1]));
const polyPoly = (P: Poly, Q: Poly) => inPoly(P, Q[0]) || inPoly(Q, P[0]) || edges(P).some(e => edges(Q).some(f => segHit(e[0], e[1], f[0], f[1])));
/** Прямокутник підпису (центр, розмір, поворот у градусах), з відступом pad */
const rect = (c: Pt, w: number, h: number, rot: number, pad = 2): Poly => {
  const a = (rot * Math.PI) / 180, u: Pt = [Math.cos(a), Math.sin(a)], v: Pt = [-u[1], u[0]];
  const hw = w / 2 + pad, hh = h / 2 + pad;
  return [add(add(c, u, -hw), v, -hh), add(add(c, u, hw), v, -hh), add(add(c, u, hw), v, hh), add(add(c, u, -hw), v, hh)];
};

export interface DimSide { key: string; A: Pt; B: Pt; n: Pt; text: string; cls: string }
export interface DimAngle { key: string; at: Pt; u1: Pt; u2: Pt; text: string }   // u1 — від вершини вздовж попередньої сторони, u2 — вздовж наступної
export interface Callout { key: string; tip: Pt; dir: Pt; text: string; cls: string; fs: number }

export function layoutDims(o: {
  W: number; H: number; profile: Seg[]; points: Pt[]; fs: number;
  sides: DimSide[]; angles: DimAngle[]; callouts: Callout[];
}): React.ReactElement[] {
  const { W, H, fs } = o;
  const segs: Seg[] = [];      // розмірні / виносні лінії, виноски
  const polys: Poly[] = o.points.map(p => rect(p, 7, 7, 0, 0));   // вершини і поставлені підписи
  const out: React.ReactElement[] = [];
  const off = (P: Poly) => P.some(p => p[0] < 1 || p[1] < 1 || p[0] > W - 1 || p[1] > H - 1);
  const costText = (P: Poly) =>
    (off(P) ? 1000 : 0) + 100 * (o.profile.filter(s => polySeg(P, s)).length + segs.filter(s => polySeg(P, s)).length + polys.filter(q => polyPoly(P, q)).length);
  const costLine = (s: Seg, wProf: number) =>
    100 * polys.filter(q => polySeg(q, s)).length + wProf * o.profile.filter(p => segHit(s[0], s[1], p[0], p[1])).length + 4 * segs.filter(p => segHit(s[0], s[1], p[0], p[1])).length;
  const arrow = (tip: Pt, d: Pt, k: string) => {   // d — від вістря назад
    const a = 6, b = 1.7;
    return <path key={k} d={`M${tip[0]},${tip[1]} L${tip[0] + d[0] * a - d[1] * b},${tip[1] + d[1] * a + d[0] * b} L${tip[0] + d[0] * a + d[1] * b},${tip[1] + d[1] * a - d[0] * b} Z`} className="fd-arw" />;
  };

  // ---- розміри сторін: спочатку короткі (їм потрібне місце біля креслення) ----
  [...o.sides].sort((a, b) => Math.hypot(...sub(a.B, a.A)) - Math.hypot(...sub(b.B, b.A))).forEach(d => {
    const L = Math.hypot(...sub(d.B, d.A)); if (L < 1) return;
    const u: Pt = [(d.B[0] - d.A[0]) / L, (d.B[1] - d.A[1]) / L];
    let rot = (Math.atan2(u[1], u[0]) * 180) / Math.PI; if (rot > 90.01) rot -= 180; if (rot <= -90.01) rot += 180;
    const tb = textBox(d.text, fs);
    const short = L < tb.w + 16;
    // текст — з того боку розмірної лінії, що далі від креслення
    let best: { c: number; dl: number; tc: Pt; end: 1 | -1 } | null = null;
    for (const dl of [12, 20, 28, 37, 47, 58, 70]) {
      for (const end of (short ? [1, -1] : [1]) as (1 | -1)[]) {
        const A2 = add(d.A, d.n, dl), B2 = add(d.B, d.n, dl);
        const mid = short ? (end > 0 ? add(B2, u, 9 + tb.w / 2) : add(A2, u, -(9 + tb.w / 2))) : [(A2[0] + B2[0]) / 2, (A2[1] + B2[1]) / 2] as Pt;
        const tc = add(mid, d.n, fs / 2 + 2);
        const P = rect(tc, tb.w, tb.h, rot);
        const line: Seg = short ? (end > 0 ? [add(A2, u, -9), add(B2, u, 9 + tb.w + 2)] : [add(A2, u, -(9 + tb.w + 2)), add(B2, u, 9)]) : [A2, B2];
        const ext: Seg[] = [[add(d.A, d.n, 2), add(A2, d.n, 3)], [add(d.B, d.n, 2), add(B2, d.n, 3)]];
        const c = costText(P) + costLine(line, 30) + ext.reduce((a, s) => a + 100 * polys.filter(q => polySeg(q, s)).length, 0) + dl * 0.2;
        if (!best || c < best.c) best = { c, dl, tc, end };
      }
      if (best && best.c < 50) break;
    }
    const { dl, tc, end } = best!;
    const A2 = add(d.A, d.n, dl), B2 = add(d.B, d.n, dl);
    const line: Seg = short ? (end > 0 ? [add(A2, u, -9), add(B2, u, 9 + tb.w + 2)] : [add(A2, u, -(9 + tb.w + 2)), add(B2, u, 9)]) : [A2, B2];
    const e1: Seg = [add(d.A, d.n, 2), add(A2, d.n, 3)], e2: Seg = [add(d.B, d.n, 2), add(B2, d.n, 3)];
    segs.push(line, e1, e2); polys.push(rect(tc, tb.w, tb.h, rot));
    out.push(<g key={d.key} style={{ pointerEvents: 'none' }}>
      <line x1={e1[0][0]} y1={e1[0][1]} x2={e1[1][0]} y2={e1[1][1]} className="fd-dl" />
      <line x1={e2[0][0]} y1={e2[0][1]} x2={e2[1][0]} y2={e2[1][1]} className="fd-dl" />
      <line x1={line[0][0]} y1={line[0][1]} x2={line[1][0]} y2={line[1][1]} className="fd-dl" />
      {short ? <>{arrow(A2, [-u[0], -u[1]], 'a')}{arrow(B2, u, 'b')}</> : <>{arrow(A2, u, 'a')}{arrow(B2, [-u[0], -u[1]], 'b')}</>}
      <text x={tc[0]} y={tc[1]} className={d.cls} textAnchor="middle" dominantBaseline="central" transform={`rotate(${rot} ${tc[0]} ${tc[1]})`}>{d.text}</text>
    </g>);
  });

  // ---- виноски: завальцювання, RAL ----
  const callout = (c: Callout) => {
    const tb = textBox(c.text, c.fs), tw = tb.w + 6;
    const base = Math.atan2(c.dir[1], c.dir[0]);
    let best: { cost: number; Q: Pt; sx: number; tc: Pt } | null = null;
    for (const dd of [24, 34, 46, 60, 76]) for (const da of [0, 25, -25, 50, -50, 80, -80, 120, -120]) {
      const a = base + (da * Math.PI) / 180, Q = add(c.tip, [Math.cos(a), Math.sin(a)], dd);
      const sx = Math.cos(a) >= 0 ? 1 : -1;
      const tc: Pt = [Q[0] + (sx * tw) / 2, Q[1] - c.fs / 2 - 2];
      const P = rect(tc, tb.w, tb.h, 0);
      const lead: Seg = [add(c.tip, sub(Q, c.tip), 0.12), Q], shelf: Seg = [Q, [Q[0] + sx * tw, Q[1]]];
      const cost = costText(P) + costLine(lead, 25) + costLine(shelf, 25) + dd * 0.3 + Math.abs(da) * 0.05;
      if (!best || cost < best.cost) best = { cost, Q, sx, tc };
    }
    const { Q, sx, tc } = best!;
    const v = sub(Q, c.tip), vl = Math.hypot(...v) || 1;
    segs.push([c.tip, Q], [Q, [Q[0] + sx * tw, Q[1]]]); polys.push(rect(tc, tb.w, tb.h, 0));
    out.push(<g key={c.key} style={{ pointerEvents: 'none' }}>
      <line x1={c.tip[0]} y1={c.tip[1]} x2={Q[0]} y2={Q[1]} className="fd-dl" />
      <line x1={Q[0]} y1={Q[1]} x2={Q[0] + sx * tw} y2={Q[1]} className="fd-dl" />
      {arrow(c.tip, [v[0] / vl, v[1] / vl], 'h')}
      <text x={tc[0]} y={tc[1]} className={c.cls} textAnchor="middle" dominantBaseline="central" data-no-i18n>{c.text}</text>
    </g>);
  };
  o.callouts.filter(c => c.key !== 'ral').forEach(callout);

  // ---- кути: дуга всередині загину, число біля дуги ----
  o.angles.forEach(g => {
    let bx = g.u1[0] + g.u2[0], by = g.u1[1] + g.u2[1];
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) { bx = -g.u1[1]; by = g.u1[0]; } else { bx /= bl; by /= bl; }
    const tb = textBox(g.text, fs - 1), tr = Math.hypot(tb.w / 2, tb.h / 2);
    // дуга завжди мала; при тісноті відсувається лише число — по бісектрисі, а також трохи вбік
    const r = 9;
    let best: { c: number; tc: Pt } | null = null;
    for (const dd of [4, 9, 15, 22, 30, 40]) for (const sd of [0, 8, -8, 16, -16]) {
      const tc = add(add(g.at, [bx, by], r + tr + dd), [-by, bx], sd);
      const c = costText(rect(tc, tb.w, tb.h, 0, 1)) + dd * 0.4 + Math.abs(sd) * 0.5;
      if (!best || c < best.c) best = { c, tc };
    }
    const { tc } = best!;
    polys.push(rect(tc, tb.w, tb.h, 0, 1));
    const p1 = add(g.at, g.u1, r), p2 = add(g.at, g.u2, r);
    const sweep = cross(g.u1, g.u2) > 0 ? 1 : 0;
    out.push(<g key={g.key} style={{ pointerEvents: 'none' }}>
      <path d={`M${p1[0]},${p1[1]} A${r},${r} 0 0 ${sweep} ${p2[0]},${p2[1]}`} className="fd-dl fd-arc" />
      <text x={tc[0]} y={tc[1]} className="fd-ang" textAnchor="middle" dominantBaseline="central">{g.text}</text>
    </g>);
  });

  o.callouts.filter(c => c.key === 'ral').forEach(callout);
  return out;
}
