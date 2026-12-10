import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, LogOut, Save, Sparkles, UserCheck } from 'lucide-react';
import { useAuth } from '../lib/AuthContext';
import { sollGateZeigen } from '../lib/gastGrenze';
import { ConsentSettings } from '../components/ConsentSettings';

interface ProfileDraft {
  uid: string | null;
  name?: string;
  bio?: string;
  location?: string;
}

export default function Profile() {
  const { t } = useTranslation();
  const { user, profileData, updateProfileData, logOut } = useAuth();
  const currentUid = user?.uid ?? null;
  const [draft, setDraft] = useState<ProfileDraft>({ uid: currentUid });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeDraft = draft.uid === currentUid ? draft : { uid: currentUid };
  const name = activeDraft.name ?? profileData?.name ?? user?.displayName ?? '';
  const bio = activeDraft.bio ?? profileData?.bio ?? '';
  const location = activeDraft.location ?? profileData?.location ?? '';

  const updateDraftField = (field: 'name' | 'bio' | 'location', value: string) => {
    setDraft(prev => ({
      ...(prev.uid === currentUid ? prev : { uid: currentUid }),
      [field]: value,
    }));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setStatus(null);
    try {
      await updateProfileData({
        name: name.trim(),
        bio: bio.trim(),
        location: location.trim(),
      });
      if (!mountedRef.current) return;
      setDraft({ uid: currentUid });
      setStatus(t('actions.save') + ' ✓');
    } catch (error) {
      if (mountedRef.current && !sollGateZeigen(error, user)) {
        setStatus(t('status.error'));
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <div className="klar-page max-w-2xl mx-auto p-4 sm:p-6 space-y-6 pb-24">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{t('bottomNav.profile')}</h1>
          <p className="text-sm text-muted">{user?.email || (user?.isAnonymous ? t('profileSafety.guestMode') : '')}</p>
        </div>
      </header>

      <section className="klar-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-ink font-medium">
            <UserCheck size={18} className="text-accent" aria-hidden="true" />
            <span>{t('profileSafety.verificationLevel')}</span>
          </div>
          <Link
            to="/verifizierung"
            className="text-sm font-medium text-accent underline"
          >
            {profileData?.isVerified ? t('profileSafety.viewVerification') : t('profileSafety.verifyNow')}
          </Link>
        </div>
        <p className="text-sm text-muted">
          {profileData?.isVerified ? t('profileSafety.verifiedDescription') : t('profileSafety.basicDescription')}
        </p>
      </section>

      <form onSubmit={handleSave} className="klar-card p-5 space-y-4">
        <h2 className="text-lg font-semibold text-ink">{t('profileSafety.profileDetails')}</h2>

        <div className="space-y-1.5">
          <label htmlFor="profile-name" className="block text-sm font-medium text-ink">{t('profileSafety.nameLabel')}</label>
          <input
            id="profile-name"
            type="text"
            maxLength={100}
            value={name}
            onChange={(e) => updateDraftField('name', e.target.value)}
            className="w-full min-h-11 rounded-xl border border-line-ui bg-canvas px-3.5 py-2 text-ink"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-location" className="block text-sm font-medium text-ink">{t('profileSafety.cityLabel')}</label>
          <input
            id="profile-location"
            type="text"
            maxLength={100}
            value={location}
            onChange={(e) => updateDraftField('location', e.target.value)}
            placeholder={t('profileSafety.cityPlaceholder')}
            className="w-full min-h-11 rounded-xl border border-line-ui bg-canvas px-3.5 py-2 text-ink"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-bio" className="block text-sm font-medium text-ink">{t('profileScreen.bio.title')}</label>
          <textarea
            id="profile-bio"
            rows={4}
            maxLength={2000}
            value={bio}
            onChange={(e) => updateDraftField('bio', e.target.value)}
            className="w-full rounded-xl border border-line-ui bg-canvas px-3.5 py-2 text-ink"
          />
        </div>

        {status && <p role="status" className="text-sm text-accent">{status}</p>}

        <button
          type="submit"
          disabled={saving}
          className="min-h-11 px-5 rounded-xl bg-accent text-on-accent font-medium inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <Save size={16} aria-hidden="true" />
          <span>{saving ? t('status.loading') : t('actions.save')}</span>
        </button>
      </form>

      <ConsentSettings />

      <section className="klar-card p-5 space-y-3">
        <h2 className="text-lg font-semibold text-ink flex items-center gap-2">
          <ShieldCheck size={18} className="text-accent" aria-hidden="true" />
          <span>{t('profileSafety.title')}</span>
        </h2>
        <div className="flex flex-wrap gap-4 text-sm">
          <Link to="/safety" className="text-accent underline">{t('profileSafety.safetyCenter')}</Link>
          <Link to="/klar-plus" className="text-accent underline inline-flex items-center gap-1">
            <Sparkles size={14} aria-hidden="true" />
            Klar Plus
          </Link>
          <Link to="/rechtstexte/datenschutz" className="text-accent underline">
            {t('profileSafety.privacyPolicy')}
          </Link>
          <Link to="/rechtstexte/agb" className="text-accent underline">
            {t('profileSafety.terms')}
          </Link>
        </div>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => {
              void logOut().catch(() => {
                if (mountedRef.current) {
                  setStatus(t('status.error'));
                }
              });
            }}
            className="min-h-11 px-4 rounded-xl border border-warn/40 text-warn font-medium inline-flex items-center gap-2 hover:bg-warn/10 cursor-pointer"
          >
            <LogOut size={16} aria-hidden="true" />
            <span>{t('profileSafety.signOut')}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
