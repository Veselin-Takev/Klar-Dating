import { Router, type Request } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import type { CompatibilityProfile } from '../platform/compatibility';
import type { LaunchCity, PublicProfile, PublicProfileLifecycleGate } from '../platform/launchPlatform';
import { logSafeFailure } from '../safeErrorLog';

export type ProfileRecommendationsRouterDeps = {
  currentUserId: (req: Request) => string | null;
  getFirestore: () => Firestore;
  toPublicProfile: (uid: string, data: Record<string, unknown>, lifecycle: PublicProfileLifecycleGate) => PublicProfile | null;
  normalizeLaunchCity: (value: unknown) => LaunchCity | null;
  isGuest?: (req: Request) => boolean;
  getRecommendations: (
    db: Firestore,
    uid: string,
    profile: CompatibilityProfile & { location?: string; minAge?: number; maxAge?: number; limit?: number },
  ) => Promise<unknown[]>;
};

function singleQuery(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseIntegerQuery(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, 30)
    : [];
}

export function createProfileRecommendationsRouter(deps: ProfileRecommendationsRouterDeps): Router {
  const router = Router({ caseSensitive: true, strict: true });

  router.post('/profile/publish', async (req, res) => {
    try {
      const uid = deps.currentUserId(req);
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const db = deps.getFirestore();
      const userRef = db.collection('users').doc(uid);
      const deletionRef = db.collection('account_deletions').doc(uid);
      const publicProfileRef = db.collection('public_profiles').doc(uid);

      // Publication and erasure suppression share one transaction. A concurrent
      // deletion writes the barrier and deletes the public projection atomically;
      // Firestore retries this transaction if either document changes.
      const publication = await db.runTransaction(async transaction => {
        const [userSnap, deletionSnap] = await Promise.all([
          transaction.get(userRef),
          transaction.get(deletionRef),
        ]);

        if (deletionSnap.exists) return { ok: false as const, reason: 'Kontolöschung läuft bereits.' };
        if (!userSnap.exists) return { ok: false as const, reason: 'Profil nicht gefunden' };

        const userData = userSnap.data() ?? {};
        if (userData.isExample === true) {
          return { ok: false as const, reason: 'Beispielprofile dürfen nicht veröffentlicht werden.' };
        }
        if (userData.isAdult !== true) {
          return { ok: false as const, reason: 'Profil noch nicht für Vorschläge freigegeben.' };
        }

        const publicProfile = deps.toPublicProfile(uid, userData as Record<string, unknown>, {
          accountState: userData,
          deletionBarrierExists: deletionSnap.exists,
        });
        if (!publicProfile) {
          return { ok: false as const, reason: 'Für die Veröffentlichung fehlen Profilangaben.' };
        }

        transaction.set(publicProfileRef, publicProfile);
        return { ok: true as const, city: publicProfile.location };
      });

      if (!publication.ok) return res.status(200).json(publication);
      return res.json(publication);
    } catch {
      logSafeFailure('public_profile_publish_failure');
      return res.status(500).json({ error: 'Profil konnte nicht veröffentlicht werden.' });
    }
  });

  router.get('/recommendations', async (req, res) => {
    try {
      const uid = deps.currentUserId(req);
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const minAge = parseIntegerQuery(req.query.minAge, 18, 18, 100);
      const maxAge = parseIntegerQuery(req.query.maxAge, 80, 18, 100);
      const limit = parseIntegerQuery(req.query.limit, 12, 1, 30);
      const city = req.query.city === undefined ? undefined : singleQuery(req.query.city);

      if (minAge === null || maxAge === null || limit === null || (req.query.city !== undefined && city === undefined)) {
        return res.status(400).json({ error: 'Ungültige Empfehlungsparameter.' });
      }
      if (city !== undefined && !deps.normalizeLaunchCity(city)) {
        return res.status(400).json({ error: 'Bitte wähle eine unterstützte Stadt.' });
      }
      if (maxAge < minAge) {
        return res.status(400).json({ error: 'Das maximale Alter darf nicht unter dem Mindestalter liegen.' });
      }

      const db = deps.getFirestore();
      const isGuest = deps.isGuest?.(req) ?? ((req as Request & { user?: { firebase?: { sign_in_provider?: string } } }).user?.firebase?.sign_in_provider === 'anonymous');
      if (isGuest) return res.status(403).json({ error: 'Forbidden' });
      const userSnap = await db.collection('users').doc(uid).get();
      if (!userSnap.exists) return res.status(403).json({ error: 'Forbidden' });
      const data = userSnap.data() ?? {};
      const deletion = await db.collection('account_deletions').doc(uid).get();
      if (deletion.exists || data.isAdult !== true || data.active !== true || data.isSuspended === true ||
          data.isBlocked === true || data.status === 'blocked' || data.status === 'suspended' || data.status === 'deleted') {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const storedCity = typeof data.location === 'string' ? deps.normalizeLaunchCity(data.location) : null;
      if (city === undefined && data.location !== undefined && !storedCity) {
        return res.status(400).json({ error: 'Bitte aktualisiere deine Stadt auf einen unterstützten Standort.' });
      }
      const result = await deps.getRecommendations(db, uid, {
        location: city ?? storedCity ?? undefined,
        minAge,
        maxAge,
        limit,
        interests: stringList(data.interests),
        values: stringList(data.values),
        relationshipGoals: data.goal ? [String(data.goal).slice(0, 120)] : [],
        communication: stringList(data.communication),
        availability: stringList(data.availability),
      });

      return res.json({ recommendations: result });
    } catch {
      logSafeFailure('recommendations_read_failure');
      return res.status(503).json({ error: 'Vorschläge derzeit nicht verfügbar.', recommendations: [] });
    }
  });

  return router;
}
