import { klarStorage } from '../lib/userScopedStorage';
import { fetchDatePlans } from '../lib/datePlans';
import { useAuth } from '../lib/AuthContext';
import { melde } from '../lib/fehler';
import { useState, useEffect } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { Link } from 'react-router';

function parseDateSafe(raw: unknown): Date | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const deMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed);
    const d = deMatch
      ? new Date(Number(deMatch[3]), Number(deMatch[2]) - 1, Number(deMatch[1]))
      : new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

interface BannerState {
  uid: string;
  pastDate: { date: string; matchName: string } | null;
  dismissed: boolean;
}

export function DashboardDateBanner() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [bannerState, setBannerState] = useState<BannerState | null>(null);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    let active = true;
    void fetchDatePlans().then(dates => {
      if (!active) return;
      const savedLogs = klarStorage.getItem('klar_reflection_logs');
      let logs: Array<{ date?: unknown }> = [];
      if (savedLogs) {
        try {
          const parsed: unknown = JSON.parse(savedLogs);
          logs = Array.isArray(parsed) ? parsed.filter((value): value is { date?: unknown } => !!value && typeof value === 'object' && !Array.isArray(value)) : [];
        } catch {
          logs = [];
        }
      }
      const reflectedDays = new Set<string>();
      for (const l of logs) {
        const parsedLogDate = parseDateSafe(l.date);
        if (parsedLogDate) reflectedDays.add(toDayKey(parsedLogDate));
      }
      const nowMs = Date.now();
      const past24hDates = dates.filter(d => {
        const parsed = parseDateSafe(d.date);
        return parsed !== null && (nowMs - parsed.getTime()) / (1000 * 60 * 60) > 24;
      });
      const unreflected = past24hDates.find(pd => {
        const parsed = parseDateSafe(pd.date);
        return parsed !== null && !reflectedDays.has(toDayKey(parsed));
      });
      if (unreflected && typeof unreflected.matchName === 'string' && unreflected.matchName.trim()) {
        setBannerState({
          uid: activeUid,
          pastDate: { date: unreflected.date, matchName: unreflected.matchName },
          dismissed: false,
        });
      } else {
        setBannerState({ uid: activeUid, pastDate: null, dismissed: false });
      }
    }).catch((err: unknown) => {
      if (active) melde('DashboardDateBanner', err);
    });
    return () => { active = false; };
  }, [activeUid, authLoading]);

  const activeBanner = activeUid && bannerState && bannerState.uid === activeUid ? bannerState : null;
  if (!activeBanner || activeBanner.dismissed || !activeBanner.pastDate) return null;

  return (
    <div className="bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800 rounded-xl p-4 flex items-start sm:items-center justify-between gap-4 shadow-sm mb-6">
      <div className="flex items-start sm:items-center gap-3">
        <div className="p-2 bg-indigo-100 dark:bg-indigo-800/50 rounded-full text-indigo-600 dark:text-indigo-400 shrink-0">
          <AlertCircle size={20} aria-hidden="true" />
        </div>
        <div>
          <h4 className="text-sm font-semibold text-indigo-900 dark:text-indigo-100">Ausstehende Date-Reflexion</h4>
          <p className="text-xs text-indigo-700 dark:text-indigo-300 mt-0.5">Dein Date mit {activeBanner.pastDate.matchName} ist über 24 Stunden her. Nimm dir einen Moment Zeit für dein Journal.</p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link to="/rituals" className="px-3 py-1.5 bg-indigo-600 text-white text-xs font-medium rounded-lg hover:bg-indigo-700 transition-colors">
          Jetzt reflektieren
        </Link>
        <button
          type="button"
          aria-label="Hinweis schließen"
          onClick={() => setBannerState(prev => (prev ? { ...prev, dismissed: true } : prev))}
          className="p-1.5 text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-200 transition-colors"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

