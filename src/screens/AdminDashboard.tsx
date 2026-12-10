import { useState, useEffect, useRef } from 'react';
import { Activity, ShieldAlert, CheckCircle2, AlertCircle, Clock, Server, Download, Terminal } from 'lucide-react';
import { getSyncLogs, clearSyncLogs, type SyncLogEntry } from '../lib/offlineQueue';
import { getAppLogs } from '../lib/appLogs';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../lib/AuthContext';
import { CartesianGrid, Tooltip, ResponsiveContainer, ScatterChart, Scatter, XAxis, YAxis, ZAxis } from 'recharts';
import * as d3 from 'd3';
import { SyncBanner } from '../components/SyncBanner';
import { AdminSystemManagementWidget } from '../components/AdminSystemManagementWidget';
import { AdminI18nCoverageWidget } from '../components/AdminI18nCoverageWidget';
import { AdminHealthStatusWidget } from '../components/AdminHealthStatusWidget';
import { AdminLogViewerModal } from '../components/AdminLogViewerModal';
import { AdminComplianceAuditWidget } from '../components/AdminComplianceAuditWidget';
import { PartnerCampaignAdmin } from '../components/PartnerCampaignAdmin';

const DEVICE_TYPES = ['Mobile iOS', 'Mobile Android', 'Desktop Web', 'Tablet', 'Unbekannt'];

interface LatencyPoint {
  name: string;
  latency: number;
}

interface FunctionRuntime {
  name: string;
  status: 'success' | 'warning' | 'error';
  latency: number;
}

