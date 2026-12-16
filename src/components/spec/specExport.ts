// ============================================
// Специфікація → PDF і Excel рівно в тому вигляді, як її видно на екрані після розрахунку
// (з урахуванням вибраної мови інтерфейсу).
// ============================================
import { t } from '../../i18n/i18n';

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'specification';

/** PDF: сторінки A4, розриви — між рядками таблиць і блоками (рядки не розрізаються) */
export async function specToPdf(paper: HTMLElement, name: string, asBlob = false): Promise<Blob | void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const W = 900;
  const clone = paper.cloneNode(true) as HTMLElement;
  Object.assign(clone.style, { width: W + 'px', maxWidth: W + 'px', boxShadow: 'none', border: '0', borderRadius: '0', margin: '0', position: 'fixed', left: '-10000px', top: '0' });
  document.body.appendChild(clone);
  try {
    // елементи, яких немає в PDF (кнопки, підказки), прибираємо одразу — інакше html2canvas викине їх уже після
    // замірів, усе нижче зсунеться вгору і розриви сторінок потраплять не туди
    clone.querySelectorAll('[data-html2canvas-ignore], .no-print').forEach(el => el.remove());
    // схеми скатів і логотип — картинки: чекаємо, поки завантажаться, інакше висоти блоків ще нульові
    // і розрив сторінки потрапляє посеред схеми
    await Promise.all(Array.from(clone.querySelectorAll('img')).map(im => im.complete && im.naturalHeight ? null
      : new Promise(r => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); setTimeout(r, 3000); })));
    const top0 = clone.getBoundingClientRect().top;
    const cuts = new Set<number>();
    // можна різати під рядком таблиці / блоком; під заголовком розділу — ні (заголовок переноситься разом із блоком)
    clone.querySelectorAll('tr, .kp-paper > *, .kp-lens > *, .kp-paper-line').forEach(el => {
      if (el.matches('h2, h3, .kp-scheme-h, .kp-keep')) return;
      cuts.add(Math.round(el.getBoundingClientRect().bottom - top0));
    });
    // Якість: кожна сторінка знімається окремо в 4× (≈480 dpi на A4) і вставляється без втрат (PNG),
    // а не одним великим JPEG — шрифт і лінії креслень чіткі, а полотно не впирається в ліміти браузера (iOS)
    const scale = 4;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), margin = 10;
    const mmPerPx = (pw - margin * 2) / W;                               // мм на CSS-піксель
    const pageH = Math.floor((ph - margin * 2) / mmPerPx);               // висота сторінки в CSS-пікселях
    const sorted = Array.from(cuts).filter(y => y > 0).sort((a, b) => a - b);
    const total = Math.ceil(clone.scrollHeight);
    const pages: [number, number][] = [];
    let y = 0;
    while (y < total - 1) {
      let end = Math.min(total, y + pageH);
      if (end < total) {
        const lo = y + 40, hi = end;
        let c = 0;
        for (const v of sorted) { if (v > lo && v <= hi) c = v; }
        if (c) end = c;
      }
      pages.push([y, end]); y = end;
    }
    // Основний шлях — векторний PDF (справжній текст, чіткий за будь-якого збільшення);
    // якщо щось пішло не так (шрифт не завантажився тощо) — запасний: знімки сторінок
    try {
      const { vectorPdf } = await import('./vectorPdf');
      const vp = await vectorPdf(clone, W, pages, margin);
      if (asBlob) return vp.output('blob');
      vp.save(fileSafe(name) + '.pdf');
      return;
    } catch (e) { console.warn('vector PDF failed, raster fallback', e); }
    // html2canvas міряє базову лінію шрифту через <img> без класу; глобальне «img { display: block }» ламає замір —
    // і текст у PDF зсувається вниз до лінії таблиці. На час знімка повертаємо таким img звичайне розміщення.
    const fix = document.createElement('style');
    fix.textContent = 'img:not([class]){display:inline!important}';
    document.head.appendChild(fix);
    // «вікно» висотою зі сторінку: специфікація зсувається в ньому вгору, знімається лише видима частина
    const win = document.createElement('div');
    Object.assign(win.style, { position: 'fixed', left: '-10000px', top: '0', width: W + 'px', overflow: 'hidden', background: '#FFFFFF' });
    document.body.appendChild(win);
    Object.assign(clone.style, { position: 'relative', left: '0', top: '0' });
    win.appendChild(clone);
    try {
      for (let i = 0; i < pages.length; i++) {
        const [y0, y1] = pages[i];
        win.style.height = (y1 - y0) + 'px';
        clone.style.marginTop = -y0 + 'px';
        const canvas = await html2canvas(win, { scale, backgroundColor: '#FFFFFF', useCORS: true, logging: false });
        if (i) pdf.addPage();
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', margin, margin, pw - margin * 2, (y1 - y0) * mmPerPx, undefined, 'FAST');
        canvas.width = canvas.height = 0;   // звільняємо пам'ять одразу
      }
    } finally { fix.remove(); win.remove(); }
    if (asBlob) return pdf.output('blob');
    pdf.save(fileSafe(name) + '.pdf');
  } finally { clone.remove(); }
}

