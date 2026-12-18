// ============================================
// ABT Покрівля — проєкт. Порядок роботи як у «Кровля Профи» 8.15:
//   1. Реквізити замовлення і вибір типу розрахунку
//   2. Матеріал (параметри зліва, доборні справа)
//   3. Скати: шаблон / малювання, таблиця сторін з доборними, вирізи, провідник проєкту
//   4. Схема укладки листів на скаті
//   5. Специфікація
// ТЗ: docs/TZ-analog-krovlya-profi.md, розділ 13
// ============================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SlopeEditor from '../components/editor/SlopeEditor';
import LayoutScheme from '../components/layout/LayoutScheme';
import {
  Project, ProjectSettings, Slope, MaterialProfile, Point, EdgeType, CalcMode, AccessoryType,
  projectsApi, slopesApi, materialsApi, specApi, SpecItem, clientsApi, Client, downloadProjectFile, projectFileBlob,
} from '../api/client';
import { EDGE_TYPES, autoEdgeTypes, edgeColor, sideLengthMm, mirrorElement, setSideLength, HOLE_SHAPES, HoleShape, holeShape, holeValid } from '../components/roof/edges';
import { useTheme } from '../components/theme/theme';
import Letterhead, { useFirm } from '../components/spec/Letterhead';
import { CALC_TYPES, calcTypeInfo } from '../components/roof/calcTypes';
import LibraryPicker from '../components/catalog/LibraryPicker';
import { t } from '../i18n/i18n';
import ManufacturerSelect from '../components/catalog/ManufacturerSelect';
import ProjectFlashings, { FlashingBlock, Linked as LinkedFlashing } from '../components/flashing/ProjectFlashings';
import SpecSchemes from '../components/spec/SpecSchemes';
import { specToPdf, specToExcel } from '../components/spec/specExport';
import { TEMPLATES, Template, buildTemplate, templateIconPoints, sideLetter, templateNums } from '../components/roof/templates';
import { materialLabel } from '../components/roof/materials';
import TemplateSketch from '../components/roof/TemplateSketch';
import { useAuth } from '../components/auth/AuthContext';
import type { SlopeForImage } from '../components/layout/slopeImage';

interface Props { projectId: number; onOpenFlashing?: (id: number | null, projectId: number) => void; }

type Step = 'order' | 'material' | 'slope' | 'layout' | 'spec';
const STEPS: [Step, string][] = [
  ['order', 'Замовлення'],
  ['material', 'Матеріал'],
  ['slope', 'Скати'],
  ['layout', 'Укладка'],
  ['spec', 'Специфікація'],
];

const m3 = (mm: number | undefined) => ((Number(mm) || 0) / 1000).toFixed(3);
const f2 = (n: number | undefined, d = 2) => (Number(n || 0)).toLocaleString('uk-UA', { minimumFractionDigits: d, maximumFractionDigits: d });
const today = () => new Date().toISOString().slice(0, 10);
const dateUa = (iso?: string) => (iso ? iso.split('-').reverse().join('.') : '');

// Доборні у списку сторони — як у КП: «без доборних» і комплекти в кутових дужках
const doborLabel = (t: EdgeType) => (t === 'none' ? 'без доборних' : `<${EDGE_TYPES.find(e => e.key === t)?.label || t}>`);

// Розрахунок лише «на замовлення» (режими «зі складу» прибрано)
function modeOf(_s: ProjectSettings): CalcMode {
  return 'order';
}

function rangesOf(m?: MaterialProfile): [number, number][] {
  const raw = (m?.forbidden_lengths || []) as any[];
  return raw.map(r => Array.isArray(r) ? [Number(r[0]), Number(r[1])] as [number, number] : [Number(r.min), Number(r.max)] as [number, number]);
}

// Мініатюра контуру
function Thumb({ pts, w = 46, h = 30 }: { pts: Point[]; w?: number; h?: number }) {
  if (!pts || pts.length < 3) return <svg width={w} height={h} aria-hidden="true"><rect x="3" y="3" width={w - 6} height={h - 6} fill="none" stroke="currentColor" strokeDasharray="3 3" opacity=".5" /></svg>;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = Math.min((w - 8) / Math.max(1, maxX - minX), (h - 8) / Math.max(1, maxY - minY));
  const ox = (w - (maxX - minX) * k) / 2, oy = (h - (maxY - minY) * k) / 2;
  const path = pts.map(([x, y]) => `${ox + (x - minX) * k},${h - oy - (y - minY) * k}`).join(' ');
  return <svg width={w} height={h} aria-hidden="true"><polygon points={path} fill="none" stroke="var(--clr-brand)" strokeWidth="1.6" /></svg>;
}

// «відбиток» того, що автозбереження пише на сервер: параметри проекту + реквізити
const autoSig = (st: ProjectSettings, info: { name: string; client_name: string; client_phone: string; object_address: string }) => {
  const { recalc_pending, ...rest } = st; // eslint-disable-line @typescript-eslint/no-unused-vars
  return JSON.stringify([rest, info]);
};

