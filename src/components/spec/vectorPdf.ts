// ============================================
// Векторний PDF специфікації: браузер уже розклав сторінку — беремо координати кожного слова, рамки, заливки
// і картинки та малюємо їх у PDF справжнім текстом (шрифт Inter вбудовується). Текст чіткий за будь-якого
// збільшення, не обрізається і виділяється/шукається. Креслення (SVG) і символи, яких немає в шрифті,
// вставляються картинкою високої роздільності.
// ============================================
import type { jsPDF as JsPDF } from 'jspdf';

const FONTS: [string, string][] = [['Inter-Regular.ttf', 'Inter'], ['Inter-SemiBold.ttf', 'InterSB'], ['Inter-Bold.ttf', 'InterB']];
let fontCache: Promise<[string, string, string][]> | null = null;

const b64 = (buf: ArrayBuffer) => {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u.subarray(i, i + 0x8000)));
  return btoa(s);
};
function loadFonts() {
  if (!fontCache) {
    const base = (process.env.PUBLIC_URL || '') + '/fonts/';
    fontCache = Promise.all(FONTS.map(async ([f, id]) => {
      const r = await fetch(base + f);
      if (!r.ok) throw new Error('font ' + f);
      return [f, id, b64(await r.arrayBuffer())] as [string, string, string];
    }));
    fontCache.catch(() => { fontCache = null; });
  }
  return fontCache;
}

// символи, які є у вбудованому шрифті (решта — картинкою)
const OK_CHAR = /^[ -~ -ſЀ-ԯ -⁯№™←-↔−≈≠≤≥∞✓✕⌀]*$/;
const ASC = 1984 / 2048, DESC = 494 / 2048;   // метрики Inter (hhea)

const rgb = (c: string): [number, number, number, number] | null => {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
};

const toDataUrl = (blob: Blob) => new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.onerror = rej; fr.readAsDataURL(blob); });
const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

/** картинка → PNG/JPEG data URL, придатний для jsPDF (SVG і чужі формати — через canvas) */
async function imgData(im: HTMLImageElement, wPx: number, hPx: number): Promise<{ url: string; fmt: string } | null> {
  let src = im.currentSrc || im.src;
  if (!src) return null;
  if (/^data:image\/(png|jpe?g);/i.test(src)) return { url: src, fmt: /png/i.test(src) ? 'PNG' : 'JPEG' };
  try {
    if (!src.startsWith('data:')) src = await toDataUrl(await (await fetch(src)).blob());
    if (/^data:image\/(png|jpe?g);/i.test(src)) return { url: src, fmt: /png/i.test(src) ? 'PNG' : 'JPEG' };
    const i = await loadImg(src);
    const cv = document.createElement('canvas');
    const s = Math.max(1, Math.min(6, 2400 / Math.max(1, wPx)));
    cv.width = Math.max(1, Math.round(wPx * s)); cv.height = Math.max(1, Math.round(hPx * s));
    cv.getContext('2d')!.drawImage(i, 0, 0, cv.width, cv.height);
    return { url: cv.toDataURL('image/png'), fmt: 'PNG' };
  } catch { return null; }
}

// SVG → PNG: обчислені стилі (класи, змінні CSS) переносимо в атрибути, інакше в окремій картинці вони губляться
const SVG_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
  'opacity', 'font-size', 'font-family', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility', 'display'];
async function svgPng(svg: SVGSVGElement, w: number, h: number, scale: number): Promise<string> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...Array.from(svg.querySelectorAll('*'))], dst = [copy, ...Array.from(copy.querySelectorAll('*'))];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el), d = dst[i] as SVGElement;
    d.setAttribute('style', SVG_PROPS.map(p => `${p}:${cs.getPropertyValue(p)}`).join(';'));
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(w)); copy.setAttribute('height', String(h));
  const img = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/png');
}

type Op =
  | { k: 'rect'; x: number; y: number; w: number; h: number; c: [number, number, number] }
  | { k: 'text'; x: number; y: number; w: number; h: number; s: string; fs: number; wt: number; c: [number, number, number]; ls: number; fam: string }
  | { k: 'img'; x: number; y: number; w: number; h: number; url: string; fmt: string };

