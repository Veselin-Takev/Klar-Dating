import { klarStorage } from '../lib/userScopedStorage';
import { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Terminal, CheckCircle2, AlertCircle, Activity } from 'lucide-react';
import { motion } from 'motion/react';
import { useAuth } from '../lib/AuthContext';
import { parseAdminSystemEvents, type AdminSystemEvent } from '../lib/storageParsers';

export function AdminSystemManagementWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const [initTime] = useState(() => new Date().toISOString());

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const syncState = () => setStorageTick(prev => prev + 1);
    window.addEventListener('klar-maintenance-mode', syncState);
    window.addEventListener('storage', syncState);
    return () => {
      window.removeEventListener('klar-maintenance-mode', syncState);
      window.removeEventListener('storage', syncState);
    };
  }, [activeUid, authLoading]);

  const { isMaintenance, systemEvents } = useMemo(() => {
    if (authLoading || !activeUid) {
      return { isMaintenance: false, systemEvents: [] as AdminSystemEvent[] };
    }
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return {
      isMaintenance: klarStorage.getItem('klar_maintenance_mode') === 'true',
      systemEvents: parseAdminSystemEvents(klarStorage.getItem('klar_system_events'), initTime),
    };
  }, [activeUid, authLoading, initTime, storageTick]);

  const toggleMaintenance = () => {
    if (authLoading || !activeUid) return;
    const newState = !isMaintenance;
    const trimmedReason = maintenanceReason.trim();
    if (newState) {
      klarStorage.setItem('klar_maintenance_mode', 'true');
    } else {
      klarStorage.removeItem('klar_maintenance_mode');
    }

    const newEvent: AdminSystemEvent = {
      id: Date.now().toString(),
      type: newState ? 'warn' : 'info',
      message: `Wartungsmodus ${newState ? 'aktiviert' : 'deaktiviert'}${newState && trimmedReason ? `: ${trimmedReason}` : ''}`,
      time: new Date().toISOString()
    };

    const updated = [newEvent, ...systemEvents].slice(0, 15);
    klarStorage.setItem('klar_system_events', JSON.stringify(updated));
    setStorageTick(prev => prev + 1);

    // Dispatch system-wide event
    window.dispatchEvent(new CustomEvent('klar-maintenance-mode', {
      detail: newState ? { active: true, message: trimmedReason || undefined } : 'off'
    }));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-stone-800 p-4 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700">
        <div className="flex flex-col mb-4">
          <h2 className="font-bold text-stone-900 dark:text-white mb-2 flex items-center gap-2">
            <ShieldAlert className="text-amber-500" size={20} />
            Echtzeit Systemsteuerung
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-400 mb-4">
            Globale Flags und Notfallschalter. Ein aktivierter Wartungsmodus blockiert den Zugang für alle nicht-Admin User sofort.
          </p>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 bg-stone-50 dark:bg-stone-900/50 p-4 rounded-xl border border-stone-100 dark:border-stone-700">
            <div className="flex-1 min-w-0">
              <label htmlFor="admin-maintenance-reason" className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-1 block">Wartungsgrund</label>
              <input
                id="admin-maintenance-reason"
                type="text"
                disabled={isMaintenance}
                placeholder="Grund (z.B. Datenbank-Migration)"
                value={maintenanceReason}
                onChange={(e) => setMaintenanceReason(e.target.value)}
                className="w-full bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-lg px-3 py-2 text-sm disabled:opacity-50"
              />
            </div>
            <div className="flex flex-col sm:items-end shrink-0">
              <motion.button
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={toggleMaintenance}
                className={`w-full sm:w-auto justify-center px-5 py-2 rounded-xl font-medium text-sm flex items-center gap-2 transition-colors ${
                  isMaintenance
                    ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-sm shadow-rose-500/20'
                    : 'bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-500/20'
                }`}
              >
                {isMaintenance ? 'Wartung stoppen' : 'Wartung erzwingen'}
              </motion.button>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-stone-800 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700 overflow-hidden">
        <div className="p-4 border-b border-stone-100 dark:border-stone-700 flex justify-between items-center bg-stone-50/50 dark:bg-stone-900/20">
          <h2 className="font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Terminal size={18} className="text-stone-500" />
            Kritische Systemereignisse (Live)
          </h2>
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="text-xs font-medium text-stone-500 uppercase tracking-wide">Live</span>
          </div>
        </div>
        <div className="divide-y divide-stone-100 dark:divide-stone-700/50">
          {systemEvents.map(event => (
            <div key={event.id} className="p-4 flex items-start gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors">
              <div className="mt-0.5">
                {event.type === 'error' ? <AlertCircle size={16} className="text-rose-500" /> :
                 event.type === 'warn' ? <Activity size={16} className="text-amber-500" /> :
                 <CheckCircle2 size={16} className="text-emerald-500" />}
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium text-stone-800 dark:text-stone-200">{event.message}</p>
                <p className="text-xs text-stone-500 mt-1">
                  {Number.isNaN(new Date(event.time).getTime()) ? '—' : new Date(event.time).toLocaleString()}
                </p>
              </div>
            </div>
          ))}
          {systemEvents.length === 0 && (
            <div className="p-6 text-center text-stone-500 text-sm">Keine Ereignisse verzeichnet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
