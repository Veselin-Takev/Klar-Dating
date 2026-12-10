import { AuthenticatedProfileImage } from "../components/AuthenticatedProfileImage";
import { Link } from "react-router";
import type { Profile } from "../data";
import { motion, AnimatePresence } from "motion/react";
import { useState, useEffect } from "react";
import { Clock, ShieldCheck, ShieldAlert, Search, Trash2, MessageCircleHeart, Compass } from "lucide-react";
import { fetchWithTimeout } from "../lib/api";
import { useAuth } from "../lib/AuthContext";


interface ChatListProfile extends Pick<Profile, 'id' | 'name' | 'bio' | 'age' | 'photoUrl'> {
  chatId: string;
  updatedAt?: string;
  lastMessage?: string;
  isVerified?: boolean;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function formatChatTimestamp(raw?: string): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}
function parseChatProfile(value: unknown): ChatListProfile | null {
  if (!isRecord(value)) return null;
  const profile = isRecord(value.profile) ? value.profile : {};
  const id = typeof value.id === 'string' ? value.id : '';
  if (!id) return null;
  const updatedAt = typeof value.updatedAt === 'string'
    ? value.updatedAt
    : typeof value.lastMessageAt === 'string'
      ? value.lastMessageAt
      : undefined;
  const lastMessage = typeof value.lastMessage === 'string' && value.lastMessage.trim()
    ? value.lastMessage.trim()
    : undefined;
  return {
    id,
    chatId: id,
    name: typeof profile.name === 'string' && profile.name.trim() ? profile.name : 'Verbindung',
    bio: typeof profile.bio === 'string' ? profile.bio : '',
    age: typeof profile.age === 'number' && Number.isFinite(profile.age) ? profile.age : 0,
    photoUrl: typeof profile.photoUrl === 'string' ? profile.photoUrl : '',
    updatedAt,
    lastMessage,
    isVerified: profile.isVerified === true,
  };
}
function DismissableChat({ profile, onRemove }: { profile: ChatListProfile; onRemove: (id: string) => void }) {
  const formattedTime = formatChatTimestamp(profile.updatedAt);
  return (
    <motion.div
      layout
      initial={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0, overflow: "hidden", marginBottom: 0 }}
      className="relative rounded-2xl mb-4"
    >
      <div className="absolute inset-0 bg-red-500 rounded-2xl flex justify-end items-center px-6">
        <Trash2 className="text-white" size={24} aria-hidden="true" />
      </div>
      <motion.div
        drag="x"
        dragConstraints={{ left: -100, right: 0 }}
        onDragEnd={(_e, { offset, velocity }) => {
          if (offset.x < -80 || velocity.x < -500) {
            onRemove(profile.id);
          }
        }}
        className="relative bg-white dark:bg-stone-800 rounded-2xl shadow-sm border border-stone-200 dark:border-stone-700"
      >
        <Link to={`/chat/${profile.chatId ?? profile.id}`} className="flex items-center gap-4 p-4 hover:border-brand/50 dark:hover:border-brand-light/50 transition-colors group">
          <div className="relative">
            <AuthenticatedProfileImage src={profile.photoUrl} alt={profile.name} className="w-16 h-16 rounded-full object-cover border border-stone-100 dark:border-stone-700" />
          </div>
          <div className="flex-1">
            <div className="flex justify-between items-start mb-1">
              <h3 className="font-medium text-lg text-stone-900 dark:text-stone-100">{profile.name}</h3>
              {formattedTime && (
                <span className="text-xs text-stone-400 dark:text-stone-500">{formattedTime}</span>
              )}
            </div>
            <p className="text-stone-500 dark:text-stone-400 text-sm mb-2 truncate">
              {profile.lastMessage || 'Tippe, um ein Gespräch zu beginnen...'}
            </p>
            <div className="flex items-center gap-1 text-[10px] font-medium text-stone-500 uppercase tracking-wider">
              <Clock size={12} aria-hidden="true" />
              <span>Aktive Verbindung</span>
            </div>
          </div>
          {profile.isVerified && (
            <div className="flex flex-col items-center justify-center">
              <ShieldCheck className="text-brand" size={22} aria-label="Verifizierte Verbindung" />
            </div>
          )}
        </Link>
      </motion.div>
    </motion.div>
  );
}