function D3LatencyChart({ data }: { data: LatencyPoint[] }) {
  const d3Container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = d3Container.current;
    if (!container || data.length === 0) return;

    // Clear previous SVG
    d3.select(container).selectAll('*').remove();

    const width = container.clientWidth;
    const height = container.clientHeight;
    const margin = { top: 20, right: 20, bottom: 30, left: 40 };
    if (width <= margin.left + margin.right || height <= margin.top + margin.bottom) return;

    const svg = d3.select(container)
      .append('svg')
      .attr('width', width)
      .attr('height', height);

    const x = d3.scalePoint()
      .domain(data.map(d => d.name))
      .range([margin.left, width - margin.right]);

    const y = d3.scaleLinear()
      .domain([0, d3.max(data, d => d.latency) || 0]).nice()
      .range([height - margin.bottom, margin.top]);

    const line = d3.line<LatencyPoint>()
      .x(d => x(d.name) || 0)
      .y(d => y(d.latency));

    // Add Grid
    svg.append('g')
      .attr('class', 'grid')
      .attr('transform', `translate(${margin.left},0)`)
      .call(d3.axisLeft(y).tickSize(-width + margin.left + margin.right).tickFormat(() => ''))
      .attr('stroke-opacity', 0.1);

    // Add X Axis
    svg.append('g')
      .attr('transform', `translate(0,${height - margin.bottom})`)
      .call(d3.axisBottom(x).tickValues(data.filter((_, i) => i % Math.max(1, Math.floor(data.length / 5)) === 0).map(d => d.name)))
      .attr('color', '#888');

    // Add Y Axis
    svg.append('g')
      .attr('transform', `translate(${margin.left},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat(d => `${d}ms`))
      .attr('color', '#888');

    // Add Line
    svg.append('path')
      .datum(data)
      .attr('fill', 'none')
      .attr('stroke', '#10b981')
      .attr('stroke-width', 3)
      .attr('d', line);

    // Add Dots
    svg.selectAll('.dot')
      .data(data)
      .enter()
      .append('circle')
      .attr('class', 'dot')
      .attr('cx', d => x(d.name) || 0)
      .attr('cy', d => y(d.latency))
      .attr('r', 4)
      .attr('fill', '#10b981');

    return () => {
      d3.select(container).selectAll('*').remove();
    };
  }, [data]);

  return <div ref={d3Container} className="w-full h-full" />;
}

function BuildInfoWidget() {
  const [info, setInfo] = useState<{commit?: string, time?: string} | null>(null);
  useEffect(() => {
    let active = true;
    authFetch('/api/admin/build-info')
      .then(async r => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        if (!active || !data || typeof data !== 'object') return;
        const record = data as Record<string, unknown>;
        setInfo({
          commit: typeof record.commit === 'string' ? record.commit : undefined,
          time: typeof record.time === 'string' ? record.time : undefined,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  if (!info) return null;
  const parsedTime = info.time ? new Date(info.time) : null;
  const formattedTime = parsedTime && !Number.isNaN(parsedTime.getTime()) ? parsedTime.toLocaleString() : '—';
  return (
    <div className="text-xs text-stone-500 mb-4 p-4 bg-stone-50 dark:bg-stone-800 rounded-xl">
      Build: {info.commit || 'unbekannt'} ({formattedTime})
    </div>
  );
}

function HiddenDebugHealthCheck() { return null; }
function FailedApiLogWidget() { return null; }
function AuthSessionDiagnosticWidget() { return null; }

export default function AdminDashboard() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'sync' | 'system' | 'compliance' | 'i18n' | 'partners'>('system');
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [averageLatency, setAverageLatency] = useState(0);
  const [functionRuntimes] = useState<FunctionRuntime[]>([]);
  const [showLogViewer, setShowLogViewer] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const fetchLogs = async () => {
      try {
        const storedLogs = user?.uid ? getSyncLogs(user.uid) : [];
        if (!mountedRef.current) return;
        setLogs(storedLogs);
        if (storedLogs.length > 0) {
          const avg = storedLogs.reduce((acc, l) => acc + (typeof l.latencyMs === 'number' && Number.isFinite(l.latencyMs) ? l.latencyMs : 0), 0) / storedLogs.length;
          setAverageLatency(Math.round(avg));
        } else {
          setAverageLatency(0);
        }
      } catch (error) {
        console.warn("Sync-Protokolle konnten nicht geladen werden.", error);
      }
    };
    fetchLogs();

  }, [user?.uid]);

  const handleClearLogs = async () => {
    try {
      await clearSyncLogs();
      if (!mountedRef.current) return;
      setLogs([]);
      setAverageLatency(0);
    } catch (error) {
      console.warn("Sync-Protokolle konnten nicht geleert werden.", error);
    }
  };
  const downloadErrorLogsCSV = () => {
    const csvEscape = (val: string) => {
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const appErrors = getAppLogs(50)
      .filter((entry) => entry.level === 'error' || entry.level === 'warn')
      .map((entry) => [entry.timestamp, entry.level.toUpperCase(), 'app', entry.message.replace(/\s+/g, ' ')]);
    const syncErrors = logs
      .filter((entry) => entry.status !== 'success')
      .map((entry) => {
        const parsed = new Date(entry.timestamp);
        const timestamp = Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '';
        return [timestamp, 'ERROR', entry.type ?? 'sync', `${entry.latencyMs ?? 0}ms`];
      });
    const rows = [
      ['Zeitstempel', 'Stufe', 'Quelle', 'Nachricht'],
      ...appErrors,
      ...syncErrors,
    ];
    const csv = '\uFEFF' + rows.map((row) => row.map(csvEscape).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const now = new Date();
      const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const link = document.createElement('a');
      link.href = url;
      link.download = `klar-fehler-log-${localDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const chartData = logs.filter(l => l.status === 'success').map((l) => {
    const parsed = new Date(l.timestamp);
    return {
      name: Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleTimeString(),
      latency: typeof l.latencyMs === 'number' && Number.isFinite(l.latencyMs) ? l.latencyMs : 0
    };
  }).slice(-20);

  const heatmapData = logs.filter(l => l.status === 'success').map((l, index) => {
    const deviceLabel = l.type ?? 'Unbekannt';
    const rawIdx = DEVICE_TYPES.indexOf(deviceLabel);
    return {
      timeIndex: index % 10,
      deviceTypeIndex: rawIdx >= 0 ? rawIdx : DEVICE_TYPES.length - 1,
      deviceType: deviceLabel,
      latency: typeof l.latencyMs === 'number' && Number.isFinite(l.latencyMs) ? l.latencyMs : 0
    };
  });

  return (
    <div className="flex-1 flex flex-col h-full bg-stone-50 dark:bg-stone-900">
      <div className="flex-none p-4 pb-0 bg-white dark:bg-stone-800 border-b border-stone-200 dark:border-stone-700 z-10 sticky top-0">
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Server className="text-brand" aria-hidden="true" />
              System Administration
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">Enterprise Monitoring & Wartung</p>
          </div>

          <button
            type="button"
            id="btn-open-log-viewer"
            onClick={() => setShowLogViewer(true)}
            className="self-start sm:self-auto flex items-center gap-2 px-3.5 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-stone-100 dark:text-stone-900 text-xs font-semibold hover:opacity-90 transition-opacity shadow-xs cursor-pointer"
          >
            <Terminal size={15} aria-hidden="true" />
            <span>Console & Fehler-Log</span>
          </button>
        </div>

        <div role="tablist" aria-label="Administration" className="flex items-center gap-6 overflow-x-auto hide-scrollbar">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sync'}
            onClick={() => setActiveTab('sync')}
            className={`shrink-0 pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 cursor-pointer ${activeTab === 'sync' ? 'border-brand text-brand dark:border-brand-light dark:text-brand-light' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
          >
            Performance & Sync
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'system'}
            onClick={() => setActiveTab('system')}
            className={`shrink-0 pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 cursor-pointer ${activeTab === 'system' ? 'border-brand text-brand dark:border-brand-light dark:text-brand-light' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
          >
            System-Steuerung
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'compliance'}
            onClick={() => setActiveTab('compliance')}
            id="tab-compliance-audit"
            className={`shrink-0 pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 cursor-pointer ${activeTab === 'compliance' ? 'border-brand text-brand dark:border-brand-light dark:text-brand-light' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
          >
            § 312k BGB Audit & CSV
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'i18n'}
            onClick={() => setActiveTab('i18n')}
            className={`shrink-0 pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 cursor-pointer ${activeTab === 'i18n' ? 'border-brand text-brand dark:border-brand-light dark:text-brand-light' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
          >
            i18n Coverage
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'partners'}
            onClick={() => setActiveTab('partners')}
            id="tab-partner-campaigns"
            className={`shrink-0 pb-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 cursor-pointer ${activeTab === 'partners' ? 'border-brand text-brand dark:border-brand-light dark:text-brand-light' : 'border-transparent text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
          >
            Klar & Partner
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        {/* Real-time External Endpoints & Infrastructure Health Widget */}
        <AdminHealthStatusWidget />

        {activeTab === 'system' && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
            <AdminSystemManagementWidget />
          </div>
        )}

        {activeTab === 'compliance' && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
            <AdminComplianceAuditWidget />
          </div>
        )}

        {activeTab === 'i18n' && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
            <AdminI18nCoverageWidget />
          </div>
        )}

        {activeTab === 'partners' && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
            <PartnerCampaignAdmin />
          </div>
        )}

        {activeTab === 'sync' && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-6">
            <SyncBanner  />
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700">
                <div className="flex items-center gap-2 mb-2 text-stone-500 dark:text-stone-400">
                  <Clock size={18} />
                  <span className="text-xs font-semibold uppercase tracking-wider">Ø Latenz</span>
                </div>
                <div className="text-3xl font-bold text-stone-900 dark:text-white">
                  {averageLatency} <span className="text-sm font-medium text-stone-500">ms</span>
                </div>
              </div>
              <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700">
                <div className="flex items-center gap-2 mb-2 text-stone-500 dark:text-stone-400">
                  <Activity size={18} />
                  <span className="text-xs font-semibold uppercase tracking-wider">Sync Events</span>
                </div>
                <div className="text-3xl font-bold text-stone-900 dark:text-white">
                  {logs.length}
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700 mb-6">
              <h2 className="font-bold text-stone-900 dark:text-white mb-4">Sync-Latenz (Echtzeit)</h2>
              <div className="h-64 w-full">
                {chartData.length > 0 ? (
                  <D3LatencyChart data={chartData} />
                ) : (
                  <div className="h-full flex items-center justify-center text-stone-400 text-sm">
                    Noch keine erfolgreichen Sync-Vorgänge aufgezeichnet.
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700 mb-6">
              <div className="flex items-center gap-2 mb-4">
                <h2 className="font-bold text-stone-900 dark:text-white">Geräte-Latenz Heatmap</h2>
              </div>
              <div className="h-64 w-full">
                {heatmapData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 60 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis type="number" dataKey="timeIndex" name="Zeit (relativ)" hide />
                      <YAxis
                        type="number"
                        dataKey="deviceTypeIndex"
                        name="Gerät"
                        tickFormatter={(val) => DEVICE_TYPES[val] || ''}
                        domain={[0, DEVICE_TYPES.length - 1]}
                        ticks={[0, 1, 2, 3, 4]}
                        tick={{fontSize: 10}}
                      />
                      <ZAxis type="number" dataKey="latency" range={[20, 400]} name="Latenz" />
                      <Tooltip
                        cursor={{strokeDasharray: '3 3'}}
                        formatter={(value, name) => {
                          if (name === 'Latenz') return [`${value} ms`, 'Latenz'];
                          if (name === 'Gerät') return [DEVICE_TYPES[value as number] ?? 'Unbekannt', 'Gerät'];
                          return [value, name];
                        }}
                      />
                      <Scatter name="Latenz" data={heatmapData} fill="#f43f5e" fillOpacity={0.7} />
                    </ScatterChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-stone-400 text-sm">
                    Zu wenig Daten für Heatmap-Visualisierung.
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-stone-800 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700 overflow-hidden mb-6">
              <div className="p-4 border-b border-stone-100 dark:border-stone-700 flex justify-between items-center">
                <h2 className="font-bold text-stone-900 dark:text-white">Letzte Sync-Ereignisse</h2>
                <button type="button" onClick={handleClearLogs} className="text-xs text-stone-500 hover:text-brand transition-colors" aria-label="Protokoll leeren">
                  Protokoll leeren
                </button>
              </div>
              <div className="divide-y divide-stone-100 dark:divide-stone-700">
                {logs.slice().reverse().slice(0, 10).map((log, i) => (
                  <div key={i} className="p-4 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        {log.status === 'success' ? (
                          <CheckCircle2 size={16} className="text-emerald-500" aria-label="Erfolgreich" />
                        ) : (
                          <AlertCircle size={16} className="text-amber-500" aria-label="Fehler" />
                        )}
                        <span className="font-medium text-sm text-stone-900 dark:text-white">
                          {log.type}
                        </span>
                        <span className="text-[10px] bg-stone-100 dark:bg-stone-700 px-1.5 py-0.5 rounded text-stone-500">
                          {log.type ?? 'Unbekannt'}
                        </span>
                      </div>
                      <div className="text-xs text-stone-500">
                        {Number.isNaN(new Date(log.timestamp).getTime()) ? '—' : new Date(log.timestamp).toLocaleString()}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`font-mono text-sm ${log.status === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'}`}>
                        {log.latencyMs} ms
                      </div>
                    </div>
                  </div>
                ))}
                {logs.length === 0 && (
                  <div className="p-8 text-center text-stone-500 text-sm">
                    Keine Ereignisse im Protokoll
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700 mb-6">
              <div className="flex justify-between items-center mb-4">
                <h2 className="font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <Server size={18} /> Cloud Functions & System
                </h2>
                <button
                  type="button"
                  onClick={downloadErrorLogsCSV}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-stone-100 hover:bg-stone-200 dark:bg-stone-700 dark:hover:bg-stone-600 rounded-lg transition-colors"
                >
                  <Download size={14} /> Fehler (24h) als CSV
                </button>
              </div>

              <div className="space-y-3">
                {functionRuntimes.length === 0 ? (
                  <p className="text-sm text-stone-500 dark:text-stone-400 py-4 text-center">
                    Keine Cloud-Function-Messwerte aufgezeichnet.
                  </p>
                ) : (
                  functionRuntimes.map((fn, i) => (
                    <div key={i} className="flex justify-between items-center p-3 rounded-xl bg-stone-50 dark:bg-stone-900/50">
                      <div className="flex items-center gap-3">
                        {fn.status === 'error' ? <AlertCircle size={16} className="text-rose-500" /> :
                         fn.status === 'warning' ? <ShieldAlert size={16} className="text-amber-500" /> :
                         <CheckCircle2 size={16} className="text-emerald-500" />}
                        <span className="font-mono text-sm text-stone-700 dark:text-stone-300">{fn.name}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <span className={`font-mono ${fn.latency > 1000 ? 'text-rose-500' : fn.latency > 500 ? 'text-amber-500' : 'text-emerald-500'}`}>
                          {fn.latency}ms
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="mt-8 pt-8 border-t border-stone-200 dark:border-stone-700">
              <HiddenDebugHealthCheck />
              <FailedApiLogWidget />
              <BuildInfoWidget />
              <AuthSessionDiagnosticWidget />
            </div>
          </div>
        )}
      </div>

      <AdminLogViewerModal isOpen={showLogViewer} onClose={() => setShowLogViewer(false)} />
    </div>
  );
}
