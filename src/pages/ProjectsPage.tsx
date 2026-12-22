// ============================================
// ArtBudTrading Roof Calculator
// pages/ProjectsPage.tsx — Список проектів
// ============================================

import React, { useEffect, useState } from 'react';
import { Project, projectsApi, openProjectFile, downloadProjectFile } from '../api/client';
import { calcTypeInfo } from '../components/roof/calcTypes';
import { openKprFile } from '../api/kpr';

interface Props { onOpenProject: (id: number) => void; }

const STATUS_LABELS: Record<string, [string, string]> = {
  draft:      ['Чернетка',     'badge-gray'],
  calculated: ['Розраховано',  'badge-blue'],
  sent:       ['Відправлено',  'badge-green'],
  archived:   ['Архів',        'badge-orange'],
};

const ROOF_TYPES = [
  { value: 'gable',    label: 'Двосхилий' },
  { value: 'hip',      label: 'Вальмовий' },
  { value: 'mansard',  label: 'Мансардний' },
  { value: 'shed',     label: 'Односхилий' },
  { value: 'complex',  label: 'Складний' },
];

export default function ProjectsPage({ onOpenProject }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [total,    setTotal]    = useState(0);
  const [search,   setSearch]   = useState('');
  const [loading,  setLoading]  = useState(true);
  const [creating, setCreating] = useState(false);
  const [error,    setError]    = useState('');

  const PER = 20;   // проектів на сторінку
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(total / PER));
  const load = async (q?: string, pg = 1) => {
    setLoading(true);
    setPage(pg);
    try {
      const res = await projectsApi.list({ ...(q ? { search: q } : {}), page: String(pg), limit: String(PER) });
      setProjects(res.data);
      setTotal(res.total);
    } catch (e: any) { setError(e.message); }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    clearTimeout((window as any)._srch);
    (window as any)._srch = setTimeout(() => load(e.target.value), 400);
  };

  // «Файл → Новий» у КП: одразу відкривається вікно реквізитів замовлення і вибору типу розрахунку
  const fileRef = React.useRef<HTMLInputElement>(null);
  const openFile = async (f?: File) => {
    if (!f) return;
    setCreating(true); setError('');
    try {
      // тип файлу — за вмістом, а не за розширенням: .roofkit — JSON, «Кровля Профи» (.kpr) — текст, що починається з номера версії
      const head = new Uint8Array(await f.slice(0, 64).arrayBuffer());
      const firstCh = String.fromCharCode(...Array.from(head).filter(b => b > 32).slice(0, 1));
      const r = /\.kpr$/i.test(f.name) || (firstCh && firstCh !== '{' && /^\d/.test(firstCh)) ? await openKprFile(f) : await openProjectFile(f);
      onOpenProject(r.project.id);
    }
    catch (e: any) { setError(e.message); }
    finally { setCreating(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const createProject = async () => {
    setCreating(true); setError('');
    try {
      const res = await projectsApi.create({ name: 'Новий розрахунок' });
      onOpenProject(res.project.id);
    } catch (e: any) { setError(e.message); }
    setCreating(false);
  };

  const deleteProject = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('Видалити проект?')) return;
    try {
      await projectsApi.delete(id);
      setProjects(prev => prev.filter(p => p.id !== id));
    } catch (e: any) { setError(e.message); }
  };

  // Копія проекту з усіма скатами, розкладкою і специфікацією — з'являється першою в списку
  const copyProject = async (p: Project, e: React.MouseEvent) => {
    e.stopPropagation();
    const name = window.prompt('Назва копії проекту:', `${p.name} (копія)`); // i18n-ignore (tpl)
    if (name === null) return;
    try {
      const r = await projectsApi.copy(p.id, name.trim() || undefined);
      setProjects(prev => [r.project, ...prev]);
    } catch (err: any) { setError(err.message); }
  };

  const fmt = (d: string) => new Date(d).toLocaleDateString('uk-UA');

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Мої проекти</h1>
          <div className="page-subtitle">Всього: {total} проектів</div>
        </div>
        <div className="proj-head-btns">
          <button className="btn btn-secondary btn-lg" onClick={() => fileRef.current?.click()} disabled={creating} title="Відкрити файл проекту ROOFKIT (.roofkit) або файл «Кровля Профи» (.kpr)">📂 Відкрити файл</button>
          <input ref={fileRef} type="file" accept=".roofkit,.json,.kpr,.KPR" hidden onChange={e => openFile(e.target.files?.[0])} />
          <button className="btn btn-primary btn-lg" onClick={createProject} disabled={creating}>
            {creating ? 'Створення…' : '+ Створити розрахунок'}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error mb-4" style={{marginBottom:'16px'}}>⚠ {error}</div>}

      {/* Search */}
      <div className="card" style={{marginBottom:'16px',padding:'12px 16px'}}>
        <input
          className="form-control"
          placeholder="Пошук за назвою проекту або клієнтом…"
          value={search}
          onChange={handleSearch}
        />
      </div>

      {/* Projects table */}
      <div className="card" style={{padding:0,overflow:'hidden'}}>
        <div className="table-wrap">
          <table className="prj-table">
            <thead>
              <tr>
                <th className="prj-no">№</th>
                <th>Назва проекту</th>
                <th>Клієнт</th>
                <th>Об'єкт</th>
                <th>Тип розрахунку</th>
                <th>Менеджер</th>
                <th>Статус</th>
                <th>Оновлено</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} style={{textAlign:'center',padding:'32px',color:'var(--clr-text-3)'}}>
                  Завантаження…
                </td></tr>
              ) : !projects.length ? (
                <tr><td colSpan={9} style={{textAlign:'center',padding:'32px',color:'var(--clr-text-3)'}}>
                  Проектів поки немає. Натисніть «Створити розрахунок»
                </td></tr>
              ) : projects.map(p => {
                const [statusLabel, statusClass] = STATUS_LABELS[p.status] || ['', 'badge-gray'];
                const od = p.settings?.order_date ? p.settings.order_date.split('-').reverse().join('.') : '';
                return (
                  <tr key={p.id} onClick={() => onOpenProject(p.id)}>
                    <td className="prj-no" title={od ? `від ${od}` : undefined}>{p.settings?.order_no || '—'}</td>{/* i18n-ignore (tpl) */}
                    <td className="prj-name" title={p.name}>{p.name}</td>
                    <td title={p.client_phone || undefined}>{p.client_name || '—'}{p.client_phone && <span className="prj-sub"> · {p.client_phone}</span>}</td>
                    <td title={p.object_address || undefined}>{p.object_address || '—'}</td>
                    <td>{calcTypeInfo(p.settings?.calc_type)?.label || ROOF_TYPES.find(t => t.value === p.roof_type)?.label || '—'}</td>
                    <td className="prj-sub">{p.manager_name || '—'}</td>
                    <td><span className={`badge ${statusClass}`}>{statusLabel}</span></td>
                    <td className="prj-sub">{fmt(p.updated_at)}</td>
                    <td className="prj-acts">
                      <button className="btn btn-ghost btn-sm btn-icon" title="Зберегти файл проекту на комп'ютер"
                        onClick={e => { e.stopPropagation(); downloadProjectFile(p.id, p.name).catch(err => setError(err.message)); }}>⭳</button>
                      <button className="btn btn-ghost btn-sm btn-icon" title="Копіювати проект (усі скати, розкладка і специфікація)"
                        onClick={e => copyProject(p, e)}>⧉</button>
                      <button
                        className="btn btn-ghost btn-sm btn-icon"
                        style={{color:'var(--clr-error)'}}
                        onClick={e => deleteProject(p.id, e)}
                        title="Видалити"
                      >✕</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="prj-pager">
            <button className="btn btn-secondary btn-sm" disabled={page <= 1 || loading} onClick={() => load(search, page - 1)}>‹ Новіші</button>
            {Array.from({ length: pages }, (_, i) => i + 1).map(n => (
              <button key={n} className={'btn btn-sm ' + (n === page ? 'btn-primary' : 'btn-secondary')} disabled={loading} onClick={() => load(search, n)}>{n}</button>
            ))}
            <button className="btn btn-secondary btn-sm" disabled={page >= pages || loading} onClick={() => load(search, page + 1)}>Старіші ›</button>
            <span className="prj-pager-info">{`Сторінка ${page} з ${pages}`}</span>{/* i18n-ignore (tpl) */}
          </div>
        )}
      </div>

    </div>
  );
}
