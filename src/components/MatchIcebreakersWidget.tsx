import { AuthenticatedProfileImage } from "./AuthenticatedProfileImage";
import { useState } from "react";
import { MessageCircle, Sparkles, Send, RefreshCw } from "lucide-react";
import { Link } from "react-router";

interface IcebreakerProfile {
  id: string;
  name: string;
  age: number;
  interests: string[];
  photoUrl?: string;
}

function buildIcebreakerOptions(profile: IcebreakerProfile): string[] {
  const firstInterest = profile.interests[0];
  const secondInterest = profile.interests[1];
  return [
    firstInterest
      ? `Hi ${profile.name}! Ich sehe, du magst ${firstInterest} — was begeistert dich daran am meisten?`
      : `Hi ${profile.name}! Was war das Schönste an deiner bisherigen Woche?`,
    secondInterest
      ? `Hey ${profile.name}, bei ${secondInterest} bin ich sofort neugierig: Welchen Tipp würdest du jemandem geben?`
      : `Hey ${profile.name}, wenn du morgen spontan einen freien Nachmittag hättest, wie würdest du ihn verbringen?`,
    `Hallo ${profile.name}! Dein Profil wirkt richtig entspannt — worauf freust du dich aktuell am meisten?`,
  ];
}

export function MatchIcebreakersWidget({ profiles = [] }: { profiles?: IcebreakerProfile[] }) {
  const [variantByProfile, setVariantByProfile] = useState<Record<string, number>>({});

  const generateNew = (id: string) => {
    setVariantByProfile(prev => ({
      ...prev,
      [id]: ((prev[id] ?? 0) + 1) % 3,
    }));
  };

  const verbindungen = profiles.slice(0, 3);

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full">
      <div className="flex items-center gap-2 mb-4">
        <MessageCircle size={20} className="text-brand" />
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">Icebreaker-Vorschläge</h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Passende Einstiege für deine aktiven Verbindungen</p>
        </div>
      </div>

      <div className="space-y-4 overflow-y-auto max-h-80 pr-2">
        {verbindungen.map(profile => {
          const options = buildIcebreakerOptions(profile);
          const currentIdx = variantByProfile[profile.id] ?? 0;
          const suggestion = options[currentIdx % options.length] ?? options[0];

          return (
            <div key={profile.id} className="bg-stone-50 dark:bg-stone-800/50 p-4 rounded-2xl border border-stone-100 dark:border-stone-700">
              <div className="flex items-center gap-3 mb-3">
                <AuthenticatedProfileImage src={profile.photoUrl || ""} alt={profile.name} className="w-10 h-10 rounded-full object-cover" />
                <div className="flex-1">
                  <span className="font-medium text-sm text-stone-900 dark:text-stone-100">{profile.name}</span>
                  <span className="text-xs text-stone-500 block">Neue Verbindung</span>
                </div>
              </div>

              <div className="bg-white dark:bg-stone-800 border border-brand/20 rounded-xl p-3 text-sm text-stone-700 dark:text-stone-300 relative group">
                <Sparkles size={14} className="absolute top-3 right-3 text-brand opacity-50" />
                <p className="pr-6 italic">"{suggestion}"</p>

                <div className="flex gap-2 mt-3">
                  <Link
                    to={`/chat/${profile.id}`}
                    className="flex-1 py-1.5 bg-brand text-white rounded-lg text-xs font-medium flex items-center justify-center gap-1 hover:opacity-90 transition-opacity"
                  >
                    <Send size={12} /> Senden
                  </Link>
                  <button
                    type="button"
                    aria-label="Neue Vorschläge erzeugen"
                    onClick={() => generateNew(profile.id)}
                    className="px-3 py-1.5 bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 rounded-lg text-xs font-medium hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors flex items-center justify-center"
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
