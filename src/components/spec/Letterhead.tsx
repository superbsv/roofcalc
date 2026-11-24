// Шапка документа: логотип і контакти компанії з «Налаштувань кабінету» (специфікація, бланк на гнуття)
import React, { useEffect, useState } from 'react';
import { tenantApi, TenantSettings } from '../../api/client';

export function useFirm() {
  const [firm, setFirm] = useState<TenantSettings | null>(null);
  useEffect(() => { tenantApi.get().then(r => setFirm(r.tenant)).catch(() => setFirm(null)); }, []);
  return firm;
}

export default function Letterhead({ firm, company, hintText }: { firm: TenantSettings | null; company?: string; hintText: string }) {
  if (!firm) return null;
  if (!(firm.logo || firm.doc_address || firm.doc_phone || firm.doc_email || firm.doc_site))
    return <div className="kp-lh-hint no-print" data-html2canvas-ignore>{hintText}</div>;
  return (
    <div className="kp-letterhead">
      {firm.logo && <img className="kp-lh-logo" src={firm.logo} alt="" />}
      <div className="kp-lh-info" data-no-i18n>
        <div className="kp-lh-name">{company || firm.doc_company || firm.name}</div>
        {firm.doc_address && <div>{firm.doc_address}</div>}
        <div className="kp-lh-row">
          {firm.doc_phone && <span>☎ {firm.doc_phone}</span>}
          {firm.doc_email && <span>✉ {firm.doc_email}</span>}
          {firm.doc_site && <span>🌐 {firm.doc_site.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>}
        </div>
      </div>
    </div>
  );
}
