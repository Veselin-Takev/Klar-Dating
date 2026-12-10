import { klarStorage } from '../lib/userScopedStorage';
import { useEffect, useMemo, useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { TrendingUp, MessageCircle } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { parseSentimentHistory, type SentimentChartPoint } from "../lib/storageParsers";

type TooltipProps = { active?: boolean; payload?: Array<{ payload: SentimentChartPoint }>; label?: string };

function SentimentTooltip({ active, payload, label }: TooltipProps) {
  if (active && payload && payload.length) {
    const first = payload[0];
    if (!first) return null;
    const val = first.payload.sentiment;
    let text = "Okay";
    let emoji = "🤔";
    if (val === "positive") { text = "Super"; emoji = "😍"; }
    if (val === "negative") { text = "Zäh"; emoji = "😬"; }

    return (
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 p-3 rounded-xl shadow-lg">
        <p className="text-xs text-stone-500 mb-1">{label}</p>
        <p className="text-sm font-bold text-brand dark:text-brand-light flex items-center gap-2">
          <span className="text-xl">{emoji}</span> {text}
        </p>
      </div>
    );
  }
  return null;
}

export function SentimentAnalyticsWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const sync = () => setStorageTick(prev => prev + 1);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, [activeUid, authLoading]);

  const { data, uiError } = useMemo(() => {
    if (authLoading || !activeUid) return { data: [] as SentimentChartPoint[], uiError: null };
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return parseSentimentHistory(klarStorage.getItem("klar_chat_sentiment_history"));
  }, [activeUid, authLoading, storageTick]);

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm flex flex-col relative z-10 overflow-hidden">
      {uiError && <div className="p-3 mb-3 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}
      <div className="flex items-start justify-between w-full mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <TrendingUp size={20} className="text-brand dark:text-brand-light" />
            Gesprächsqualität Trend
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Entwicklung deiner Chat-Vibes über die Zeit
          </p>
        </div>
        <div className="w-10 h-10 rounded-full bg-brand/10 dark:bg-brand-light/10 flex items-center justify-center">
          <MessageCircle size={20} className="text-brand dark:text-brand-light" />
        </div>
      </div>

      {data.length > 0 ? (
        <div className="w-full h-[220px] min-h-[220px] mt-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" className="dark:stroke-stone-700" />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 10, fill: '#9ca3af' }}
                dy={10}
              />
              <YAxis
                domain={[1, 3]}
                ticks={[1, 2, 3]}
                axisLine={false}
                tickLine={false}
                tickFormatter={(val) => val === 3 ? "Gut" : val === 2 ? "Okay" : "Zäh"}
                tick={{ fontSize: 10, fill: '#9ca3af' }}
              />
              <Tooltip content={<SentimentTooltip />} cursor={{ stroke: '#4F46E5', strokeWidth: 1, strokeDasharray: '3 3' }} />
              <Line
                type="monotone"
                dataKey="value"
                stroke="#4F46E5"
                strokeWidth={3}
                dot={{ r: 4, fill: '#4F46E5', strokeWidth: 2, stroke: '#fff' }}
                activeDot={{ r: 6, fill: '#4F46E5', stroke: '#fff', strokeWidth: 2 }}
                animationDuration={1500}
                animationEasing="ease-out"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="py-8 px-4 text-center bg-stone-50 dark:bg-stone-900/50 rounded-2xl border border-dashed border-stone-200 dark:border-stone-700 mt-1">
          <MessageCircle size={28} className="mx-auto mb-2 text-stone-400 opacity-60" />
          <p className="text-sm font-medium text-stone-700 dark:text-stone-300">Noch kein Gesprächs-Trend verfügbar</p>
          <p className="text-xs mt-1 text-stone-500 dark:text-stone-400 max-w-xs mx-auto">
            Ab zwei ausgewerteten Chat-Verläufen siehst du hier, wie sich deine Gesprächsqualität entwickelt.
          </p>
        </div>
      )}
    </div>
  );
}
