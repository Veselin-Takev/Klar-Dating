import { authFetch } from '../lib/authFetch';
import type { AnonymizedComplianceRecord } from '../server/platform/auditComplianceExport';

export interface ComplianceAuditQuery {
  kind?: 'all' | 'cancel' | 'withdraw';
  limit?: number;
}

export async function fetchComplianceAuditLogs(
  query: ComplianceAuditQuery = {},
): Promise<AnonymizedComplianceRecord[]> {
  const params = new URLSearchParams();
  if (query.kind) params.set('kind', query.kind);
  if (query.limit) params.set('limit', String(query.limit));
  const res = await authFetch(`/api/admin/compliance-audit?${params.toString()}`);
  if (!res.ok) throw new Error(`Audit query failed (${res.status})`);
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Ungültige Audit-Antwort vom Server.');
  }
  const data = parsed && typeof parsed === 'object' ? (parsed as { records?: AnonymizedComplianceRecord[] }) : {};
  return Array.isArray(data.records) ? data.records : [];
}

export async function downloadComplianceAuditCSV(options: {
  kind?: 'all' | 'cancel' | 'withdraw';
  delimiter?: ';' | ',';
} = {}): Promise<string> {
  const delimiter = options.delimiter ?? ';';
  const records = await fetchComplianceAuditLogs({ kind: options.kind ?? 'all', limit: 100 });
  const headers = [
    'Audit-ID',
    'Rechtsgrundlage',
    'Eingang',
    'Vertrag',
    'Typ',
    'Nachweis',
    'Status',
    'Integrität',
  ];
  const escape = (val: string) => {
    const raw = String(val ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.map(escape).join(delimiter),
    ...records.map((r) =>
      [
        r.auditId,
        r.legalBasis,
        r.receivedAtLocal,
        r.contract,
        r.cancellationType,
        r.statutoryConfirmationStatus,
        r.processingStatus,
        r.integrityHash,
      ]
        .map(escape)
        .join(delimiter),
    ),
  ];
  const csv = `\uFEFF${lines.join('\r\n')}`;
  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filename = `klar-compliance-audit-${localDate}.csv`;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return filename;
}
