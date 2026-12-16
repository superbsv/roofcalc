// ============================================
// Стандартні гнуті аксесуари з каталогу «Тайл» (розділ «Аксесуари») — шаблони доборів.
// Без: заглушок і боковин конька (штамповані), конька універсального (круглого) і фігурного,
// вітрозахисту фігурного, снігозатримувачів «півмісяць» і трубчастих.
// Профіль задається «черепахою»: @кут — початковий напрям (0 — вправо, 90 — вгору),
// число — сторона, мм; L45 / R90 — поворот уліво / вправо на кут; h10 — завальцювання на кінці.
// Ш — ширина заготовки за каталогом (контроль: сума сторін ≤ Ш).
// ============================================
import { FElem, FSeg, Hem, Pt, coreHeads, corePts, joinCore, outerSides, ptsToCore } from './flashing';

export interface TplGroup { group: string; items: Omit<FElem, 'id'>[] }

type Paint = 'out' | 'in';
interface Row { name: string; w: number; len?: number; spec: string; paint?: Paint }

function build(r: Row): Omit<FElem, 'id'> & { catW: number } {
  const tk = r.spec.trim().split(/\s+/);
  let h = 0, x = 0, y = 0;
  const pts: Pt[] = [[0, 0]];
  let hemS = 0, hemE = 0;
  tk.forEach((t, i) => {
    if (t[0] === '@') h = parseFloat(t.slice(1));
    else if (t[0] === 'L') h += parseFloat(t.slice(1));
    else if (t[0] === 'R') h -= parseFloat(t.slice(1));
    else if (t[0] === 'h') { if (pts.length === 1) hemS = parseFloat(t.slice(1)); else hemE = parseFloat(t.slice(1)); }
    else {
      const L = parseFloat(t);
      x += L * Math.cos((h * Math.PI) / 180); y += L * Math.sin((h * Math.PI) / 180);
      pts.push([x, y]);
    }
    void i;
  });
  // фарбований бік: зовнішній (опуклий) бік найдовшої сторони; для жолобів — внутрішній
  const c0 = ptsToCore(pts, null, null);
  const outer = outerSides(c0.segs, corePts(c0), coreHeads(c0), 1);
  let m = 0; c0.segs.forEach((s, i) => { if (s.len > c0.segs[m].len) m = i; });
  const paint = ((r.paint === 'in' ? -1 : 1) * outer[m]) as 1 | -1;
  const hem = (v: number): Hem | null => (v > 0 ? { len: v, dir: (-paint) as 1 | -1 } : null);
  const j = joinCore({ ...c0, hemS: hem(hemS), hemE: hem(hemE) });
  return { name: r.name, segs: j.segs as FSeg[], start: j.start, paint, length: r.len || 2000, qty: 1, catW: r.w };
}

const G = (group: string, rows: Row[]): TplGroup => ({ group, items: rows.map(build) });

// Конек: полиця → сходинка 20 → скат → скат → сходинка → полиця
const ridgeFlat = (n: string, w: number, f: number, s: number): Row =>
  ({ name: n, w, spec: `h10 @30 ${f} L60 20 R65 ${s} R50 ${s} R65 20 L60 ${f} h10` });
const ridgeDeco = (n: string, w: number, s: number): Row =>
  ({ name: n, w, spec: `h10 @30 ${s} L60 20 R90 40 R90 20 L60 ${s} h10` });
const ridgeTri = (n: string, w: number, s: number): Row => ({ name: n, w, spec: `h10 @30 ${s} R60 ${s} h10` });
const gutter = (n: string, w: number, s: number): Row => ({ name: n, w, paint: 'in', spec: `@-90 20 L55 ${s} L70 ${s} L55 20` });
const gutterCap = (n: string, w: number, s: number): Row => ({ name: n, w, paint: 'in', spec: `h10 @-30 ${s} R60 20 L90 40 L90 20 R60 ${s} h10` });
const eave = (n: string, w: number, a: number, b: number): Row => ({ name: n, w, spec: `@-45 ${a} R45 ${b} h10` });
const soffitU = (n: string, w: number, v: number): Row => ({ name: n, w, spec: `@-90 ${v} R90 30 h10` });
const soffitD = (n: string, w: number, v: number): Row => ({ name: n, w, spec: `@-90 ${v} L45 20 h10` });
const snowBig = (n: string, len: number): Row => ({ name: n, w: 310, len, spec: `h10 @0 35 L45 130 R135 90 L90 35 h10` });
const snowSmall = (n: string, len: number): Row => ({ name: n, w: 250, len, spec: `h10 @0 30 L45 100 R135 70 L90 30 h10` });
const cornerOut = (n: string, w: number, s: number): Row => ({ name: n, w, spec: `h10 @0 ${s} R90 ${s} h10` });
const cornerIn = (n: string, w: number, s: number): Row => ({ name: n, w, paint: 'in', spec: `h10 @-90 ${s} L90 ${s} h10` });
const wallCut = (n: string, w: number, v: number, b: number): Row => ({ name: n, w, spec: `@0 10 R90 ${v} L90 ${b} R45 20 h10` });
const wall = (n: string, w: number, v: number, b: number): Row => ({ name: n, w, spec: `@-90 ${v} L90 ${b} R45 20 h10` });
const pZ = (n: string, w: number, a: number, b: number, c: number, len = 2000): Row => ({ name: n, w, len, spec: `@0 ${a} L90 ${b} L90 ${c}` });
const chimney = (n: string, w: number, v: number, s: number, len: number, end = 10): Row => ({ name: n, w, len, spec: `@0 10 R90 ${v} L110 ${s} h${end}` });