/**
 * clone — уже вставлена в документ копія специфікації шириною W px; pages — межі сторінок у CSS-пікселях від її верху.
 * Повертає jsPDF зі сторінками A4.
 */
export async function vectorPdf(clone: HTMLElement, W: number, pages: [number, number][], margin: number): Promise<JsPDF> {
  const [{ jsPDF }, fonts] = await Promise.all([import('jspdf'), loadFonts()]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  fonts.forEach(([f, id, data]) => { pdf.addFileToVFS(f, data); pdf.addFont(f, id, 'normal'); });
  const pw = pdf.internal.pageSize.getWidth();
  const k = (pw - margin * 2) / W;               // мм на CSS-піксель
  const o = clone.getBoundingClientRect();
  const ops: Op[] = [];
  const skip = (el: Element) => { const cs = getComputedStyle(el); return cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0; };

  // 1. Заливки і рамки
  const els = [clone, ...Array.from(clone.querySelectorAll('*'))] as HTMLElement[];
  for (const el of els) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    if (skip(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const cs = getComputedStyle(el);
    const x = r.left - o.left, y = r.top - o.top;
    const bg = rgb(cs.backgroundColor);
    if (bg && bg[3] > 0.05 && !(bg[0] > 250 && bg[1] > 250 && bg[2] > 250)) ops.push({ k: 'rect', x, y, w: r.width, h: r.height, c: [bg[0], bg[1], bg[2]] });
    (['Top', 'Right', 'Bottom', 'Left'] as const).forEach(side => {
      const bw = parseFloat((cs as any)[`border${side}Width`]) || 0;
      const st = (cs as any)[`border${side}Style`];
      const c = rgb((cs as any)[`border${side}Color`]);
      if (bw <= 0 || st === 'none' || st === 'hidden' || !c || c[3] < 0.05) return;
      const col: [number, number, number] = [c[0], c[1], c[2]];
      if (side === 'Top') ops.push({ k: 'rect', x, y, w: r.width, h: bw, c: col });
      if (side === 'Bottom') ops.push({ k: 'rect', x, y: y + r.height - bw, w: r.width, h: bw, c: col });
      if (side === 'Left') ops.push({ k: 'rect', x, y, w: bw, h: r.height, c: col });
      if (side === 'Right') ops.push({ k: 'rect', x: x + r.width - bw, y, w: bw, h: r.height, c: col });
    });
  }

  // 2. Картинки
  for (const im of Array.from(clone.querySelectorAll('img'))) {
    if (skip(im)) continue;
    const r = im.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || !im.naturalWidth) continue;
    // object-fit: contain — фактичний розмір у рамці елемента
    let w = r.width, h = r.height, x = r.left - o.left, y = r.top - o.top;
    if (getComputedStyle(im).objectFit === 'contain') {
      const s = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
      w = im.naturalWidth * s; h = im.naturalHeight * s; x += (r.width - w) / 2; y += (r.height - h) / 2;
    }
    const d = await imgData(im, w, h);
    if (d) ops.push({ k: 'img', x, y, w, h, url: d.url, fmt: d.fmt });
  }

  // 3. Креслення SVG (добори) — картинкою 5× через html2canvas (стилі і шрифти вже враховані)
  for (const svg of Array.from(clone.querySelectorAll('svg'))) {
    if (svg.parentElement?.closest('svg') || skip(svg)) continue;
    const r = svg.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    try {
      const url = await svgPng(svg, r.width, r.height, 5);
      ops.push({ k: 'img', x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, url, fmt: 'PNG' });
    } catch { /* креслення пропускаємо, решта PDF буде */ }
  }

  // 4. Текст — кожне слово на своєму місці
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const par = n.parentElement;
    if (!par || par.closest('svg, script, style') || !n.data.trim()) continue;
    if (skip(par)) continue;
    const cs = getComputedStyle(par);
    const fs = parseFloat(cs.fontSize) || 12;
    const wt = parseInt(cs.fontWeight, 10) || 400;
    const col = rgb(cs.color) || [0, 0, 0, 1];
    const ls = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
    const tt = cs.textTransform;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(n.data))) {
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const rects = Array.from(range.getClientRects()).filter(q => q.width > 0);
      if (!rects.length) continue;
      let word = m[0];
      if (tt === 'uppercase') word = word.toLocaleUpperCase();
      else if (tt === 'lowercase') word = word.toLocaleLowerCase();
      else if (tt === 'capitalize' && (m.index === 0 || /\s/.test(n.data[m.index - 1]))) word = word.charAt(0).toLocaleUpperCase() + word.slice(1);
      const pieces = rects.length === 1 ? [[word, rects[0]] as [string, DOMRect]] : null;
      if (pieces) {
        const q = pieces[0][1];
        ops.push({ k: 'text', x: q.left - o.left, y: q.top - o.top, w: q.width, h: q.height, s: word, fs, wt, c: [col[0], col[1], col[2]], ls, fam: cs.fontFamily });
      } else {
        // слово розірване переносом — по літерах
        for (let i = 0; i < m[0].length; i++) {
          range.setStart(n, m.index + i); range.setEnd(n, m.index + i + 1);
          const q = range.getClientRects()[0];
          if (!q || !q.width) continue;
          ops.push({ k: 'text', x: q.left - o.left, y: q.top - o.top, w: q.width, h: q.height, s: word[i] || m[0][i], fs, wt, c: [col[0], col[1], col[2]], ls, fam: cs.fontFamily });
        }
      }
    }
  }
  range.detach();

  // 5. Розкладка по сторінках
  const pageOf = (y: number) => { for (let i = 0; i < pages.length; i++) if (y < pages[i][1]) return i; return pages.length - 1; };
  for (let p = 0; p < pages.length; p++) {
    if (p) pdf.addPage();
    const [y0, y1] = pages[p];
    const Y = (y: number) => margin + (y - y0) * k, X = (x: number) => margin + x * k;
    // заливки й рамки — частина, що потрапляє на сторінку
    for (const op of ops) {
      if (op.k !== 'rect') continue;
      const a = Math.max(op.y, y0), b = Math.min(op.y + op.h, y1);
      if (b - a <= 0.01) continue;
      pdf.setFillColor(op.c[0], op.c[1], op.c[2]);
      pdf.rect(X(op.x), Y(a), Math.max(op.w * k, 0.05), Math.max((b - a) * k, 0.05), 'F');
    }
    for (const op of ops) {
      if (op.k !== 'img' || pageOf(op.y + op.h / 2) !== p) continue;
      try { pdf.addImage(op.url, op.fmt, X(op.x), Y(op.y), op.w * k, op.h * k, undefined, 'FAST'); } catch { /* пропускаємо пошкоджену */ }
    }
    for (const op of ops) {
      if (op.k !== 'text' || pageOf(op.y + op.h / 2) !== p) continue;
      if (!OK_CHAR.test(op.s)) {
        // символ поза шрифтом (☎, 🌐 …) — картинкою з тим самим шрифтом браузера
        const s = 6, cv = document.createElement('canvas');
        cv.width = Math.ceil(op.w * s) + 2; cv.height = Math.ceil(op.h * s) + 2;
        const cx = cv.getContext('2d')!;
        cx.font = `${op.wt} ${op.fs * s}px ${op.fam}`; cx.fillStyle = `rgb(${op.c.join(',')})`; cx.textBaseline = 'middle';
        cx.fillText(op.s, 0, cv.height / 2);
        pdf.addImage(cv.toDataURL('image/png'), 'PNG', X(op.x), Y(op.y), cv.width / s * k, cv.height / s * k, undefined, 'FAST');
        continue;
      }
      pdf.setFont(op.wt >= 650 ? 'InterB' : op.wt >= 550 ? 'InterSB' : 'Inter', 'normal');
      const pt = op.fs * k / 0.3527778;
      pdf.setFontSize(pt);
      pdf.setTextColor(op.c[0], op.c[1], op.c[2]);
      const cs = op.ls * k;
      const natural = pdf.getTextWidth(op.s) + cs * op.s.length;
      let hs = natural > 0 ? (op.w * k) / natural : 1;
      if (!(hs > 0.8 && hs < 1.25)) hs = 1;
      const base = op.y + (op.h - (ASC + DESC) * op.fs) / 2 + ASC * op.fs;   // базова лінія в межах рядка
      // Tc і Tz у PDF «залипають» між словами — задаємо щоразу явно
      pdf.text(op.s, X(op.x), Y(base), { charSpace: cs, horizontalScale: hs } as any);
    }
  }
  return pdf;
}
