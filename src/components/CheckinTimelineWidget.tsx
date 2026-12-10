import React, { useState, useEffect, useMemo } from 'react';
import { History, Heart, CheckCircle2, Download } from 'lucide-react';
import jsPDF from 'jspdf';
import { klarStorage } from '../lib/userScopedStorage';
import { useAuth } from '../lib/AuthContext';
import { parseDailyCheckins, type DailyCheckinEntry } from '../lib/storageParsers';

function formatCheckinDate(raw: string): string {
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' });
}

export const CheckinTimelineWidget: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const refresh = () => setStorageTick(prev => prev + 1);
    window.addEventListener('klar-daily-checkin-updated', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('klar-daily-checkin-updated', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [activeUid, authLoading]);

  const checkins = useMemo<DailyCheckinEntry[]>(() => {
    if (authLoading || !activeUid) return [];
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return parseDailyCheckins(klarStorage.getItem('klar_daily_checkins'));
  }, [activeUid, authLoading, storageTick]);

  const downloadJournal = () => {
    if (checkins.length === 0) return;
    const doc = new jsPDF();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.text("Klar - Dating Journal", 20, 20);

    doc.setFontSize(12);
    doc.setFont("helvetica", "normal");
    doc.text("Deine persönlichen Reflexionen", 20, 30);

    let yPos = 45;

    checkins.forEach((checkin) => {
      if (yPos > 255) {
        doc.addPage();
        yPos = 20;
      }

      doc.setFont("helvetica", "bold");
      doc.text(formatCheckinDate(checkin.date), 20, yPos);
      yPos += 7;

      doc.setFont("helvetica", "italic");
      doc.text("Gefühl:", 20, yPos);
      doc.setFont("helvetica", "normal");
      const feelingLines = doc.splitTextToSize(checkin.feeling, 145) as string[];
      doc.text(feelingLines, 45, yPos);
      yPos += Math.max(7, feelingLines.length * 6) + 2;

      if (yPos > 265) {
        doc.addPage();
        yPos = 20;
      }

      doc.setFont("helvetica", "italic");
      doc.text("Erwartungen:", 20, yPos);
      doc.setFont("helvetica", "normal");
      const needsLines = doc.splitTextToSize(checkin.needs, 138) as string[];
      doc.text(needsLines, 52, yPos);
      yPos += Math.max(7, needsLines.length * 6) + 10;
    });

    doc.save("klar-dating-journal.pdf");
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 shadow-sm relative">
      <div className="flex items-center gap-2 mb-6 pr-10">
        <History className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
        <h3 className="font-serif text-lg text-stone-900 dark:text-stone-100">Deine Reflexions-Reise</h3>
      </div>
      <button
        type="button"
        onClick={downloadJournal}
        disabled={checkins.length === 0}
        aria-label="Journal als PDF herunterladen"
        className="absolute top-5 right-5 p-2 bg-stone-100 dark:bg-stone-700 text-stone-600 dark:text-stone-200 rounded-full hover:bg-stone-200 dark:hover:bg-stone-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        title="Journal als PDF herunterladen"
      >
        <Download size={16} aria-hidden="true" />
      </button>

      {checkins.length === 0 ? (
        <div className="text-center py-6 px-4 bg-stone-50 dark:bg-stone-900/40 rounded-xl border border-dashed border-stone-200 dark:border-stone-700">
          <p className="text-sm text-stone-600 dark:text-stone-300 font-medium">Noch keine Reflexionen gespeichert</p>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Schließe oben deinen ersten Daily Check-in ab, um deine Reise hier festzuhalten.
          </p>
        </div>
      ) : (
        <div className="relative pl-3 border-l-2 border-stone-100 dark:border-stone-700 space-y-6">
          {checkins.map((checkin) => (
            <div key={checkin.id} className="relative">
              <div className="absolute -left-[1.1rem] top-1 w-3 h-3 rounded-full border-2 border-white dark:border-stone-900 bg-brand dark:bg-brand-light"></div>

              <div className="bg-stone-50 dark:bg-stone-800/50 rounded-xl p-4 border border-stone-100 dark:border-stone-700">
                <span className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 mb-2 block">
                  {formatCheckinDate(checkin.date)}
                </span>

                <div className="space-y-3">
                  <div>
                    <h4 className="text-xs font-medium text-stone-700 dark:text-stone-300 mb-1 flex items-center gap-1">
                      <Heart size={12} className="text-rose-500" aria-hidden="true" /> Gefühl
                    </h4>
                    <p className="text-sm text-stone-600 dark:text-stone-400 italic">"{checkin.feeling}"</p>
                  </div>
                  <div>
                    <h4 className="text-xs font-medium text-stone-700 dark:text-stone-300 mb-1 flex items-center gap-1">
                      <CheckCircle2 size={12} className="text-emerald-500" aria-hidden="true" /> Erwartungen
                    </h4>
                    <p className="text-sm text-stone-600 dark:text-stone-400 italic">"{checkin.needs}"</p>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