/** Excel: усі блоки специфікації по порядку; до таблиці комплектації — колонки «Ціна» і «Сума» з формулами */
export async function specToExcel(paper: HTMLElement, name: string) {
  const XLSX = await import('xlsx');
  const aoa: (string | number | null)[][] = [];
  const merges: any[] = [];
  const num = (s: string): string | number => { const v = s.replace(/\s/g, '').replace(',', '.'); return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : s; };
  let priceTable: { first: number; last: number; qtyCol: number } | null = null;
  const tables = Array.from(paper.querySelectorAll('table')) as HTMLTableElement[];
  const lastTable = tables[tables.length - 1];

  const addTable = (tb: HTMLTableElement) => {
    const withPrice = tb === lastTable;
    const rows = Array.from(tb.rows);
    const start = aoa.length;
    rows.forEach((tr, ri) => {
      const isHead = tr.parentElement?.tagName === 'THEAD';
      const cells: (string | number)[] = Array.from(tr.cells).map(c => { const x = (c.innerText || '').trim(); return isHead ? x : num(x); });
      if (withPrice && ri === 0) cells.push(t('Ціна'), t('Сума'));
      aoa.push(cells);
    });
    if (withPrice && rows.length > 1) priceTable = { first: start + 1, last: aoa.length - 1, qtyCol: rows[0].cells.length - 1 };
    aoa.push([]);
  };
  const walk = (el: HTMLElement) => {
    if (el.tagName === 'TABLE') { addTable(el as HTMLTableElement); return; }
    if (el.tagName === 'DL') {
      const dts = Array.from(el.querySelectorAll('dt')), dds = Array.from(el.querySelectorAll('dd'));
      let row: (string | number)[] = [];
      dts.forEach((dt, i) => {
        const k = (dt.textContent || '').replace(/ /g, ' ').trim();
        if (k) row.push(k, num((dds[i]?.textContent || '').trim()));
        if (row.length >= 6) { aoa.push(row); row = []; }
      });
      if (row.length) aoa.push(row);
      aoa.push([]); return;
    }
    if (el.querySelector('table')) { Array.from(el.children).forEach(c => walk(c as HTMLElement)); return; }
    const txt = (el.innerText || '').trim();
    if (!txt) return;
    if (el.classList.contains('kp-paper-head') || el.classList.contains('kp-paper-sub')) {
      Array.from(el.children).forEach(c => { const x = (c as HTMLElement).innerText.trim(); if (x) aoa.push([x]); });
      return;
    }
    aoa.push([txt]);
    if (el.classList.contains('kp-paper-title')) merges.push({ s: { r: aoa.length - 1, c: 0 }, e: { r: aoa.length - 1, c: 5 } });
  };
  Array.from(paper.children).forEach(c => walk(c as HTMLElement));

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const pt = priceTable as { first: number; last: number; qtyCol: number } | null;
  if (pt) {
    const L = (c: number) => XLSX.utils.encode_col(c);
    const q = L(pt.qtyCol), p = L(pt.qtyCol + 1), sc = L(pt.qtyCol + 2);
    for (let r = pt.first; r <= pt.last; r++) ws[`${sc}${r + 1}`] = { t: 'n', f: `IF(${p}${r + 1}="","",${q}${r + 1}*${p}${r + 1})` };
    const tr = pt.last + 2;
    ws[`${p}${tr}`] = { t: 's', v: t('Всього') };
    ws[`${sc}${tr}`] = { t: 'n', f: `SUM(${sc}${pt.first + 1}:${sc}${pt.last + 1})` };
    const ref = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    ref.e.r = Math.max(ref.e.r, tr - 1); ref.e.c = Math.max(ref.e.c, pt.qtyCol + 2);
    ws['!ref'] = XLSX.utils.encode_range(ref);
  }
  ws['!merges'] = merges;
  ws['!cols'] = [{ wch: 46 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, t('Специфікація').slice(0, 31));
  XLSX.writeFile(wb, fileSafe(name) + '.xlsx');
}