export default function ProjectPage({ projectId, onOpenFlashing }: Props) {
  const theme = useTheme();
  const [project, setProject] = useState<Project | null>(null);
  const [slopes, setSlopes] = useState<Slope[]>([]);
  const [materials, setMaterials] = useState<MaterialProfile[]>([]);
  const [accessories, setAccessories] = useState<AccessoryType[]>([]);
  const [specItems, setSpecItems] = useState<SpecItem[]>([]);
  const [settings, setSettings] = useState<ProjectSettings>({});
  const savedRef = useRef('');            // що востаннє збережено на сервері (для автозбереження)
  const pendingRef = useRef(false);       // є автозбережені, але ще не застосовані до скатів зміни «Матеріалу»
  const [info, setInfo] = useState({ name: '', client_name: '', client_phone: '', object_address: '' });
  const [clients, setClients] = useState<Client[]>([]);
  const loadClients = () => { if (!clients.length) clientsApi.list().then(d => setClients(d.clients)).catch(() => {}); };
  const [step, setStep] = useState<Step>('order');
  const [activeId, setActiveId] = useState<number | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [editorRev, setEditorRev] = useState(0);
  const [cutouts, setCutouts] = useState(false);
  const [hole, setHole] = useState<Record<string, string>>({ x: '1.000', y: '1.000', w: '0.600', h: '0.600' });
  const [holeKind, setHoleKind] = useState<HoleShape>('rect');
  const [optMsg, setOptMsg] = useState('');
  const [tpl, setTpl] = useState<{ t: Template; v: Record<string, string> } | null>(null);
  const [tplFocus, setTplFocus] = useState<string | null>(null);
  const [matEdit, setMatEdit] = useState<{ mode: 'new' | 'edit' | 'copy'; draft: MaterialProfile } | null>(null);
  const { user } = useAuth();
  const canEditMaterials = user?.role === 'admin' || user?.role === 'manager';
  // Загальний каталог ABT змінює лише супер-адмін; кабінети працюють з власними копіями
  const isGlobal = (m?: MaterialProfile) => !!m && (m.tenant_id === null || m.tenant_id === undefined);
  const isOwn = (m?: MaterialProfile) => !!m && !isGlobal(m) && Number(m.tenant_id) === Number(user?.tenant?.id);
  const mfOf = (m: MaterialProfile) => (m.manufacturer || '').trim() || (!isGlobal(m) && !isOwn(m) ? (m.owner_name || '') : '') || 'Без виробника';
  const canEditThis = (m?: MaterialProfile) => !!m && canEditMaterials && (isOwn(m) || (isGlobal(m) && !!user?.is_superadmin && !user?.impersonating));
  const [clip, setClip] = useState<Slope | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [shiftHost, setShiftHost] = useState<HTMLDivElement | null>(null);
  // Схема ската → PNG / JPG
  const [imgBusy, setImgBusy] = useState<'' | 'png' | 'jpg'>('');
  const saveImg = async (list: SlopeForImage[], fmt: 'png' | 'jpg', name: string) => {
    setImgBusy(fmt);
    try { const { saveSlopesImage } = await import('../components/layout/slopeImage'); await saveSlopesImage(list, fmt, name); }
    catch (e: any) { alert(e.message || String(e)); }
    finally { setImgBusy(''); }
  };
  // Бічна панель скатів / укладки — зліва або справа (кому як зручно), запам'ятовується в браузері
  const [panelRight, setPanelRight] = useState<boolean>(() => { try { return localStorage.getItem('rk_panel_side') === 'right'; } catch { return false; } });
  const togglePanel = () => setPanelRight(v => { const n = !v; try { localStorage.setItem('rk_panel_side', n ? 'right' : 'left'); } catch { /* ignore */ } return n; });
  const sideBtn = (
    <button type="button" className="kp-side-toggle" onClick={togglePanel}
      title={panelRight ? 'Перенести панель ліворуч' : 'Перенести панель праворуч'} aria-label={panelRight ? 'Перенести панель ліворуч' : 'Перенести панель праворуч'}>
      {panelRight ? '⇤' : '⇥'}
    </button>
  );
  const [menu, setMenu] = useState<{ x: number; y: number; id: number } | null>(null);
  const [showExplorer, setShowExplorer] = useState(true);
  const [loaded, setLoaded] = useState(false);

  // Точність округлення змінено на вкладці «Матеріал» — одразу зберігаємо і перераховуємо всі розраховані скати
  const roundRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    const v = settings.round_step ?? null;
    if (roundRef.current === undefined) { roundRef.current = v; return; }
    if (roundRef.current === v) return;
    roundRef.current = v;
    const t0 = setTimeout(() => run('calc', async () => {
      await saveSettings({});
      for (const sl of slopesRef.current) {
        if (sl.material_profile_id && (sl.polygon_points?.length || 0) >= 3) await calcSlope(sl.id);
      }
    }), 400);
    return () => clearTimeout(t0);
  }, [settings.round_step, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = slopes.find(s => s.id === activeId) || null;
  const slopesRef = useRef<Slope[]>([]);
  slopesRef.current = slopes;
  const activeIdx = active ? slopes.findIndex(s => s.id === active.id) : -1;
  const ct = calcTypeInfo(settings.calc_type);
  const material = materials.find(m => m.id === settings.material_id);
  const typeMaterials = useMemo(() => materials.filter(m => ct?.materialTypes.includes(m.type)), [materials, ct]);

  // ---------- Завантаження ----------
  useEffect(() => {
    (async () => {
      try {
        const [p, ms] = await Promise.all([projectsApi.get(projectId), materialsApi.list()]);
        setMaterials(ms.profiles);
        materialsApi.accessories().then(r => setAccessories(r.accessories)).catch(() => {});
        const st: ProjectSettings = { ...(p.project.settings || {}) };
        // Старі проєкти без реквізитів: тип розрахунку і матеріал беремо з першого ската
        const withMat = p.slopes.find(s => s.material_profile_id);
        if (!st.material_id && withMat) st.material_id = withMat.material_profile_id;
        if (!st.calc_type && st.material_id) {
          const m = ms.profiles.find(x => x.id === st.material_id);
          const c = CALC_TYPES.find(c => c.materialTypes.includes(m?.type || ''));
          if (c) st.calc_type = c.key;
        }
        st.order_no = st.order_no || String(p.project.id);
        st.order_date = st.order_date || (p.project.created_at || '').slice(0, 10) || today();
        st.currency = st.currency || 'грн';
        st.k = st.k ?? (withMat?.eave_overhang ?? 50);
        st.pk = st.pk ?? 0;
        st.direction = st.direction || 'right_left';
        st.supply = st.supply || 'order';
        setProject(p.project);
        setSettings(st);
        setInfo({
          name: p.project.name || '', client_name: p.project.client_name || '',
          client_phone: p.project.client_phone || '', object_address: p.project.object_address || '',
        });
        setSlopes(p.slopes);
        setActiveId(p.slopes[0]?.id ?? null);
        savedRef.current = autoSig(st, { name: p.project.name || '', client_name: p.project.client_name || '', client_phone: p.project.client_phone || '', object_address: p.project.object_address || '' });
        // минулого разу зміни на «Матеріалі» автозбереглись, а скати не встигли перерахуватись — відкриваємо «Матеріал»,
        // і при виході з нього всі скати перерахуються
        pendingRef.current = !!st.recalc_pending && !!st.material_id;
        setStep(!st.calc_type ? 'order' : !st.material_id || pendingRef.current ? 'material' : 'slope');
        setLoaded(true);
      } catch (e: any) { setError(e.message); }
    })();
  }, [projectId]);

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError('');
    try { await fn(); } catch (e: any) { setError(e.message); }
    setBusy('');
  };

  const saveSettings = async (patch: Partial<ProjectSettings>, extra: Partial<Project> = {}) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    const r = await projectsApi.update(projectId, { ...extra, settings: next });
    setProject(r.project);
    savedRef.current = autoSig(next, info);
    return next;
  };

  // ---------- Автозбереження: реквізити і параметри проекту зберігаються самі (через 3 с після зміни і
  // щонайменше раз на 30 с), а також при закритті/згортанні вкладки — щоб вимкнення світла не з'їло роботу.
  // Скати (контури, вирізи, розрахунки) і так пишуться на сервер одразу при кожній зміні.
  const [autoState, setAutoState] = useState<{ at?: Date; busy?: boolean; err?: boolean }>({});
  const autoRef = useRef<() => Promise<void>>(async () => undefined);
  autoRef.current = async () => {
    if (!loaded || busy) return;
    const st: ProjectSettings = { ...settings, recalc_pending: step === 'material' && (matTouched() || pendingRef.current) ? true : undefined };
    if (!st.recalc_pending) delete st.recalc_pending;
    const sig = autoSig(st, info);
    if (sig === savedRef.current) return;
    setAutoState(a => ({ ...a, busy: true }));
    try {
      await projectsApi.update(projectId, {
        settings: st, ...(info.name.trim() ? { name: info.name.trim() } : {}),
        client_name: info.client_name, client_phone: info.client_phone, object_address: info.object_address,
      });
      savedRef.current = sig;
      setAutoState({ at: new Date() });
    } catch { setAutoState(a => ({ ...a, busy: false, err: true })); }
  };
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => autoRef.current(), 3000);
    return () => clearTimeout(t);
  }, [settings, info, loaded]);
  useEffect(() => {
    const iv = setInterval(() => autoRef.current(), 30000);
    const flush = () => { if (document.visibilityState === 'hidden') autoRef.current(); };
    const bye = () => { autoRef.current(); };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', bye);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', bye); };
  }, []);

  const replaceSlope = (s: Slope) => setSlopes(prev => prev.map(x => x.id === s.id ? { ...x, ...s } : x));

  const patchSlope = async (id: number, body: Partial<Slope>, keepCalc = false) => {
    const r = await slopesApi.update(id, body);
    setSlopes(prev => prev.map(x => x.id === id ? { ...x, ...r.slope, calc_result: keepCalc ? x.calc_result : r.slope.calc_result } : x));
    return r.slope;
  };

  // ---------- 1. Реквізити замовлення ----------
  const chooseType = (key: string) => run('type', async () => {
    const c = calcTypeInfo(key)!;
    const keepMat = material && c.materialTypes.includes(material.type) ? material.id : undefined;
    await saveSettings({ calc_type: c.key, material_id: keepMat }, {
      name: info.name.trim() || `Замовлення №${settings.order_no}`,
      client_name: info.client_name, client_phone: info.client_phone, object_address: info.object_address,
    });
    if (!info.name.trim()) setInfo(v => ({ ...v, name: `Замовлення №${settings.order_no}` }));
    setStep('material');
  });

  // ---------- 2. Довідник матеріалів з вікна матеріалу (як кнопки КП: новий, редагувати, копіювати, видалити) ----------
  const editDraft = (patch: Partial<MaterialProfile>) => setMatEdit(e => e && ({ ...e, draft: { ...e.draft, ...patch } }));

  const startNewMaterial = () => {
    if (!ct) return;
    const type = ct.materialTypes[0] as MaterialProfile['type'];
    const base: Record<string, Partial<MaterialProfile>> = {
      tile: { full_width: 1180, useful_width: 1100, length_overlap: 150, wave_step: 350, min_length: 500, max_length: 6000, round_step: 10, min_slope_angle: 14 },
      profile: { full_width: 1150, useful_width: 1100, length_overlap: 200, min_length: 500, max_length: 12000, round_step: 10, min_slope_angle: 8 },
      falts: { full_width: 560, useful_width: 530, length_overlap: 0, min_length: 500, max_length: 10000, round_step: 10, min_slope_angle: 7 },
      tile_module: { full_width: 1180, useful_width: 1100, length_overlap: 0, min_length: 400, max_length: 400, min_slope_angle: 14 },
      sheet: { full_width: 950, useful_width: 860, length_overlap: 170, min_length: 2000, max_length: 2000, min_slope_angle: 5 },
      siding: { full_width: 260, useful_width: 226, length_overlap: 0, min_length: 300, max_length: 6000, round_step: 10, min_slope_angle: 0 },
      sandwich: { full_width: 1000, useful_width: 1000, length_overlap: 0, min_length: 1000, max_length: 14000, round_step: 50, min_slope_angle: 0 },
    };
    const d = { ...(base[type] || base.tile) } as MaterialProfile;
    d.side_overlap = Math.max(0, d.full_width - d.useful_width);
    setMatEdit({ mode: 'new', draft: { ...d, id: 0, type, name: '', manufacturer: material?.manufacturer || '', price_per_m2: 0, is_active: true } });
  };

  const saveMaterial = () => matEdit && run('mat', async () => {
    const { id, ...rest } = matEdit.draft as any;
    const body: Partial<MaterialProfile> = { ...rest, name: matEdit.draft.name.trim(), side_overlap: Math.max(0, (rest.full_width || 0) - (rest.useful_width || 0)) };
    delete (body as any).created_at; delete (body as any).updated_at;
    let newId = id;
    if (matEdit.mode === 'edit' && id) await materialsApi.update(id, body);
    else newId = (await materialsApi.create(body)).id;
    const ms = await materialsApi.list();
    setMaterials(ms.profiles);
    const m = ms.profiles.find(x => x.id === newId);
    setSettings(s => ({ ...s, material_id: newId, coating: m?.coating_options?.[0] ?? s.coating, color: m?.color_options?.[0] ?? s.color }));
    setMatEdit(null);
  });

  const deleteMaterial = () => material && window.confirm(`Видалити матеріал «${material.name}» з бази? Уже зроблені розрахунки збережуться.`) && run('mat', async () => {
    await materialsApi.update(material.id, { is_active: 0 as any });
    const ms = await materialsApi.list();
    setMaterials(ms.profiles);
    setSettings(s => ({ ...s, material_id: undefined }));
  });

  // ---------- 2. Матеріал → «Далі» (або перехід на іншу вкладку): застосувати до всіх скатів ----------
  // Новий матеріал / К / ПК / режим — скати одразу перераховуються, щоб розкладка і специфікація були за новим матеріалом.
  // «Відбиток» вкладки «Матеріал»: усе, що впливає на розрахунок (матеріал, його параметри в картці, К, ПК,
  // округлення, режим…). Змінився, поки були на вкладці, — при виході перераховуємо всі скати.
  const INFO_KEYS = ['order_no', 'order_date', 'company', 'responsible', 'extra_items', 'spec_note', 'currency', 'discount', 'vat', 'vat_included'];
  const matSig = () => {
    const st: Record<string, unknown> = { ...settings };
    INFO_KEYS.forEach(k => delete st[k]);
    return JSON.stringify({ st, m: materials.find(m => m.id === settings.material_id) || null });
  };
  const sigRef = useRef<string>('');
  useEffect(() => { if (step === 'material') sigRef.current = matSig(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const matTouched = () => step === 'material' && (pendingRef.current || (!!sigRef.current && sigRef.current !== matSig()));
  const materialChanged = () => !!material && (slopes.some(s => s.material_profile_id !== material.id) || matTouched());
  const materialNext = (to: Step = 'slope') => run('apply', async () => {
    const force = matTouched();   // будь-яка зміна на вкладці — перерахувати всі скати
    if (!material) return;
    const prevRound = (project?.settings as ProjectSettings | undefined)?.round_step ?? null;
    const st = await saveSettings({ recalc_pending: undefined });
    pendingRef.current = false;
    const roundChanged = prevRound !== (st.round_step ?? null); // інше округлення — перерахувати всі скати
    const body: Partial<Slope> = {
      material_profile_id: material.id, eave_overhang: st.k ?? 0, ridge_gap: st.pk ?? 0, calc_mode: modeOf(st),
      stagger_mm: settings.calc_type === 'falts' ? (st.stagger ?? 400) : 0,
      min_len_mm: settings.calc_type === 'falts' ? (st.falt_min || 0) : 0,
      element_kind: ct?.facade ? 'facade' : 'roof',
    };
    const updated: Slope[] = [];
    for (const s of slopes) {
      const same = !force && !roundChanged && s.material_profile_id === body.material_profile_id && s.eave_overhang === body.eave_overhang
        && s.ridge_gap === body.ridge_gap && (s.calc_mode || 'order') === body.calc_mode
        && (s.stagger_mm || 0) === (body.stagger_mm || 0) && (s.min_len_mm || 0) === (body.min_len_mm || 0);
      if (same) { updated.push(s); continue; }
      // інший матеріал — стик і зсув по вертикалі від старого листа вже не підходять
      const b = s.material_profile_id !== body.material_profile_id ? { ...body, joint_y: null, v_shift: 0 } as Partial<Slope> : body;
      let ns: Slope = { ...s, ...(await slopesApi.update(s.id, b)).slope };
      if ((ns.polygon_points?.length || 0) >= 3) {
        const r = await slopesApi.calculate(ns.id);
        ns = { ...ns, calc_result: r.result };
      }
      updated.push(ns);
    }
    if (!updated.length) {
      const r = await slopesApi.create(projectId, newSlopeBody(1, st));
      updated.push(r.slope);
    }
    setSlopes(updated);
    setActiveId(cur => (cur && updated.some(s => s.id === cur) ? cur : updated[0].id));
    setEditorRev(r => r + 1);
    sigRef.current = '';
    if (to === 'layout' && updated.some(s => s.id === activeId && (s.polygon_points?.length || 0) >= 3)) setStep('layout');
    else if (to === 'spec') { setStep('slope'); await openSpec(); }
    else setStep(to === 'order' ? 'order' : 'slope');
  });

  function newSlopeBody(n: number, st: ProjectSettings = settings): Partial<Slope> {
    return {
      name: `${ct?.facade ? 'Фасад' : 'Скат'} ${n}`, polygon_points: [], holes: [], slope_angle: ct?.facade ? 90 : 30,
      eave_overhang: st.k ?? 0, ridge_gap: st.pk ?? 0, laying_direction: st.direction || 'right_left',
      material_profile_id: st.material_id, calc_mode: modeOf(st), element_kind: ct?.facade ? 'facade' : 'roof',
      stagger_mm: st.calc_type === 'falts' ? (st.stagger ?? 400) : 0,
      min_len_mm: st.calc_type === 'falts' ? (st.falt_min || 0) : 0,
    };
  }

  // ---------- 3. Скати ----------
  const addSlope = () => run('add', async () => {
    const r = await slopesApi.create(projectId, newSlopeBody(slopes.length + 1));
    setSlopes(prev => [...prev, r.slope]);
    setActiveId(r.slope.id); setCutouts(false); setEditorRev(x => x + 1); setStep('slope');
  });

  const goSlope = (id: number) => { setActiveId(id); setEditorRev(x => x + 1); setMenu(null); };

  const pts = active?.polygon_points || [];
  const edgeTypes: EdgeType[] = active?.edge_types?.length === pts.length && pts.length >= 3 ? active.edge_types : autoEdgeTypes(pts);
  const holes = active?.holes || [];

  const onPolygonChange = useCallback(async (p: Point[]) => {
    if (!activeId) return;
    try {
      const cur = slopesRef.current.find(s => s.id === activeId);
      // Перетягування вершини не змінює кількість сторін — доборні на сторонах зберігаємо
      const keep = cur?.edge_types?.length === p.length && (cur?.polygon_points?.length || 0) === p.length;
      // Координати не можуть бути від'ємними: контур (разом з вирізами) зсуваємо до осей
      const n = normalizeToAxes(p, cur?.holes || []);
      const r = await slopesApi.update(activeId, {
        polygon_points: n.pts, ...(n.shifted ? { holes: n.holes } : {}),
        edge_types: p.length >= 3 ? (keep ? cur!.edge_types : autoEdgeTypes(p)) : [],
      });
      replaceSlope({ ...r.slope, calc_result: undefined });
      if (n.shifted) setEditorRev(x => x + 1);
    } catch (e: any) { setError(e.message); }
  }, [activeId]);

  const applyTemplate = () => run('tpl', async () => {
    if (!tpl || !active) return;
    const p = buildTemplate(tpl.t, tpl.v).map(([x, y]) => [Math.round(x * 1000), Math.round(y * 1000)] as Point);
    await patchSlope(active.id, { polygon_points: p, edge_types: autoEdgeTypes(p), holes: [] });
    setTpl(null); setEditorRev(x => x + 1);
  });

  const clearSlope = () => active && window.confirm('Очистити поле ската?') && run('clear', async () => {
    await patchSlope(active.id, { polygon_points: [], edge_types: [], holes: [] });
    setEditorRev(x => x + 1);
  });

  const setEdge = (i: number, t: EdgeType) => active && run('edge', async () => {
    const next = [...edgeTypes]; next[i] = t;
    await patchSlope(active.id, { edge_types: next });
  });

  // Довжина сторони з таблиці (як поле «Розмір» у КП)
  const setSide = (i: number, val: string) => {
    if (!active) return;
    const v = parseFloat(val.replace(',', '.'));
    const cur = sideLengthMm(pts[i], pts[(i + 1) % pts.length]) / 1000;
    if (!Number.isFinite(v) || v <= 0 || Math.abs(v - cur) < 0.0005) return;
    const next = setSideLength(pts, i, Math.round(v * 1000)).map(([x, y]) => [Math.round(x), Math.round(y)] as Point);
    const n = normalizeToAxes(next, holes);
    run('side', async () => { await patchSlope(active.id, { polygon_points: n.pts, holes: n.holes, edge_types: edgeTypes }); setEditorRev(x => x + 1); });
  };

  const addHole = () => active && run('hole', async () => {
    const mm = (v?: string) => Math.round(parseFloat(String(v ?? '').replace(',', '.')) * 1000) || 0;
    const def = HOLE_SHAPES.find(x => x.key === holeKind)!;
    const v: Record<string, number> = {};
    def.fields.forEach(f => { v[f.k] = mm(hole[f.k] ?? f.def); });
    if (!holeValid(holeKind, v)) throw new Error('Перевірте розміри вирізу');
    await patchSlope(active.id, { holes: [...holes, holeShape(holeKind, mm(hole.x), mm(hole.y), v)] });
    setEditorRev(x => x + 1);
  });
  const removeHole = (i: number) => active && run('hole', async () => {
    await patchSlope(active.id, { holes: holes.filter((_, k) => k !== i) });
    setEditorRev(x => x + 1);
  });

  // Провідник: копіювати в буфер / дзеркально / вирізати / вставити перед-після
  const slopeCopyBody = (s: Slope, name: string): Partial<Slope> => ({
    name, polygon_points: s.polygon_points, holes: s.holes || [], edge_types: s.edge_types || [],
    element_kind: s.element_kind, slope_angle: s.slope_angle, eave_overhang: s.eave_overhang, ridge_gap: s.ridge_gap,
    laying_direction: s.laying_direction, material_profile_id: s.material_profile_id, calc_mode: s.calc_mode,
  });

  // Унікальна назва копії: «Скат 3» → «Скат 3 (1)», далі (2), (3)… — щоб скати не дублювались
  const uniqueSlopeName = (name: string) => {
    const base = name.replace(/\s*\((?:\d+|копія|дзеркально)\)\s*$/i, '').trim() || name;
    const taken = new Set(slopes.map(x => x.name.trim().toLowerCase()));
    for (let i = 1; ; i++) { const n = `${base} (${i})`; if (!taken.has(n.toLowerCase())) return n; } // i18n-ignore
  };

  const renumber = async (list: Slope[]) => {
    const out: Slope[] = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      out.push(s.sort_order !== i + 1 ? { ...s, ...(await patchSlope(s.id, { sort_order: i + 1 }, true)), calc_result: s.calc_result } : s);
    }
    setSlopes(out);
  };

  const mirrorSlope = (s: Slope) => run('mirror', async () => {
    const m = mirrorElement(s.polygon_points, s.edge_types || [], s.holes || []);
    const r = await slopesApi.create(projectId, { ...slopeCopyBody(s, uniqueSlopeName(s.name)), polygon_points: m.pts, edge_types: m.edgeTypes, holes: m.holes });
    setSlopes(prev => [...prev, r.slope]);
    goSlope(r.slope.id);
  });

  // Копія ската одразу після нього: контур, вирізи, сторони, матеріал і вся розкладка (зсуви, ряди, ручні правки)
  const duplicateSlope = (s: Slope) => run('dup', async () => {
    const r = await slopesApi.create(projectId, slopeCopyBody(s, uniqueSlopeName(s.name)));
    const layout: Partial<Slope> = {};
    (['layout_shift', 'v_shift', 'rows_count', 'joint_y', 'split_forced', 'round_step', 'sheet_edits'] as const).forEach(k => {
      const v = (s as any)[k]; if (v !== undefined && v !== null && !(Array.isArray(v) && !v.length)) (layout as any)[k] = v;
    });
    const copy = Object.keys(layout).length ? { ...r.slope, ...(await slopesApi.update(r.slope.id, layout)).slope } : r.slope;
    const list = slopes.filter(x => x.id !== copy.id);
    list.splice(list.findIndex(x => x.id === s.id) + 1, 0, copy);
    await renumber(list);
    if ((copy.polygon_points?.length || 0) >= 3 && s.calc_result) await calcSlope(copy.id);
    goSlope(copy.id);
  });

  const cutSlope = (s: Slope) => window.confirm(`Вирізати «${s.name}» у буфер?`) && run('cut', async () => {
    setClip(s);
    await slopesApi.delete(s.id);
    const next = slopes.filter(x => x.id !== s.id);
    setSlopes(next);
    if (activeId === s.id) { setActiveId(next[0]?.id ?? null); setEditorRev(x => x + 1); }
  });

  const pasteSlope = (targetId: number, where: 'before' | 'after') => clip && run('paste', async () => {
    const r = await slopesApi.create(projectId, slopeCopyBody(clip, slopes.some(x => x.name === clip.name) ? uniqueSlopeName(clip.name) : clip.name));
    const list = slopes.filter(s => s.id !== r.slope.id);
    const at = list.findIndex(s => s.id === targetId) + (where === 'after' ? 1 : 0);
    list.splice(at, 0, r.slope);
    await renumber(list);
    goSlope(r.slope.id);
  });

  const deleteSlope = (s: Slope) => window.confirm(`Видалити «${s.name}»?`) && run('del', async () => {
    await slopesApi.delete(s.id);
    const next = slopes.filter(x => x.id !== s.id);
    setSlopes(next);
    if (activeId === s.id) { setActiveId(next[0]?.id ?? null); setEditorRev(x => x + 1); }
  });

  // ---------- 4. Укладка ----------
  const calcSlope = async (id: number) => {
    const r = await slopesApi.calculate(id);
    setSlopes(prev => prev.map(s => s.id === id ? { ...s, calc_result: r.result } : s));
    return r.result;
  };

  const showLayout = () => active && run('calc', async () => {
    if (pts.length < 3) throw new Error('Спочатку задайте контур ската: шаблон зліва або малювання мишею');
    await calcSlope(active.id);
    setStep('layout');
  });

  const layoutGo = (dir: -1 | 1) => run('calc', async () => {
    const s = slopes[activeIdx + dir];
    if (!s) return;
    setActiveId(s.id); setEditorRev(x => x + 1);
    if (!s.calc_result && (s.polygon_points?.length || 0) >= 3) await calcSlope(s.id);
  });

  // Лінія стику рядів (одна на весь скат): null — посередині
  const jointStep = 1; // як у КП: лінія стику рухається точно на крок кнопки
  const setJoint = (mm: number | null) => active && run('calc', async () => {
    // Рух лінії стику скидає вертикальний зсув (опускання всіх листів нижче карниза), інакше нижній ряд
    // лишається звисати під карнизом, а в режимі лінії стику цей зсув не видно і не прибрати
    await patchSlope(active.id, { joint_y: mm, v_shift: 0 }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  const setShift = (mm: number) => active && run('calc', async () => {
    await patchSlope(active.id, { layout_shift: mm }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  const setVShift = (mm: number) => active && run('calc', async () => {
    await patchSlope(active.id, { v_shift: mm }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  const setRowsDiv = (d: number) => active && run('calc', async () => {
    await patchSlope(active.id, { rows_count: d, split_forced: false, joint_y: null, v_shift: 0 }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  const resetLayout = () => active && run('calc', async () => {
    await patchSlope(active.id, { layout_shift: 0, joint_y: null, split_forced: false, v_shift: 0, rows_count: 0 }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  // Ручні правки листів: зберігаємо на сервер (сервер одразу перераховує підсумки і специфікацію)
  const saveEdits = (id: number, edits: NonNullable<Slope['sheet_edits']>) => run('edits', async () => {
    await patchSlope(id, { sheet_edits: edits });
  });

  // Оптимізація укладки: підбір зсуву сітки з найменшою витратою (з урахуванням вирізів)
  const optimize = () => active && run('calc', async () => {
    const r = await slopesApi.optimize(active.id);
    setSlopes(prev => prev.map(x => x.id === active.id ? { ...x, calc_result: r.result, layout_shift: r.layout_shift, sheet_edits: null } : x));
    setOptMsg(r.improved
      ? t(`Оптимізовано: ${f2(r.before_m, 2)} → ${f2(r.after_m, 2)} п.м. (економія ${f2(r.before_m - r.after_m, 2)} п.м.)`)
      : t('Поточна укладка вже найекономніша'));
    setTimeout(() => setOptMsg(''), 8000);
  });

  const setSlopeK = (k: number) => active && run('calc', async () => {
    await patchSlope(active.id, { eave_overhang: k }, true); // схема не зникає під час перерахунку
    await calcSlope(active.id);
  });

  // ---------- 5. Специфікація ----------
  const openSpec = () => run('spec', async () => {
    const r = await projectsApi.calculateAll(projectId);
    const p = await projectsApi.get(projectId);
    setSlopes(p.slopes); setProject(p.project);
    const sp = await specApi.get(projectId);
    setSpecItems(sp.items);
    if (r.skipped?.length) setError('Не розраховано — ' + r.skipped.join(' · '));
    setStep('spec');
  });

  const goStep = (s: Step) => {
    if (s === 'material' && !settings.calc_type) return;
    if ((s === 'slope' || s === 'layout') && !settings.material_id) return;
    // пішли з вкладки «Матеріал», змінивши матеріал, — спершу застосувати його і перерахувати скати
    if (step === 'material' && s !== 'material' && materialChanged()) { materialNext(s); return; }
    if (s === 'layout') { showLayout(); return; }
    if (s === 'spec') { openSpec(); return; }
    if (s === 'slope') setEditorRev(x => x + 1);
    setStep(s);
  };

  if (!loaded) {
    return <div className="kp">{error ? <div className="alert alert-error">{error}</div> : <div className="text-muted">Завантаження…</div>}</div>;
  }

  const totalSlopes = slopes.length;
  const slopeNo = activeIdx >= 0 ? `${activeIdx + 1}/${totalSlopes}` : `0/${totalSlopes}`;
  const res = active?.calc_result || null;

  // ---------- Провідник проєкту ----------
  const explorer = showExplorer && (
    <aside className="kp-explorer" aria-label="Провідник проєкту">
      <div className="kp-explorer-head">
        <span>Провідник проєкту</span>
        <button type="button" className="kp-x" onClick={() => setShowExplorer(false)} aria-label="Сховати провідник">×</button>
      </div>
      <div className="kp-explorer-grid">
        {slopes.map((s, i) => (
          <button key={s.id} type="button"
            className={`kp-thumb${s.id === activeId ? ' on' : ''}${s.calc_result ? ' done' : ''}`}
            title={`${s.name}${s.calc_result ? ' — укладку розраховано' : ''}`}
            onClick={() => (step === 'layout' ? run('calc', async () => { goSlope(s.id); if (!s.calc_result && (s.polygon_points?.length || 0) >= 3) await calcSlope(s.id); }) : goSlope(s.id))}
            onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, id: s.id }); }}>
            <span className="kp-thumb-n">{i + 1}</span>
            <Thumb pts={s.polygon_points} />
          </button>
        ))}
        <button type="button" className="kp-thumb kp-thumb-add" onClick={addSlope} title="Додати скат">+</button>
      </div>
      <div className="kp-explorer-hint">Права кнопка — меню ската</div>
    </aside>
  );

  const menuSlope = menu ? slopes.find(s => s.id === menu.id) : null;

  return (
    <div className="kp">
      {/* Кроки роботи як у КП */}
      <nav className="kp-steps" aria-label="Етапи розрахунку">
        {STEPS.map(([s, label], i) => {
          const enabled = s === 'order' || (s === 'material' ? !!settings.calc_type : !!settings.material_id);
          return (
            <button key={s} type="button" className={`kp-step${step === s ? ' on' : ''}`} disabled={!enabled || !!busy}
              aria-current={step === s ? 'step' : undefined} onClick={() => goStep(s)}>
              <span className="kp-step-n">{i + 1}</span>{label}
            </button>
          );
        })}
        <div className="kp-steps-meta">
          {project?.name}{ct ? ` · ${ct.label}` : ''}{material ? ` · ${material.name}` : ''}
          <span className={'kp-autosave' + (autoState.err ? ' err' : '')} title="Проект зберігається автоматично">
            {autoState.busy ? 'Збереження…' : autoState.err ? '⚠ Не вдалося зберегти — перевірте інтернет' : autoState.at ? `✓ Збережено ${autoState.at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}` : ''}
          </span>
        </div>
      </nav>

      {error && <div className="alert alert-error" role="alert">{error}<button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setError('')}>Закрити</button></div>}

      {/* ===================== 1. РЕКВІЗИТИ ЗАМОВЛЕННЯ ===================== */}
      {step === 'order' && (
        <div className="kp-window kp-order">
          <section className="kp-pane">
            <h2 className="kp-h">Ввести реквізити замовлення</h2>
            <div className="kp-form">
              <label>Замовлення №</label>
              <div className="kp-inline">
                <input className="form-control" value={settings.order_no || ''} onChange={e => setSettings(s => ({ ...s, order_no: e.target.value }))} style={{ maxWidth: 120 }} />
                <span>від</span>
                <input className="form-control" type="date" value={settings.order_date || ''} onChange={e => setSettings(s => ({ ...s, order_date: e.target.value }))} style={{ maxWidth: 170 }} />
              </div>
              <label>Замовник</label>
              <input className="form-control" list="rk-clients" value={info.client_name} placeholder="ПІБ або назва компанії — або оберіть клієнта"
                onFocus={loadClients}
                onChange={e => { const v = e.target.value; const c = clients.find(x => x.name === v);
                  setInfo(x => ({ ...x, client_name: v, client_phone: c?.phone ? c.phone : x.client_phone, object_address: c?.address && !x.object_address ? c.address : x.object_address })); }} />
              <datalist id="rk-clients">{clients.map(c => <option key={c.id} value={c.name}>{c.phone || ''}</option>)}</datalist>
              <label>Телефон замовника</label>
              <input className="form-control" value={info.client_phone} onChange={e => setInfo(v => ({ ...v, client_phone: e.target.value }))} />
              <label>Об'єкт</label>
              <input className="form-control" value={info.object_address} onChange={e => setInfo(v => ({ ...v, object_address: e.target.value }))} placeholder="Адреса об'єкта" />
              <label>Моя компанія</label>
              <input className="form-control" value={settings.company ?? (user?.tenant?.doc_company || user?.tenant?.name || '')} onChange={e => setSettings(s => ({ ...s, company: e.target.value }))} />
              <label>Відповідальний</label>
              <input className="form-control" value={settings.responsible || ''} onChange={e => setSettings(s => ({ ...s, responsible: e.target.value }))} />
              <label>Назва проєкту</label>
              <input className="form-control" value={info.name} onChange={e => setInfo(v => ({ ...v, name: e.target.value }))} placeholder={`Замовлення №${settings.order_no}`} />
            </div>
          </section>
          <section className="kp-pane">
            <h2 className="kp-h">Вибрати тип розрахунку</h2>
            <div className="kp-types">
              {CALC_TYPES.filter(c => !c.hidden || settings.calc_type === c.key).map(c => (
                <button key={c.key} type="button" className={`kp-type${settings.calc_type === c.key ? ' on' : ''}`}
                  onClick={() => chooseType(c.key)} disabled={!!busy}>
                  <span className="kp-type-name">{c.label}</span>
                  <span className="kp-type-hint">{c.hint}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ===================== 2. МАТЕРІАЛ ===================== */}
      {step === 'material' && ct && (
        <div className="kp-window">
          <div className="kp-toolbar">
            <button className="btn btn-secondary btn-sm" onClick={() => setStep('order')} disabled={!!matEdit}>← Назад</button>
            <div className="kp-title">{ct.label}</div>
            {matEdit ? (
              <div className="kp-matname">
                <input className="form-control" aria-label="Назва матеріалу" placeholder="Назва матеріалу" value={matEdit.draft.name}
                  onChange={e => editDraft({ name: e.target.value })} />
                <ManufacturerSelect value={matEdit.draft.manufacturer || ''} onChange={v => editDraft({ manufacturer: v })} />
                {ct.materialTypes.length > 1 && (
                  <select className="form-control" aria-label="Різновид" value={matEdit.draft.type} onChange={e => editDraft({ type: e.target.value as any })}>
                    {ct.materialTypes.map(t => <option key={t} value={t}>{materialLabel(t)}</option>)}
                  </select>
                )}
              </div>
            ) : (
              <select className="form-control kp-matsel" aria-label="Матеріал" value={settings.material_id || 0}
                onChange={e => { const id = +e.target.value || undefined; const m = materials.find(x => x.id === id); setSettings(s => ({ ...s, material_id: id, coating: m?.coating_options?.[0], color: m?.color_options?.[0] })); }}>
                <option value={0}>— Оберіть матеріал з бази —</option>
                {/* Каталог: виробник → назва форми (власні матеріали позначені) */}
                {Array.from(new Set(typeMaterials.map(mfOf))).sort((a, b) => (a === 'Без виробника' ? 1 : b === 'Без виробника' ? -1 : a.localeCompare(b, 'uk'))).map(g => (
                  <optgroup key={g} label={g}>
                    {typeMaterials.filter(m => mfOf(m) === g).sort((a, b) => a.name.localeCompare(b.name, 'uk')).map(m => <option key={m.id} value={m.id}>{m.name}{isOwn(m) ? ' — власний' : ''}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
            {canEditMaterials && (
              <div className="kp-matbtns" role="group" aria-label="Довідник матеріалів">
                {matEdit ? (
                  <>
                    <span className="kp-editbadge">{matEdit.mode === 'edit' ? 'Редагування' : matEdit.mode === 'copy' ? 'Копія' : 'Новий матеріал'}</span>
                    <button className="btn btn-primary btn-sm" onClick={saveMaterial} disabled={!!busy || !matEdit.draft.name.trim()}>{busy === 'mat' ? 'Збереження…' : 'Зберегти'}</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setMatEdit(null)} disabled={!!busy}>Скасувати</button>
                  </>
                ) : (
                  <>
                    <button className="btn btn-secondary btn-sm" onClick={startNewMaterial} title="Створити новий запис у базі матеріалів">Новий</button>
                    {user?.role === 'admin' && <button className="btn btn-secondary btn-sm" onClick={() => setLibOpen(true)} title="Скопіювати позиції з каталогу ROOFKIT у свій каталог">+ З каталогу ROOFKIT</button>}
                    {material && <span className={`badge ${isGlobal(material) ? 'badge-blue' : isOwn(material) ? 'badge-green' : 'badge-orange'}`} title={isOwn(material) ? 'Матеріал вашого кабінету' : 'Матеріал каталогу: щоб змінити, створіть копію'}>{isGlobal(material) ? 'Каталог ROOFKIT' : isOwn(material) ? 'Мій каталог' : `Виробник: ${material.owner_name || '—'}`}</span>}
                    {canEditThis(material) && <button className="btn btn-secondary btn-sm" onClick={() => material && setMatEdit({ mode: 'edit', draft: { ...material } })} title="Перейти в режим редагування поточного матеріалу">Дозволити редагування</button>}
                    <button className="btn btn-secondary btn-sm" onClick={() => material && setMatEdit({ mode: 'copy', draft: { ...material, id: 0, name: `${material.name} (копія)` } })} disabled={!material} title="Створити новий матеріал копіюванням поточного">Копіювати</button>
                    {canEditThis(material) && <button className="btn btn-danger btn-sm" onClick={deleteMaterial} disabled={!!busy} title="Прибрати матеріал з бази">Видалити</button>}
                  </>
                )}
              </div>
            )}
            <button className="btn btn-primary" onClick={() => materialNext()} disabled={!material || !!busy || !ct.ready || !!matEdit}>
              {busy === 'apply' ? 'Застосовую…' : 'Далі →'}
            </button>
          </div>

          {!ct.ready && <div className="alert alert-warning">Тип розрахунку «{ct.label}» ще в розробці — оберіть інший тип або поверніться пізніше.</div>}
          {!typeMaterials.length && <div className="alert alert-info">У вашому каталозі немає матеріалів типу «{ct.label}». {canEditMaterials ? 'Скопіюйте їх з каталогу ROOFKIT або натисніть «Новий».' : 'Зверніться до адміністратора.'}
            {user?.role === 'admin' && <div style={{ marginTop: 8 }}><button className="btn btn-primary btn-sm" onClick={() => setLibOpen(true)}>+ З каталогу ROOFKIT</button></div>}</div>}
          {libOpen && ct && <LibraryPicker calcTypes={ct.materialTypes} onClose={() => setLibOpen(false)} onCopied={async () => { const ms = await materialsApi.list(); setMaterials(ms.profiles); }} />}

          {(matEdit || material) && (
            <div className="kp-material">
              <MaterialPanel m={matEdit ? matEdit.draft : material!} ct={ct.key} settings={settings} setSettings={setSettings}
                edit={!!matEdit} onChange={editDraft} />
              <section className="kp-pane kp-dobor">
                <h3 className="kp-h3">Доборні елементи</h3>
                <div className="table-wrap">
                  <table className="kp-table">
                    <thead><tr><th>Найменування</th><th title="Ділити навпіл — сопряження двох скатів">1/2</th><th>Довжина, м</th><th>Нахлест, м</th></tr></thead>
                    <tbody>
                      {EDGE_TYPES.filter(e => e.key !== 'none').map(e => (
                        <tr key={e.key} className="kp-kit"><td>&lt;{e.label}&gt;</td><td></td><td>-</td><td>-</td></tr>
                      ))}
                      {accessories.map(a => (
                        <tr key={a.id}>
                          <td>{a.name}</td>
                          <td><input type="checkbox" readOnly checked={['ridge', 'hip', 'valley'].includes(a.calc_rule)} aria-label="1/2" /></td>
                          <td>{m3(a.working_length)}</td><td>{m3(a.default_overlap)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-xs text-muted">Комплекти в кутових дужках &lt;…&gt; присвоюються сторонам ската. Перелік доборних редагується в довіднику.</div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ===================== 3. СКАТ ===================== */}
      {step === 'slope' && (
        <div className="kp-window">
          <div className="kp-toolbar">
            <div className="kp-btnpair">
              <button className="btn btn-secondary btn-sm" onClick={() => setStep('material')}>Назад</button>
              <button className="btn btn-secondary btn-sm" onClick={() => setStep('material')} title="Вихідні дані матеріалу">Вих. дані</button>
            </div>
            <div className="kp-counter"><span>{ct?.facade ? 'ФАСАД' : 'СКАТ'}:</span><b>{slopeNo}</b></div>
            {active && (
              <>
                <div className="kp-radio" role="radiogroup" aria-label="Напрямок укладки">
                  {(ct?.key === 'siding'
                    ? [['left_right', 'Знизу вгору'], ['right_left', 'Згори вниз']] as const       // сайдинг — горизонтальні ряди
                    : [['left_right', 'Зліва направо'], ['right_left', 'Справа наліво']] as const).map(([v, l]) => (
                    <label key={v}><input type="radio" checked={active.laying_direction === v}
                      onChange={() => run('dir', async () => { await patchSlope(active.id, { laying_direction: v }); })} /> {l}</label>
                  ))}
                </div>
                <label className="kp-field kp-field-name">Назва
                  <input key={`n${active.id}`} className="form-control" defaultValue={active.name}
                    onBlur={e => e.target.value.trim() && e.target.value !== active.name && run('name', async () => { await patchSlope(active.id, { name: e.target.value.trim() }, true); })} />
                </label>
              </>
            )}
            <div className="kp-tools">
              <button className={`btn btn-sm ${cutouts ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setCutouts(v => !v)} disabled={!active || pts.length < 3} title={ct?.facade ? 'Вікна, двері та інші вирізи у фасаді' : 'Режим «Вирізи»'}>{ct?.facade ? 'Вікна / двері' : 'Вирізи'}</button>
              <button className="btn btn-secondary btn-sm" onClick={() => active && duplicateSlope(active)} disabled={!active || !!busy} title="Копіювати скат (з розкладкою) і вставити одразу після нього">Копіювати скат</button>
              <button className="btn btn-secondary btn-sm" onClick={() => active && mirrorSlope(active)} disabled={!active || pts.length < 3} title="Зеркально відобразити і додати в кінець">Дзеркально</button>
              <button className="btn btn-secondary btn-sm" onClick={clearSlope} disabled={!active} title="Очистити поле">Очистити</button>
              <button className="btn btn-secondary btn-sm" onClick={addSlope} disabled={!!busy} title="Додати скат">+ Скат</button>
              {!showExplorer && <button className="btn btn-secondary btn-sm" onClick={() => setShowExplorer(true)}>Провідник</button>}
            </div>
            <div className="kp-btnpair">
              <button className="btn btn-primary btn-sm" onClick={showLayout} disabled={!active || pts.length < 3 || !!busy}>{busy === 'calc' ? 'Розрахунок…' : 'Розрахунок'}</button>
              <button className="btn btn-secondary btn-sm" onClick={openSpec} disabled={!slopes.length || !!busy}>{busy === 'spec' ? 'Рахуємо…' : 'Специф.'}</button>
            </div>
          </div>

          <div className={`kp-slope${showExplorer ? ' with-explorer' : ''}${panelRight ? ' side-right' : ''}`}>
            {/* Ліва панель: шаблони → після вводу — таблиця сторін і доборних */}
            <aside className="kp-left">
              {sideBtn}
              {!active ? (
                <div className="text-sm text-muted">Немає скатів. <button className="btn btn-primary btn-sm" onClick={addSlope}>Додати скат</button></div>
              ) : pts.length < 3 ? (
                <>
                  <div className="kp-h3">Шаблони скатів</div>
                  <div className="kp-tpls">
                    {TEMPLATES.map(t => (
                      <button key={t.id} type="button" className="kp-tpl" title={t.name}
                        onClick={() => setTpl({ t, v: Object.fromEntries(t.params.map(p => [p.key, p.auto ? '' : String(p.default)])) })}>
                        <svg viewBox="0 0 40 28" width="40" height="28" aria-hidden="true"><polygon points={templateIconPoints(t)} fill="var(--clr-brand-pale)" stroke="currentColor" strokeWidth="1.4" /></svg>
                      </button>
                    ))}
                  </div>
                  <div className="text-xs text-muted" style={{ marginTop: 8 }}>
                    Або намалюйте контур мишею: клік — вершина, права кнопка / Enter — замкнути, Ctrl+Z — скасувати сторону.
                    Готовий контур змінюйте, перетягуючи вершини лівою кнопкою (крок 1 см, з Shift — 1 мм).
                  </div>
                </>
              ) : cutouts ? (
                <>
                  <div className="kp-h3">{ct?.facade ? 'Вікна, двері та вирізи' : 'Вирізи'}</div>
                  {holes.length ? (
                    <table className="kp-table">
                      <thead><tr><th>№</th><th>Ш × В, м</th><th>X, Y</th><th></th></tr></thead>
                      <tbody>
                        {holes.map((h, i) => {
                          const xs = h.map(p => p[0]), ys = h.map(p => p[1]);
                          return (
                            <tr key={i}>
                              <td>{i + 1}</td>
                              <td>{m3(Math.max(...xs) - Math.min(...xs))}×{m3(Math.max(...ys) - Math.min(...ys))}</td>
                              <td>{m3(Math.min(...xs))}; {m3(Math.min(...ys))}</td>
                              <td><button className="kp-x" onClick={() => removeHole(i)} aria-label={`Видалити виріз ${i + 1}`}>×</button></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : <div className="text-xs text-muted">Вирізів немає.</div>}
                  <div className="kp-hole-kinds" role="radiogroup" aria-label="Форма вирізу">
                    {HOLE_SHAPES.map(k => (
                      <button key={k.key} type="button" role="radio" aria-checked={holeKind === k.key} title={k.label}
                        className={`kp-hole-kind${holeKind === k.key ? ' on' : ''}`} onClick={() => setHoleKind(k.key)}>
                        <svg viewBox="0 0 40 30" width="40" height="30" aria-hidden="true">
                          {k.key === 'rect' && <rect x="8" y="5" width="24" height="20" />}
                          {k.key === 'circle' && <circle cx="20" cy="15" r="10" />}
                          {k.key === 'triangle' && <path d="M6 26 H34 L20 4 Z" />}
                          {k.key === 'rtril' && <path d="M8 26 H32 L8 4 Z" />}
                          {k.key === 'rtrir' && <path d="M8 26 H32 V4 Z" />}
                          {k.key === 'trapezoid' && <path d="M5 25 H35 L27 6 H13 Z" />}
                          {k.key === 'dormer' && <path d="M9 27 H31 V13 L20 4 L9 13 Z" />}
                        </svg>
                        <span>{k.label}</span>
                      </button>
                    ))}
                  </div>
                  {ct?.facade && (
                    <div className="kp-hole-presets">
                      <span>Швидко:</span>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setHoleKind('rect'); setHole(v => ({ ...v, y: '0.900', w: '1.200', h: '1.400' })); }}>Вікно 1.2×1.4</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setHoleKind('rect'); setHole(v => ({ ...v, y: '0.000', w: '0.900', h: '2.100' })); }}>Двері 0.9×2.1</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setHoleKind('rect'); setHole(v => ({ ...v, y: '0.000', w: '2.500', h: '2.200' })); }}>Ворота 2.5×2.2</button>
                    </div>
                  )}
                  <div className="kp-holeform">
                    {[{ k: 'x', label: 'X лів. краю', def: '1.000' }, { k: 'y', label: 'Y низу', def: '1.000' }, ...HOLE_SHAPES.find(x => x.key === holeKind)!.fields].map(f => (
                      <label key={f.k}>{f.label}, м<input className="form-control" inputMode="decimal" value={hole[f.k] ?? f.def} onChange={e => setHole(v => ({ ...v, [f.k]: e.target.value }))} /></label>
                    ))}
                  </div>
                  <button className="btn btn-secondary btn-sm" onClick={addHole} style={{ width: '100%' }}>Додати виріз</button>
                  <div className="text-xs text-muted" style={{ marginTop: 6 }}>X, Y — лівий нижній кут габариту вирізу від лівого нижнього кута ската. Вирізи не мають виходити за скат і перетинатися. Листи над вирізом на всю ширину розриваються (економія), інші — вирізаються при монтажі.</div>
                </>
              ) : (
                <>
                  <div className="kp-sides-head"><span>Розмір, м</span><span>Доборний елемент</span></div>
                  {pts.map((a, i) => (
                    <div key={i} className="kp-side">
                      <b>{sideLetter(i)} =</b>
                      <input key={`${active.id}-${editorRev}-${i}-${a[0]},${a[1]}-${pts[(i + 1) % pts.length].join(",")}`} className="kp-side-len" inputMode="decimal" aria-label={`Довжина сторони ${sideLetter(i)}, м`}
                        defaultValue={m3(sideLengthMm(a, pts[(i + 1) % pts.length]))}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        onBlur={e => setSide(i, e.target.value)} />
                      <select className="form-control form-control-sm" value={edgeTypes[i]} aria-label={`Доборний елемент сторони ${sideLetter(i)}`}
                        style={{ boxShadow: edgeTypes[i] !== 'none' ? `inset 3px 0 0 ${edgeColor(edgeTypes[i], theme)}` : undefined }}
                        onChange={e => setEdge(i, e.target.value as EdgeType)}>
                        {(['none', ...EDGE_TYPES.filter(e => e.key !== 'none').map(e => e.key)] as EdgeType[]).map(k => <option key={k} value={k}>{doborLabel(k)}</option>)}
                      </select>
                    </div>
                  ))}
                  <div className="text-xs text-muted" style={{ marginTop: 6 }}>Розмір сторони можна ввести тут або клацнувши по стороні на кресленні. Клік по вершині — ввести її координати X / Y або внутрішній кут. Вершину можна перетягнути мишею (крок 1 см, із Shift — 1 мм).</div>
                  <dl className="kp-mini">
                    <dt>Площа ската</dt><dd>{f2(polyArea(pts) / 1e6, 3)} м²</dd>
                    {holes.length > 0 && <><dt>Вирізи</dt><dd>{holes.length} шт</dd></>}
                    <dt>Матеріал</dt><dd>{materials.find(m => m.id === active.material_profile_id)?.name || '—'}</dd>
                  </dl>
                </>
              )}
            </aside>

            <div className="kp-canvas">
              {active && (
                <SlopeEditor key={`${active.id}:${editorRev}`} bare slope={active} calcResult={null}
                  onPolygonChange={onPolygonChange} edgeTypes={edgeTypes} holes={holes} />
              )}
            </div>
            {explorer}
          </div>
        </div>
      )}

      {/* ===================== 4. СХЕМА УКЛАДКИ ===================== */}
      {step === 'layout' && active && (
        <div className="kp-window">
          <div className="kp-toolbar">
            <div className="kp-btnpair">
              <button className="btn btn-secondary btn-sm" onClick={() => goStep('slope')}>Назад</button>
              <button className="btn btn-secondary btn-sm" onClick={() => setStep('material')}>Вих. дані</button>
            </div>
            <div className="kp-counter"><span>{ct?.facade ? 'ФАСАД' : 'СКАТ'}:</span><b>{slopeNo}</b></div>
            <button className="btn btn-secondary btn-sm" onClick={() => layoutGo(-1)} disabled={activeIdx <= 0 || !!busy} aria-label="Попередній скат">◀</button>
            <button className="btn btn-secondary btn-sm" onClick={() => layoutGo(1)} disabled={activeIdx >= slopes.length - 1 || !!busy} aria-label="Наступний скат">▶</button>
            <label className="kp-field">Карнизний звис К, мм
              <input key={`k${active.id}`} className="form-control" type="number" min={0} max={500} defaultValue={active.eave_overhang}
                onBlur={e => +e.target.value !== active.eave_overhang && setSlopeK(+e.target.value)} />
            </label>
            <div className="kp-tools">
              <button className="btn btn-secondary btn-sm" onClick={() => duplicateSlope(active)} disabled={!!busy} title="Копіювати скат (з розкладкою) і вставити одразу після нього">Копіювати скат</button>
              <button className="btn btn-secondary btn-sm" onClick={() => window.print()}>Друк</button>
              <button className="btn btn-secondary btn-sm" onClick={() => saveImg([active], 'png', `${project?.name || 'ROOFKIT'} - ${active.name}`)} disabled={!!imgBusy || !active.calc_result} title="Зберегти схему цього ската як зображення PNG">{imgBusy === 'png' ? '…' : 'PNG'}</button>
              <button className="btn btn-secondary btn-sm" onClick={() => saveImg([active], 'jpg', `${project?.name || 'ROOFKIT'} - ${active.name}`)} disabled={!!imgBusy || !active.calc_result} title="Зберегти схему цього ската як зображення JPG">{imgBusy === 'jpg' ? '…' : 'JPG'}</button>
              {!showExplorer && <button className="btn btn-secondary btn-sm" onClick={() => setShowExplorer(true)}>Провідник</button>}
            </div>
            <div className="kp-btnpair">
              {activeIdx < slopes.length - 1
                ? <button className="btn btn-primary btn-sm" onClick={() => layoutGo(1)} disabled={!!busy}>Далі</button>
                : <button className="btn btn-primary btn-sm" onClick={addSlope} disabled={!!busy}>+ Скат</button>}
              <button className="btn btn-secondary btn-sm" onClick={openSpec} disabled={!!busy}>{busy === 'spec' ? 'Рахуємо…' : 'Специф.'}</button>
            </div>
          </div>

          <div className={`kp-slope${showExplorer ? ' with-explorer' : ''}${panelRight ? ' side-right' : ''}`}>
            <aside className="kp-left">
              <div className="kp-left-head"><div className="kp-h3">{active.name} · {slopeNo}</div>{sideBtn}</div>
              <div ref={setShiftHost} className="kp-shift-host" />
            </aside>

            <div className="kp-layout-main">
              {!res ? (
                <div className="empty-state"><div>Скат ще не розраховано.</div>
                  <button className="btn btn-primary" onClick={showLayout} disabled={pts.length < 3 || !!busy}>Розрахувати</button></div>
              ) : res.errors?.length ? (
                <div className="alert alert-error">{res.errors.map((e, i) => <div key={i}>{e}</div>)}</div>
              ) : (
                <>
                  {optMsg && <div className="alert alert-success">{optMsg}</div>}
                  {res.warnings?.map((w, i) => <div key={i} className="alert alert-warning">{w}</div>)}
                  {!!res.tech_errors?.length && (
                    <div className="alert alert-error kp-tech-err">
                      <b>Технологічні помилки розкрою — такі листи завод не виготовить:</b>
                      {res.tech_errors.map((e, i) => <div key={i}>{e}</div>)}
                    </div>
                  )}
                  <LayoutScheme calcResult={res as any} polygonPoints={pts} holes={holes} slopeName={active.name}
                    jointY={res.joint_y_mm ?? null} jointRange={res.joint_range_mm ?? null} onJointChange={mm => setJoint(mm)}
                    jointStep={jointStep} shiftX={res.layout_shift_mm ?? 0} onShiftX={mm => setShift(mm)} onReset={resetLayout}
                    rowsDiv={res.rows_user ?? 0} rowLen={res.row_len_mm ?? 0} onRowsDiv={d => setRowsDiv(d)}
                    vShift={res.v_shift_mm ?? 0} onVShift={mm => setVShift(mm)} waveStep={res.wave_step_mm ?? 0}
                    sheetEdits={active.sheet_edits} onEdits={e => saveEdits(active.id, e)}
                    shiftPanelTarget={shiftHost} onOptimize={optimize}
                    overlay={<div className="ls-sides">
                      {pts.map((a, i) => (
                        <span key={i} className="ls-side"><b>{sideLetter(i)}</b> = {m3(sideLengthMm(a, pts[(i + 1) % pts.length]))}</span>
                      ))}
                      {holes.map((h, i) => {
                        const xs = h.map(p => p[0]), ys = h.map(p => p[1]);
                        return <span key={`h${i}`} className="ls-side">Виріз №{i + 1}: {m3(Math.max(...xs) - Math.min(...xs))} × {m3(Math.max(...ys) - Math.min(...ys))}</span>;
                      })}
                    </div>} />
                  <div className="kp-infobar">
                    <dl>
                      <dt>Замовлення</dt><dd>№{settings.order_no} від {dateUa(settings.order_date)}</dd>
                      <dt>Lmax реальна / стандартна, м</dt><dd>{m3(res.max_real_length_mm)} / {m3(res.max_std_length_mm)}</dd>
                      <dt>Площа ската, м²</dt><dd>{f2(res.slope_area_m2, 3)}</dd>
                      <dt>Точність округлення, м</dt><dd>{m3(res.rounding_mm)}</dd>
                      <dt>Карнизний звис (К), м</dt><dd>{m3(active.eave_overhang)}</dd>
                    </dl>
                    <dl>
                      <dt>Скат №</dt><dd>{slopeNo} · {active.name}</dd>
                      <dt>Погонні метри</dt><dd>{f2(res.running_m, 3)}</dd>
                      <dt>Площа листів корисна / повна, м²</dt><dd>{f2(res.useful_area_m2, 3)} / {f2(res.total_full_area_m2, 3)}</dd>
                      <dt>Укладка</dt><dd>{active.laying_direction === 'left_right' ? 'зліва направо' : 'справа наліво'}</dd>
                      <dt>Тип розрахунку</dt><dd>{modeName(res.mode)}</dd>
                      <dt>Відсоток відходів</dt><dd><b>{f2(res.waste_pct, 1)}%</b></dd>
                    </dl>
                  </div>
                  {res.cutting?.length ? <CuttingTable rows={res.cutting} /> : null}
                </>
              )}
            </div>
            {explorer}
          </div>
        </div>
      )}

      {/* ===================== 5. СПЕЦИФІКАЦІЯ ===================== */}
      {step === 'spec' && (
        <Specification project={project} settings={settings} slopes={slopes} material={material} items={specItems}
          projectId={projectId} onBack={() => goStep('slope')} onMaterial={() => setStep('material')}
          onSaveSettings={patch => saveSettings(patch).then(() => undefined)}
          onOpenFlashing={onOpenFlashing ? id => onOpenFlashing(id, projectId) : undefined} />
      )}

      {/* Вікно шаблону: схема + розміри, м */}
      {tpl && (
        <div className="kp-modal" role="dialog" aria-modal="true" aria-label={tpl.t.name} onClick={() => setTpl(null)}>
          <div className="kp-modal-box" onClick={e => e.stopPropagation()}>
            <div className="kp-modal-head"><span className="kp-counter"><b>{slopeNo}</b></span><span>{tpl.t.name}</span>
              <button className="kp-x" onClick={() => setTpl(null)} aria-label="Закрити">×</button></div>
            <div className="kp-modal-body">
              <TemplateSketch t={tpl.t} values={tpl.v} focus={tplFocus} />
              <div className="kp-modal-fields">
                <div className="kp-h3">Розмір, м:</div>
                {tpl.t.params.map((p, i) => (
                  <label key={p.key}><span>{p.label}</span>
                    <input className="form-control" inputMode="decimal" autoFocus={i === 0} value={tpl.v[p.key] ?? ''}
                      placeholder={p.auto ? `авто: ${(Math.round(p.auto(templateNums(tpl.t, tpl.v)) * 1000) / 1000).toString().replace('.', ',')}` : undefined}
                      onFocus={() => setTplFocus(p.key)} onBlur={() => setTplFocus(null)}
                      onChange={e => setTpl(v => v && ({ ...v, v: { ...v.v, [p.key]: e.target.value } }))}
                      onKeyDown={e => e.key === 'Enter' && applyTemplate()} />
                  </label>
                ))}
                {tpl.t.params.some(p => p.auto) && <div className="text-xs text-muted">Поле відступу порожнє — фігура рівнобічна (симетрична). Вкажіть відступ, щоб зробити її несиметричною.</div>}
              </div>
            </div>
            <div className="kp-modal-foot">
              <button className="btn btn-secondary" onClick={() => setTpl(null)}>Скасувати</button>
              <button className="btn btn-primary" onClick={applyTemplate}>OK</button>
            </div>
          </div>
        </div>
      )}

      {/* Контекстне меню провідника */}
      {menu && menuSlope && (
        <div className="kp-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 260) }} role="menu" onClick={e => e.stopPropagation()}>
          <button role="menuitem" onClick={() => { setMenu(null); duplicateSlope(menuSlope); }}>Копіювати скат</button>
          <button role="menuitem" onClick={() => { setClip(menuSlope); setMenu(null); }}>Копіювати в буфер</button>
          <button role="menuitem" onClick={() => { setMenu(null); mirrorSlope(menuSlope); }} disabled={(menuSlope.polygon_points?.length || 0) < 3}>Зеркально відобразити</button>
          <button role="menuitem" onClick={() => { setMenu(null); cutSlope(menuSlope); }}>Вирізати</button>
          <button role="menuitem" onClick={() => { setMenu(null); pasteSlope(menuSlope.id, 'before'); }} disabled={!clip}>Вставити «перед»</button>
          <button role="menuitem" onClick={() => { setMenu(null); pasteSlope(menuSlope.id, 'after'); }} disabled={!clip}>Вставити «після»</button>
          <button role="menuitem" className="danger" onClick={() => { setMenu(null); deleteSlope(menuSlope); }}>Видалити</button>
        </div>
      )}
    </div>
  );
}

// ---------- Допоміжне ----------

// Зсув контуру і вирізів так, щоб жодна координата не була від'ємною (лівий нижній кут — на осях)
function normalizeToAxes(pts: Point[], holes: Point[][]): { pts: Point[]; holes: Point[][]; shifted: boolean } {
  if (pts.length < 3) return { pts, holes, shifted: false };
  const minX = Math.min(...pts.map(p => p[0])), minY = Math.min(...pts.map(p => p[1]));
  const dx = minX < 0 ? -minX : 0, dy = minY < 0 ? -minY : 0;
  if (!dx && !dy) return { pts, holes, shifted: false };
  const mv = (p: Point): Point => [Math.round(p[0] + dx), Math.round(p[1] + dy)];
  return { pts: pts.map(mv), holes: holes.map(h => h.map(mv)), shifted: true };
}

function polyArea(p: Point[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return Math.abs(a) / 2;
}

function modeName(m?: string): string {
  switch (m) {
    case 'order': return 'на замовлення';
    case 'fixed': return 'цілими елементами';
    case 'sheetcut': return 'з розкроєм листів';
    default: return m || '—';
  }
}

function CuttingTable({ rows }: { rows: NonNullable<Slope['calc_result']>['cutting'] }) {
  if (!rows?.length) return null;
  return (
    <div className="kp-card">
      <div className="kp-h3">Таблиця розкрою</div>
      <table className="kp-table">
        <thead><tr><th>№ листа</th><th>Довжина листа, м</th><th>Розкроїти на, м</th><th>Залишок, м</th></tr></thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={i} className={c.missing ? 'kp-short' : ''}>
              <td>{c.from === c.to ? c.from : `${c.from}–${c.to}`}</td>
              <td>{m3(c.sheet_length)}</td>
              <td>{c.cuts.map(m3).join(' + ')}</td>
              <td>{c.remainder ? m3(c.remainder) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Вікно матеріалу: ліва частина — параметри (як «Металлочерепица» у КП).
// edit = true — «Дозволити редагування»: параметри довідника стають доступними для зміни.
// Округлення довжин листів для ската: з матеріалу або вибране / введене вручну
// Точність округлення довжин (як у КП: поле зі стрілками ▲▼), у мм. Порожнє — з довідника матеріалу.
function RoundPicker({ value, current, disabled, onChange }: {
  value: number | null; current: number; wave?: number; disabled: boolean; onChange: (mm: number | null) => void;
}) {
  const [text, setText] = useState(value != null ? String(value) : '');
  useEffect(() => { setText(value != null ? String(value) : ''); }, [value]);
  const eff = value ?? current;
  const commit = (raw: string) => {
    if (raw.trim() === '') { if (value != null) onChange(null); return; }
    const v = Math.round(parseFloat(raw.replace(',', '.')));
    if (v >= 1 && v <= 1000) { if (v !== value) onChange(v); } else setText(value != null ? String(value) : '');
  };
  const step = (d: number) => { const v = Math.max(1, Math.min(1000, (eff < 5 && d > 0 ? 0 : eff) + d)); setText(String(v)); onChange(v); };
  return (
    <div className="kp-round">
      <input className="form-control" inputMode="numeric" value={text} placeholder={`${current} (довідник)`} disabled={disabled}
        aria-label="Точність округлення, мм" onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'ArrowUp') { e.preventDefault(); step(5); } if (e.key === 'ArrowDown') { e.preventDefault(); step(-5); } }}
        onBlur={e => commit(e.target.value)} />
      <div className="kp-spin">
        <button type="button" onClick={() => step(5)} disabled={disabled} aria-label="Більше на 5 мм">▲</button>
        <button type="button" onClick={() => step(-5)} disabled={disabled} aria-label="Менше на 5 мм">▼</button>
      </div>
      {value != null && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(null)} title="Повернути значення з довідника">↺</button>}
    </div>
  );
}

function MaterialPanel({ m, ct, settings, setSettings, edit, onChange }: {
  m: MaterialProfile; ct: string; settings: ProjectSettings;
  setSettings: React.Dispatch<React.SetStateAction<ProjectSettings>>;
  edit: boolean; onChange: (patch: Partial<MaterialProfile>) => void;
}) {
  const fixed = ct === 'piece' || ct === 'sheet';
  const ranges = rangesOf(m);
  const round = m.round_step || m.cut_step || 10;
  const num = (k: 'k' | 'pk') => (
    <input className="form-control" type="number" min={0} max={500} value={settings[k] ?? 0}
      onChange={e => setSettings(s => ({ ...s, [k]: +e.target.value }))} />
  );
  // Поле довідника: показ у метрах (як у КП), зберігання в мм
  const rk = `${m.id || 'new'}`;
  const mf = (key: keyof MaterialProfile, value: number | undefined, unit: 'm' | 'num' = 'm', extra?: (v: number) => Partial<MaterialProfile>) => (
    edit ? (
      <input key={`${rk}-${String(key)}`} className="form-control kp-editable" inputMode="decimal"
        defaultValue={value == null || (key === 'max_std_length' && !value) ? '' : unit === 'm' ? m3(value) : String(value)}
        placeholder={key === 'max_std_length' ? 'авто' : undefined}
        onBlur={e => {
          if (e.target.value.trim() === '' && key === 'max_std_length') { onChange({ max_std_length: null as any }); return; }
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (!Number.isFinite(v)) return;
          const val = unit === 'm' ? Math.round(v * 1000) : v;
          onChange({ [key]: val, ...(extra ? extra(val) : {}) } as Partial<MaterialProfile>);
        }} />
    ) : <input className="form-control" readOnly value={unit === 'm' ? m3(value) : String(value ?? '')} />
  );
  const setRange = (i: number, j: 0 | 1, mm: number) => {
    const next = ranges.map(r => [...r] as [number, number]);
    next[i][j] = mm;
    onChange({ forbidden_lengths: next });
  };

  return (
    <section className={`kp-pane kp-matpane${edit ? ' kp-editing' : ''}`}>
      <div className="kp-matgrid">
        <MaterialSketch wave={ct === 'tile'} />
        <div className="kp-params">
          <label>Перекриття конькове ПК, мм{num('pk')}</label>
          <label>Перекриття замкове ПЗ, м{mf('length_overlap', m.length_overlap)}</label>
          {ct === 'tile' && <label>Довжина хвилі, м{mf('wave_step', m.wave_step)}</label>}
          <label>Карнизний звис К, мм{num('k')}</label>
          {ct === 'falts' && (
            <label title="Стики сусідніх картин зсуваються на цю величину — у шаховому порядку. 0 — усі стики на одній лінії">
              Величина зміщення (розбіжка), мм
              <input className="form-control" type="number" min={0} max={5000} step={50} value={settings.stagger ?? 400}
                onChange={e => setSettings(s => ({ ...s, stagger: Math.max(0, +e.target.value || 0) }))} />
            </label>
          )}
          {ct === 'falts' && (
            <label title="У кожного заводу своя мінімальна довжина листа. Порожньо — з картки матеріалу">
              Мінімальна довжина листа, м
              <input className="form-control" type="number" min={0.1} max={20} step={0.05}
                value={settings.falt_min ? settings.falt_min / 1000 : ''} placeholder={m.min_length ? String(m.min_length / 1000) : ''}
                onChange={e => { const v = Math.round((+e.target.value || 0) * 1000); setSettings(s => ({ ...s, falt_min: v > 0 ? v : null })); }} />
            </label>
          )}
          <label>Повна ширина листа, м{mf('full_width', m.full_width, 'm', v => ({ side_overlap: Math.max(0, v - (m.useful_width || 0)) }))}</label>
          <label>Корисна ширина листа, м{mf('useful_width', m.useful_width, 'm', v => ({ side_overlap: Math.max(0, (m.full_width || 0) - v) }))}</label>
          {fixed && <label>Довжина листа, м{mf('max_length', m.max_length, 'm', v => ({ min_length: v }))}</label>}
        </div>
      </div>

      <div className="kp-matrow">
        <fieldset className="kp-fieldset">
          <legend>Напрямок укладки</legend>
          {([['left_right', 'зліва направо'], ['right_left', 'справа наліво']] as const).map(([v, l]) => (
            <label key={v}><input type="radio" checked={settings.direction === v} onChange={() => setSettings(s => ({ ...s, direction: v }))} /> {l}</label>
          ))}
        </fieldset>
      </div>

      {!fixed && (
        <div className="kp-supply">
          <div className="kp-supply-col on">
            <div className="kp-supply-title">НА ЗАМОВЛЕННЯ</div>
            <div className="kp-params kp-params-2">
              <label>Lmax, м{mf('max_length', m.max_length)}</label>
              <label>Lmin, м{mf('min_length', m.min_length)}</label>
              {edit
                ? <label>Округлення в довіднику, мм{mf('round_step', round, 'num')}</label>
                : <label>Точність округлення, мм
                    <RoundPicker value={settings.round_step ?? null} current={round} wave={ct === 'tile' ? (m.wave_step || 0) : 0} disabled={false}
                      onChange={mm => setSettings(s => ({ ...s, round_step: mm }))} />
                  </label>}
              {(m.max_std_length || (edit && ct === 'tile')) ? <label>Lmax стандартна, м{mf('max_std_length', m.max_std_length)}</label> : null}
            </div>
            <div className="kp-check"><input type="checkbox" readOnly checked={ranges.length > 0} /> Враховувати діапазони невиконуваних розмірів листів</div>
            {(ranges.length > 0 || edit) && (
              <table className="kp-table kp-ranges">
                <thead><tr><th></th><th>«від», м</th><th>«до», м</th>{edit && <th></th>}</tr></thead>
                <tbody>
                  {ranges.map((r, i) => (
                    <tr key={`${rk}-r${i}-${ranges.length}`}>
                      <td>{i + 1}</td>
                      {edit ? ([0, 1] as const).map(j => (
                        <td key={j}><input className="kp-cell" inputMode="decimal" defaultValue={m3(r[j])}
                          onBlur={e => { const v = parseFloat(e.target.value.replace(',', '.')); if (Number.isFinite(v)) setRange(i, j, Math.round(v * 1000)); }} /></td>
                      )) : <><td>{m3(r[0])}</td><td>{m3(r[1])}</td></>}
                      {edit && <td><button className="kp-x" onClick={() => onChange({ forbidden_lengths: ranges.filter((_, k) => k !== i) })} aria-label="Видалити діапазон">×</button></td>}
                    </tr>
                  ))}
                  {edit && ranges.length < 22 && (
                    <tr><td colSpan={4}><button className="btn btn-ghost btn-sm" onClick={() => onChange({ forbidden_lengths: [...ranges, [0, 0]] })}>+ діапазон</button></td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      <div className="text-xs text-muted">
        {edit ? 'Режим редагування довідника: змініть параметри і натисніть «Зберегти». Розрахунки ідентифікують матеріал за назвою — змінюючи параметри, краще копіюйте матеріал під новою назвою.'
          : 'Параметри матеріалу змінюються кнопкою «Дозволити редагування». ПК, К, напрямок і округлення — параметри цього розрахунку.'}
      </div>
    </section>
  );
}

// Схема профілю з позначеннями ПК, ПЗ, хвиля, К (як у вікні матеріалу КП)
function MaterialSketch({ wave }: { wave: boolean }) {
  const steps = wave ? 7 : 4;
  const d: string[] = [];
  for (let i = 0; i < steps; i++) {
    const x0 = 30 + i * 28, y0 = 150 - i * 16;
    d.push(wave ? `M${x0},${y0} q10,-14 20,-10 l8,-6` : `M${x0},${y0} l28,-16`);
  }
  return (
    <svg className="kp-sketch" viewBox="0 0 260 180" role="img" aria-label="Схема параметрів листа">
      <path d="M20,165 L235,40" stroke="var(--clr-text-3)" strokeWidth="1" strokeDasharray="4 3" fill="none" />
      <path d={d.join(' ')} stroke="var(--clr-brand)" strokeWidth="3" fill="none" />
      <path d="M150,96 l60,-35" stroke="var(--clr-brand)" strokeWidth="3" fill="none" opacity=".55" />
      <line x1="215" y1="58" x2="240" y2="40" stroke="var(--clr-text)" strokeWidth="2" />
      <text x="196" y="30" className="kp-sk-t">ПК</text>
      <text x="140" y="80" className="kp-sk-t">ПЗ</text>
      {wave && <text x="70" y="105" className="kp-sk-t">хвиля</text>}
      <text x="8" y="172" className="kp-sk-t">К</text>
      <line x1="20" y1="165" x2="34" y2="157" stroke="var(--clr-text)" strokeWidth="2" />
    </svg>
  );
}

// ---------- Специфікація (структура КП 8.15, розділ 13.10 ТЗ) ----------
function Specification({ project, settings, slopes, material, items, projectId, onBack, onMaterial, onSaveSettings, onOpenFlashing }: {
  project: Project | null; settings: ProjectSettings; slopes: Slope[]; material?: MaterialProfile;
  items: SpecItem[]; projectId: number; onBack: () => void; onMaterial: () => void;
  onSaveSettings: (patch: Partial<ProjectSettings>) => Promise<void>;
  onOpenFlashing?: (id: number | null) => void;
}) {
  const paperRef = useRef<HTMLElement>(null);
  // Реквізити компанії для шапки (логотип, адреса, телефон, пошта, сайт)
  const firm = useFirm();
  const [saving, setSaving] = useState<'' | 'pdf' | 'xlsx' | 'png' | 'jpg' | 'zip'>('');
  const calcSlopes = () => slopes.filter(s => s.calc_result && !s.calc_result.errors?.length);
  // Схеми скатів — кожен скат окремим зображенням
  const saveAllImg = async (fmt: 'png' | 'jpg') => {
    setSaving(fmt);
    try {
      const { saveEachSlopeImage } = await import('../components/layout/slopeImage');
      await saveEachSlopeImage(calcSlopes(), fmt, project?.name || 'ROOFKIT', project?.name || '');
    } catch (e: any) { alert(e.message || String(e)); }
    finally { setSaving(''); }
  };
  // Весь проект одним архівом: схеми скатів (PNG), специфікація PDF, файл проекту .roofkit
  const saveZipAll = async () => {
    if (!paperRef.current) return;
    setSaving('zip');
    try {
      const { slopesImageBlob, saveZip, imageFileName, fileSafe } = await import('../components/layout/slopeImage');
      const base = fileSafe(`${project?.name || 'ROOFKIT'} №${settings.order_no || projectId}`);
      const files: Record<string, Blob> = {};
      for (const sl of calcSlopes()) {
        let k = `${t('Скати')}/${imageFileName(sl.name, 'png')}`;
        for (let i = 2; files[k]; i++) k = `${t('Скати')}/${imageFileName(`${sl.name} (${i})`, 'png')}`; // i18n-ignore
        files[k] = await slopesImageBlob([sl], 'png', project?.name || '');
      }
      const pdf = await specToPdf(paperRef.current, base, true);
      if (pdf) files[`${base}.pdf`] = pdf;
      files[`${base}.roofkit`] = await projectFileBlob(projectId);
      await saveZip(files, base);
    } catch (e: any) { alert(e.message || String(e)); }
    finally { setSaving(''); }
  };
  // Ручне редагування документа перед друком / PDF / Excel / архівом: текст специфікації правиться
  // прямо на аркуші. Правки — лише в цьому документі (розрахунок не змінюється); «Скинути» повертає як було.
  const [flash, setFlash] = useState<LinkedFlashing[]>([]);   // прив'язані креслення доборів
  const [editDoc, setEditDoc] = useState(false);
  const [docKey, setDocKey] = useState(0);
  const [edited, setEdited] = useState(false);
  const resetDoc = () => {
    if (edited && !window.confirm('Скинути всі ручні правки специфікації?')) return;
    setEdited(false); setEditDoc(false); setDocKey(k => k + 1);
  };
  const save = async (kind: 'pdf' | 'xlsx') => {
    if (!paperRef.current) return;
    setSaving(kind);
    const fname = `${project?.name || 'specification'} №${settings.order_no || projectId}`;
    try { if (kind === 'pdf') await specToPdf(paperRef.current, fname); else await specToExcel(paperRef.current, fname); }
    catch (e: any) { alert(e.message || String(e)); }
    finally { setSaving(''); }
  };
  const calc = slopes.filter(s => s.calc_result && !s.calc_result.errors?.length);
  const sum = (f: (s: Slope) => number) => calc.reduce((a, s) => a + (f(s) || 0), 0);
  const tot = {
    area: sum(s => Number(s.calc_result!.slope_area_m2)),
    useful: sum(s => Number(s.calc_result!.useful_area_m2)),
    full: sum(s => Number(s.calc_result!.total_full_area_m2 ?? s.calc_result!.order_area_m2)),
    pm: sum(s => Number(s.calc_result!.running_m)),
    sheets: sum(s => Number(s.calc_result!.total_sheets)),
  };
  const waste = tot.useful > 0 ? Math.max(0, (tot.useful - tot.area) * 100 / tot.useful) : 0;
  const lengths: Record<number, number> = {};
  calc.forEach(s => s.calc_result!.sheets_by_length.forEach(g => { lengths[g.length_mm] = (lengths[g.length_mm] || 0) + g.count; }));
  const lenRows = Object.entries(lengths).map(([l, c]) => [+l, c]).sort((a, b) => b[0] - a[0]);

  const group = (list: SpecItem[]) => {
    const map: Record<string, SpecItem> = {};
    list.forEach(i => {
      const k = i.name + '|' + i.unit;
      map[k] = map[k] ? { ...map[k], quantity: Number(map[k].quantity) + Number(i.quantity), total: Number(map[k].total) + Number(i.total) }
        : { ...i, quantity: Number(i.quantity), total: Number(i.total) };
    });
    return Object.values(map);
  };
  // У специфікації з добірних елементів і комплектуючих — лише саморізи
  // Саморіз 4.8×35 (для покриття) продається пачками по 250 шт — загальну кількість по проекту округляємо вгору до цілих пачок
  const PACK: { re: RegExp; n: number }[] = [{ re: /4[.,]8\s*[×xх*]\s*35/i, n: 250 }];
  const accItems = group(items.filter(i => i.type !== 'sheet' && /саморіз|саморез|самонаріз|шуруп|screw/i.test(i.name)))
    .map(i => { const p = i.unit === 'шт' && PACK.find(p => p.re.test(i.name)); return p ? { ...i, quantity: Math.ceil(Number(i.quantity) / p.n - 1e-9) * p.n } : i; });
  const ct = calcTypeInfo(settings.calc_type);

  return (
    <div className="kp-window">
      <div className="kp-toolbar">
        <div className="kp-btnpair">
          <button className="btn btn-secondary btn-sm" onClick={onBack}>Назад</button>
          <button className="btn btn-secondary btn-sm" onClick={onMaterial}>Вих. дані</button>
        </div>
        <div className="kp-tools">
          <button className={`btn btn-sm ${editDoc ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setEditDoc(v => !v)}
            title="Виправити будь-який текст чи число прямо в специфікації перед друком / PDF / Excel">{editDoc ? '✓ Готово' : '✎ Редагувати'}</button>
          {edited && <button className="btn btn-ghost btn-sm" onClick={resetDoc} title="Повернути специфікацію як розраховано">↺ Скинути правки</button>}
          <button className="btn btn-secondary btn-sm" onClick={() => window.print()}>🖨 Друк</button>
          <button className="btn btn-primary btn-sm" disabled={!!saving} onClick={() => save('pdf')}>{saving === 'pdf' ? 'Створення PDF…' : 'Зберегти PDF'}</button>
          <button className="btn btn-secondary btn-sm" disabled={!!saving} onClick={() => save('xlsx')}>{saving === 'xlsx' ? 'Створення…' : 'Зберегти Excel'}</button>
          <button className="btn btn-secondary btn-sm" disabled={!!saving} onClick={() => saveAllImg('png')} title="Кожен скат окремим зображенням PNG">{saving === 'png' ? 'Створення…' : 'Скати PNG'}</button>
          <button className="btn btn-secondary btn-sm" disabled={!!saving} onClick={() => saveAllImg('jpg')} title="Кожен скат окремим зображенням JPG">{saving === 'jpg' ? 'Створення…' : 'Скати JPG'}</button>
          <button className="btn btn-secondary btn-sm" onClick={() => downloadProjectFile(projectId, project?.name).catch(e => alert(e.message))} title="Файл проекту (.roofkit) — його можна відкрити в будь-якому кабінеті ROOFKIT: «Мої проекти» → «Відкрити файл»">⭳ Файл проекту</button>
          <button className="btn btn-primary btn-sm" disabled={!!saving} onClick={saveZipAll} title="Один ZIP: схема кожного ската (PNG), специфікація PDF і файл проекту">{saving === 'zip' ? 'Створення архіву…' : '🗜 Весь проект в архіві'}</button>
        </div>
      </div>

      {editDoc && <div className="kp-edit-hint no-print">✎ Режим редагування: клацніть по будь-якому тексту чи числу в специфікації і виправте його. Правки потраплять у друк, PDF, Excel і архів; сам розрахунок не змінюється. Після виходу з «Специфікації» правки скидаються.</div>}
      <article key={docKey} className={`kp-paper${editDoc ? ' kp-paper-edit' : ''}`} ref={paperRef}
        contentEditable={editDoc} suppressContentEditableWarning spellCheck={false}
        onInput={() => setEdited(true)}>
        {/* Шапка: логотип і контакти компанії з «Налаштувань кабінету» */}
        <Letterhead firm={firm} company={settings.company} hintText="Логотип і контакти компанії в шапці специфікації — заповніть у «Налаштування кабінету»." />
        <div className="kp-paper-head">
          <div><span>Постачальник:</span> {settings.company || '—'}</div>
          <div><span>Замовник:</span> {project?.client_name || '—'}{project?.client_phone ? `, ${project.client_phone}` : ''}</div>
          {project?.object_address && <div><span>Об'єкт:</span> {project.object_address}</div>}
        </div>
        <h2 className="kp-paper-title">СПЕЦИФІКАЦІЯ</h2>
        {slopes.some(s => s.calc_result?.tech_errors?.length) && (
          <div className="kp-paper-warn">⚠ Специфікація НЕКОРЕКТНА: є листи, які не можна виготовити (різ біля лінії штампа) — скати: {slopes.filter(s => s.calc_result?.tech_errors?.length).map(s => s.name).join(', ')}</div>
        )}
        <div className="kp-paper-sub">
          <div>Замовлення №{settings.order_no} від {dateUa(settings.order_date)}</div>
          <div>Тип розрахунку: «{ct?.label?.toUpperCase()} НА ЗАМОВЛЕННЯ»</div>
        </div>
        <div className="kp-paper-mat"><span>{(ct?.facade ? 'ФАСАДНИЙ' : 'ПОКРІВЕЛЬНИЙ')} МАТЕРІАЛ:</span> <b>{material?.name || '—'}</b>{material ? ` (${materialLabel(material.type)})` : ''}</div>
        {material && (
          <dl className="kp-paper-params">
            <dt>Повна ширина листа, м</dt><dd>{m3(material.full_width)}</dd>
            <dt>ПК, м</dt><dd>{m3(settings.pk)}</dd>
            <dt>Покриття</dt><dd>{settings.coating || '—'}</dd>
            <dt>Корисна ширина листа, м</dt><dd>{m3(material.useful_width)}</dd>
            <dt>ПЗ, м</dt><dd>{m3(material.length_overlap)}</dd>
            <dt>Колір</dt><dd>{settings.color || '—'}</dd>
            {material.wave_step ? <><dt>Довжина хвилі, м</dt><dd>{m3(material.wave_step)}</dd></> : <><dt>&nbsp;</dt><dd></dd></>}
            <dt>К, м</dt><dd>{m3(settings.k)}</dd>
            <dt>&nbsp;</dt><dd></dd>
            <dt>Макс. реальна довжина листа, м</dt><dd>{m3(material.max_length)}</dd>
            <dt>Макс. стандартна довжина, м</dt><dd>{m3(calc[0]?.calc_result?.max_std_length_mm || material.max_length)}</dd>
          </dl>
        )}

        <table className="kp-table kp-paper-table">
          <thead>
            <tr><th>№ ската</th><th>S ската, м²</th><th>S корисна, м²</th><th>S повна, м²</th><th>Листів, шт</th><th>Відходи, %</th></tr>
          </thead>
          <tbody>
            {slopes.map((s, i) => {
              const r = s.calc_result;
              return (
                <tr key={s.id}>
                  <td>{i + 1}. {s.name}</td>
                  <td>{r ? f2(r.slope_area_m2, 3) : '—'}</td><td>{r ? f2(r.useful_area_m2, 3) : '—'}</td>
                  <td>{r ? f2(r.total_full_area_m2 ?? r.order_area_m2, 3) : '—'}</td>
                  <td>{r ? r.total_sheets : '—'}</td><td>{r ? f2(r.waste_pct, 2) : '—'}</td>
                </tr>
              );
            })}
            <tr className="tr-total"><td>Всього:</td><td>{f2(tot.area, 3)}</td><td>{f2(tot.useful, 3)}</td><td>{f2(tot.full, 3)}</td><td>{tot.sheets}</td><td>{f2(waste, 2)}</td></tr>
          </tbody>
        </table>

        {lenRows.length > 0 && (
          <div className="kp-lens">
            {/* багато довжин — кілька колонок поруч (до 4), щоб не тягнути одну довгу колонку з порожнечею праворуч */}
            <div className="kp-lens-cols">
              {(() => {
                const per = lenRows.length <= 12 ? lenRows.length : Math.max(8, Math.ceil(lenRows.length / 4));
                const chunks: number[][][] = [];
                for (let i = 0; i < lenRows.length; i += per) chunks.push(lenRows.slice(i, i + per));
                return chunks.map((ch, ci) => (
                  <table key={ci} className="kp-table kp-lens-col">
                    <thead><tr><th>Довжина, м</th><th>К-сть, шт</th></tr></thead>
                    <tbody>
                      {ch.map(([l, c]) => <tr key={l}><td>{m3(l)}</td><td>{c}</td></tr>)}
                      {ci === chunks.length - 1 && <tr className="tr-total"><td>Всього</td><td>{lenRows.reduce((a, r) => a + r[1], 0)}</td></tr>}
                    </tbody>
                  </table>
                ));
              })()}
            </div>
            <div className="kp-paper-line">Погонних метрів: <b>{f2(tot.pm, 3)}</b></div>
          </div>
        )}

        {lenRows.length > 0 && (
          <>
            {/* Дані для доставки: вага орієнтовно 4 кг на м² повної площі листів, найдовший лист — для вибору машини */}
            <h3 className="kp-paper-h">ДАНІ ДЛЯ ДОСТАВКИ</h3>
            <dl className="kp-paper-params kp-delivery">
              <dt>Орієнтовна вага, кг</dt><dd>{Math.ceil(tot.full * KG_PER_M2)}</dd>
              <dt>Найдовший лист, м</dt><dd>{m3(lenRows[0][0])}</dd>
              <dt>Листів, шт</dt><dd>{tot.sheets}</dd>
            </dl>
            <div className="kp-paper-line kp-delivery-note">Вага — орієнтовно, {KG_PER_M2} кг на 1 м² повної площі листів ({f2(tot.full, 3)} м²).</div>{/* i18n-ignore (tpl) */}
          </>
        )}

        {calc.some(s => s.calc_result?.cutting?.length) && (
          <>
            <h3 className="kp-paper-h">ТАБЛИЦЯ РОЗКРОЮ</h3>
            {calc.filter(s => s.calc_result?.cutting?.length).map(s => (
              <div key={s.id}><div className="kp-paper-line">{s.name}</div><CuttingTable rows={s.calc_result!.cutting} /></div>
            ))}
          </>
        )}

        <h3 className="kp-paper-h">САМОРІЗИ — ЗАГАЛЬНА КІЛЬКІСТЬ</h3>
        <table className="kp-table kp-paper-table">
          <thead><tr><th>Найменування</th><th>Од.</th><th>Кількість</th></tr></thead>
          <tbody>
            {accItems.map(i => (
              <tr key={i.name + i.unit}><td>{i.name}</td><td>{i.unit}</td><td>{Number(i.quantity).toFixed(i.unit === 'шт' ? 0 : 2)}</td></tr>
            ))}
          </tbody>
        </table>
        <ProjectFlashings projectId={projectId} onOpen={onOpenFlashing} onLoaded={setFlash} blocks={false} />
        {(settings.extra_items || []).length > 0 && (
          <>
            <h3 className="kp-paper-h">ДОДАТКОВІ ПОЗИЦІЇ</h3>
            <table className="kp-table kp-paper-table">
              <thead><tr><th>Найменування</th><th>Од.</th><th>Кількість</th></tr></thead>
              <tbody data-no-i18n>
                {(settings.extra_items || []).map((r, i) => (
                  <tr key={i}><td>{r.name}</td><td>{r.unit}</td><td>{r.qty != null ? r.qty : ''}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {/* Схеми скатів з параметрами, далі креслення доборів — одним переліком */}
        <SpecSchemes slopes={calc} orderNo={settings.order_no} orderDate={settings.order_date} />
        {flash.filter(f => f.data.items?.length).map(f => <FlashingBlock key={f.id} f={f} />)}
        {settings.spec_note && <div className="kp-paper-note"><b>Примітка:</b> <span data-no-i18n>{settings.spec_note}</span></div>}
        <div className="kp-paper-sign"><span>Менеджер:</span> {settings.responsible || project?.manager_name || '________________'}</div>
        {!items.length && <div className="alert alert-info">Специфікація порожня: розрахуйте хоча б один скат.</div>}
      </article>
      <SpecExtras settings={settings} onSave={onSaveSettings} />
    </div>
  );
}

// Додаткові позиції і примітка до специфікації (як у КП: те, що програма не рахує — снігозатримувачі, водостік, фарба…)
// Орієнтовна вага покрівельного / фасадного листа для розрахунку доставки
const KG_PER_M2 = 4;

function SpecExtras({ settings, onSave }: { settings: ProjectSettings; onSave: (p: Partial<ProjectSettings>) => Promise<void> }) {
  type Row = { name: string; unit: string; qty: string };
  const toRows = () => (settings.extra_items || []).map(r => ({ name: r.name, unit: r.unit, qty: r.qty != null ? String(r.qty) : '' }));
  const [rows, setRows] = useState<Row[]>(toRows);
  const [note, setNote] = useState(settings.spec_note || '');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { setRows(toRows()); setNote(settings.spec_note || ''); }, [settings.extra_items, settings.spec_note]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i: number, k: keyof Row, v: string) => setRows(rs => rs.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const save = async () => {
    setBusy(true);
    try {
      await onSave({
        extra_items: rows.filter(r => r.name.trim()).map(r => {
          const q = parseFloat(r.qty.replace(',', '.'));
          return { name: r.name.trim(), unit: r.unit.trim(), qty: Number.isFinite(q) ? q : null };
        }),
        spec_note: note.trim(),
      });
    } catch (e: any) { alert(e.message || String(e)); }
    finally { setBusy(false); }
  };
  const count = (settings.extra_items || []).length + (settings.spec_note ? 1 : 0);
  return (
    <div className="kp-spec-extra no-print">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(o => !o)}>
        {open ? '▾' : '▸'} Додаткові позиції і примітка{count ? ` (${count})` : ''}
      </button>
      {open && (
        <div className="kp-spec-extra-body">
          <table className="kp-table">
            <thead><tr><th>Найменування</th><th>Од.</th><th>Кількість</th><th></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td><input className="form-control" value={r.name} maxLength={200} placeholder="Снігозатримувач трубчастий 3 м" onChange={e => set(i, 'name', e.target.value)} /></td>
                  <td style={{ width: 90 }}><input className="form-control" value={r.unit} maxLength={20} placeholder="шт" onChange={e => set(i, 'unit', e.target.value)} /></td>
                  <td style={{ width: 110 }}><input className="form-control" inputMode="decimal" value={r.qty} onChange={e => set(i, 'qty', e.target.value)} /></td>
                  <td style={{ width: 40 }}><button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} aria-label="Видалити рядок">✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn-secondary btn-sm" disabled={rows.length >= 30} onClick={() => setRows(rs => [...rs, { name: '', unit: 'шт', qty: '' }])}>+ Додати позицію</button>
          <label className="kp-spec-note">Примітка до специфікації
            <textarea className="form-control" rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Збереження…' : 'Зберегти'}</button>
        </div>
      )}
    </div>
  );
}