export default function Chats() {
  const { user, loading: authLoading, profileData } = useAuth();
  const activeUid = user?.uid ?? null;
  const isVerified = profileData?.isVerified === true;
  const [profiles, setProfiles] = useState<ChatListProfile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    fetchWithTimeout('/api/chats', { timeout: 10000, retries: 0 })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json().catch(() => ({ chats: [] }));
      })
      .then((data: unknown) => {
        const chats = isRecord(data) && Array.isArray(data.chats) ? data.chats.map(parseChatProfile).filter((chat): chat is ChatListProfile => chat !== null) : [];
        if (!cancelled) {
          setProfiles(chats);
          setLoadError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProfiles([]);
          setLoadError('Verbindungen konnten gerade nicht geladen werden.');
        }
      })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [retryTick, activeUid, authLoading]);
  const [searchQuery, setSearchQuery] = useState('');

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredProfiles = profiles.filter(p =>
    p.name.toLowerCase().includes(normalizedQuery) ||
    p.bio.toLowerCase().includes(normalizedQuery)
  );
  const handleRemove = (id: string) => setProfiles(p => p.filter(x => x.id !== id));

  return (
    <div className="p-6 h-full overflow-y-auto pb-24 bg-light-bg dark:bg-dark-bg">
      <div className="flex justify-between items-end gap-3 mb-6">
        <h1 className="text-3xl font-serif text-stone-900 dark:text-stone-100">Deine Verbindungen</h1>
        {isVerified ? (
          <Link to="/verifizierung" className="shrink-0 flex items-center gap-1.5 text-brand dark:text-brand-light text-sm font-medium bg-brand/10 dark:bg-brand-light/10 px-3 py-1.5 rounded-full hover:bg-brand/20 dark:hover:bg-brand-light/20 transition-colors">
            <ShieldCheck size={16} aria-hidden="true" /> Verifiziert
          </Link>
        ) : (
          <Link to="/verifizierung" className="shrink-0 flex items-center gap-1.5 text-stone-600 dark:text-stone-300 text-sm font-medium bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-3 py-1.5 rounded-full hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors">
            <ShieldAlert size={16} aria-hidden="true" /> Nicht verifiziert
          </Link>
        )}
      </div>

      <div className="relative mb-6">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search className="h-5 w-5 text-stone-400" aria-hidden="true" />
        </div>
        <input
          type="text"
          aria-label="Nach Namen oder Schlagworten suchen"
          placeholder="Nach Namen oder Schlagworten suchen..."
          className="block w-full pl-10 pr-3 py-3 border border-stone-200 dark:border-stone-700 rounded-xl leading-5 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 placeholder-stone-500 focus:outline-none focus:ring-1 focus:ring-brand focus:border-brand sm:text-sm"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {isLoading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Verbindungen werden geladen">
          {[0, 1].map((key) => (
            <div key={key} className="bg-white dark:bg-stone-800 rounded-2xl p-4 border border-stone-200 dark:border-stone-700 flex items-center gap-4 animate-pulse">
              <div className="w-16 h-16 rounded-full bg-stone-200 dark:bg-stone-700 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-stone-200 dark:bg-stone-700 rounded w-1/3" />
                <div className="h-3 bg-stone-100 dark:bg-stone-700/60 rounded w-2/3" />
              </div>
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div role="alert" className="bg-white dark:bg-stone-800 rounded-3xl p-8 text-center border border-stone-200 dark:border-stone-700 shadow-sm max-w-md mx-auto mt-6">
          <p className="text-sm text-stone-600 dark:text-stone-300 mb-4">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              setLoadError(null);
              setRetryTick((tick) => tick + 1);
            }}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-accent text-on-accent rounded-xl font-medium text-sm hover:bg-accent-strong transition-colors cursor-pointer"
          >
            Erneut versuchen
          </button>
        </div>
      ) : profiles.length === 0 ? (
        <div className="bg-white dark:bg-stone-800 rounded-3xl p-8 text-center border border-stone-200 dark:border-stone-700 shadow-sm max-w-md mx-auto mt-6">
          <div className="w-14 h-14 rounded-2xl bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light flex items-center justify-center mx-auto mb-4">
            <MessageCircleHeart size={28} aria-hidden="true" />
          </div>
          <h2 className="font-serif text-xl text-stone-900 dark:text-stone-100 mb-2">
            Noch keine Verbindungen
          </h2>
          <p className="text-sm text-stone-500 dark:text-stone-400 leading-relaxed mb-6">
            Sobald du im Entdecken-Bereich den ersten Schritt machst oder eine neue Verbindung entsteht, erscheinen deine Gespräche hier.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-accent text-on-accent rounded-xl font-medium text-sm hover:bg-accent-strong transition-colors shadow-sm"
          >
            <Compass size={16} aria-hidden="true" />
            Profile entdecken
          </Link>
        </div>
      ) : filteredProfiles.length === 0 ? (
        <div className="bg-white dark:bg-stone-800 rounded-2xl p-6 text-center border border-stone-200 dark:border-stone-700 shadow-sm">
          <p className="text-sm text-stone-600 dark:text-stone-300 mb-3">
            Keine Verbindung zu „{searchQuery.trim()}“ gefunden.
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-sm font-medium text-brand dark:text-brand-light hover:underline"
          >
            Suche zurücksetzen
          </button>
        </div>
      ) : (
        <div>
          <AnimatePresence>
            {filteredProfiles.map((profile) => (
              <DismissableChat key={profile.id} profile={profile} onRemove={handleRemove} />
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