export const TILE_TEMPLATES: TplGroup[] = [
  G('Тайл · Коньок', [
    ridgeFlat('Коньок плоский 5/1', 250, 30, 65), ridgeFlat('Коньок плоский 4/1', 310, 30, 95), ridgeFlat('Коньок плоский 3/1', 416, 35, 143),
    ridgeDeco('Коньок декоративний 5/1', 250, 75), ridgeDeco('Коньок декоративний 4/1', 310, 105), ridgeDeco('Коньок декоративний 3/1', 416, 158),
    ridgeTri('Коньок трикутний 5/1', 250, 115), ridgeTri('Коньок трикутний 4/1', 312, 146), ridgeTri('Коньок трикутний 3/1', 410, 195),
    { name: 'Напівконьок плоский 4/1', w: 310, spec: 'h10 @30 30 L60 20 R65 100 R115 120 L45 20 h10' },
  ]),
  G('Тайл · Вітрозахист', [
    { name: 'Вітрозахист 4/1', w: 310, spec: 'h10 @20 25 R20 100 R90 145 L45 20 h10' },
    { name: 'Вітрозахист 5/1', w: 250, spec: 'h10 @20 25 R20 100 R90 90 L45 15 h10' },
    { name: 'Вітрозахист для підшивки 4/1', w: 310, spec: 'h10 @20 25 R20 100 R90 145 R90 20 h10' },
  ]),
  G('Тайл · Захист карниза', [
    eave('Захист карниза 8/1', 156, 66, 80), eave('Захист карниза 7/1', 178, 48, 120), eave('Захист карниза 6/1', 208, 48, 150),
  ]),
  G('Тайл · Планка зашивки', [
    soffitU('Планка зашивки універсальна 5/1', 250, 210), soffitU('Планка зашивки універсальна 6/1', 208, 168), soffitU('Планка зашивки універсальна 7/1', 178, 138),
    soffitD('Планка зашивки з відливом 7/1', 178, 148), soffitD('Планка зашивки з відливом 6/1', 208, 178), soffitD('Планка зашивки з відливом 5/1', 250, 220),
    { name: 'Планка для підшивки 12/1', w: 100, spec: '@180 50 L90 10 L90 30 h10' },
  ]),
  G('Тайл · Жолоб, накладка жолоба', [
    gutter('Жолоб плоский 3/1', 416, 188), gutter('Жолоб плоский 2/1', 624, 292), gutter('Жолоб плоский 1/1', 1250, 605),
    gutterCap('Накладка жолоба 5/1', 250, 75), gutterCap('Накладка жолоба 4/1', 310, 105),
  ]),
  G('Тайл · Стінний захист', [
    wallCut('Стінний захист з зарізом 4/1', 310, 140, 130), wallCut('Стінний захист з зарізом 5/1', 250, 90, 120),
    wall('Стінний захист 4/1', 312, 110, 172), wall('Стінний захист 5/1', 250, 100, 120),
  ]),
  G('Тайл · Закоминева планка, снігозатримувач', [
    chimney('Закоминева планка 3/1 (1,25 м)', 660, 150, 480, 1250, 20),
    snowBig('Снігозатримувач великий 8/1 (1 м)', 1000), snowBig('Снігозатримувач великий 6/1 (1,25 м)', 1250), snowBig('Снігозатримувач великий 4/1 (2 м)', 2000),
    snowSmall('Снігозатримувач малий 10/1 (1 м)', 1000), snowSmall('Снігозатримувач малий 8/1 (1,25 м)', 1250), snowSmall('Снігозатримувач малий 5/1 (2 м)', 2000),
  ]),
  G('Тайл · Кутники', [
    cornerOut('Кутник зовнішній 6/1', 208, 94), cornerOut('Кутник зовнішній 11/1', 110, 45), cornerOut('Кутник зовнішній 15/1', 80, 30),
    cornerIn('Кутник внутрішній 6/1', 208, 94), cornerIn('Кутник внутрішній 11/1', 110, 45), cornerIn('Кутник внутрішній 15/1', 80, 30),
  ]),
  G('Тайл · Для фальц-настилу', [
    { name: 'Стінний захист 4/1 (фальц-настил)', w: 290, spec: 'h10 @0 50 L45 50 R45 70 L90 100 R90 10' },
    { name: 'Захист карниза 5/1 (фальц-настил)', w: 250, spec: 'h10 @90 120 L120 30 R170 90' },
    { name: 'Вітрозахист 4/1 (фальц-настил)', w: 310, spec: 'h10 @45 20 L45 130 R90 100 R90 20 R90 20 h10' },
    { name: 'Жолоб плоский 2/1 (фальц-настил)', w: 566, paint: 'in', spec: '@-90 20 L55 123 L10 30 R10 110 L70 110 R10 30 L10 123 L55 20' },
    { name: 'Планка з\'єднання 14/1', w: 84, spec: '@0 52 L45 10 L45 22' },
    pZ('П-планка 12/1 (2 м)', 100, 50, 20, 30), pZ('П-планка 84/1 (0,28 м)', 100, 50, 20, 30, 280),
    chimney('Закоминева планка 2/1 (фальц-настил)', 500, 130, 350, 2000),
    { name: 'Планка перелому внутрішня 4/1', w: 312, spec: 'h10 @20 120 L40 50 L160 30 R165 102' },
  ]),
  G('Тайл · Для фальцевої покрівлі', [
    { name: 'Стінний захист для фальца 5/1', w: 250, spec: 'h10 @0 50 L45 50 R45 30 L90 100 R90 10' },
    { name: 'Захист карниза для фальца 5/1', w: 250, spec: 'h10 @90 60 R45 20 L45 40 L120 25 R170 95' },
    { name: 'Вітрозахист для фальца 5/1', w: 250, spec: 'h10 @45 20 L45 100 R90 55 R90 30 L90 25 h10' },
    pZ('Планка з\'єднання для фальца 20/1 (2 м)', 62, 30, 10, 20), pZ('Планка з\'єднання для фальца 80/1 (0,48 м)', 62, 30, 10, 20, 480),
    pZ('П-планка для фальца 11/1 (2 м)', 113, 50, 30, 30), pZ('П-планка для фальца 44/1 (0,48 м)', 113, 50, 30, 30, 480),
    chimney('Закоминева планка для фальца 3/1 (1,25 м)', 500, 130, 350, 1250), chimney('Закоминева планка для фальца 2/1 (2 м)', 500, 130, 350, 2000),
  ]),
  G('Тайл · Для блок-хаусу', [
    { name: 'Кут зовнішній 2/1 (блок-хаус)', w: 625, spec: '@90 65 @180 30 @270 30 @90 80 @0 80 @180 30 @270 30 @0 65' },
    { name: 'Зашивка підвіконника 5/1 (блок-хаус)', w: 250, spec: '@-90 20 @0 80 @-90 60 @90 20 @180 30 @-90 40' },
    { name: 'Планка стартова 25/1 (блок-хаус)', w: 50, spec: '@-90 30 L45 10 h10' },
    { name: 'П-планка 10/1 (блок-хаус)', w: 125, spec: '@-90 55 L90 30 L90 30 h10' },
    { name: 'З\'єднувальна планка 3/1 (блок-хаус)', w: 416, spec: '@0 65 @90 30 @180 30 @0 85 @180 30 @-90 30 @0 65' },
    { name: 'Кут внутрішній 2/1 (блок-хаус)', w: 625, paint: 'in', spec: '@-90 65 @0 30 @90 30 @-90 80 @0 80 @180 30 @-90 30 @0 65' },
  ]),
  G('Тайл · Для сайдингу та фасадної панелі', [
    { name: 'Кут внутрішній (тип 1) 4/1', w: 310, paint: 'in', spec: '@-90 40 @0 16 @90 20 @-90 80 @0 80 @180 20 @-90 16 @0 40' },
    { name: 'П-планка 11/1 (сайдинг)', w: 113, spec: '@-90 49 L90 16 L90 30 h10' },
    { name: 'Кут внутрішній (тип 2) 5/1', w: 250, paint: 'in', spec: '@-90 47 @0 16 @90 20 @-45 81 @180 20 @-90 16 @0 47' },
    { name: 'Планка стартова 25/1 (сайдинг)', w: 50, spec: '@-90 30 L45 10 h10' },
    { name: 'Кут зовнішній 4/1 (сайдинг)', w: 310, spec: '@90 40 @180 16 @270 20 @90 80 @0 80 @180 20 @270 16 @0 40' },
    { name: 'З\'єднувальна планка 4/1 (сайдинг)', w: 310, spec: '@0 65 @90 16 @180 30 @0 85 @180 30 @-90 16 @0 65' },
    { name: 'Зашивка підвіконника 5/1 (сайдинг)', w: 250, spec: '@-90 20 @0 80 @-90 60 @90 20 @180 16 @-90 53' },
  ]),
];

/** Перевірка: розгортка шаблону і ширина заготовки за каталогом */
export const tileCheck = () => TILE_TEMPLATES.flatMap(g => g.items.map(t => {
  const s = t.segs.reduce((a, q) => a + (Number(q.len) || 0), 0);
  return { name: t.name, girth: Math.round(s), catW: (t as any).catW as number };
}));
