import { Router } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  evaluateSsoNamePlausibility,
  isTrustSignalsUiEnabled,
} from '../services/trustSignals';

export interface TrustSignalsRouterDeps {
  getFirestore: () => Firestore;
  now?: () => Date;
}

export function createTrustSignalsRouter(deps: TrustSignalsRouterDeps): ReturnType<typeof Router> {
  const router = Router({ caseSensitive: true, strict: true });

  router.post('/trust-signals/evaluate', async (req, res) => {
    const uid = typeof req.user?.uid === 'string' ? req.user.uid : '';
    if (!uid) return res.status(401).json({ code: 'unauthorized' });

    // Only the Google SSO provider is in scope. Password and anonymous sessions
    // must not be presented as provider-verified name evidence.
    if (req.user?.firebase?.sign_in_provider !== 'google.com') return res.status(204).end();

    try {
      const profileRef = deps.getFirestore().collection('users').doc(uid);
      const profileSnapshot = await profileRef.get();
      if (!profileSnapshot.exists) return res.status(404).json({ code: 'profile_not_found' });

      const profile = profileSnapshot.data() ?? {};
      const ssoName = typeof req.user?.name === 'string' ? req.user.name : null;
      const registeredName = typeof profile.name === 'string' ? profile.name : null;
      const trustSignals = evaluateSsoNamePlausibility(
        ssoName,
        registeredName,
        deps.now?.() ?? new Date(),
      );

      // Admin SDK writes only the dedicated metadata object; KYC fields are untouched.
      await profileRef.set({ trustSignals }, { merge: true });

      return res.json({
        trustSignals,
        uiEnabled: isTrustSignalsUiEnabled(process.env.TRUST_SIGNALS_UI_ENABLED),
      });
    } catch {
      return res.status(503).json({ code: 'trust_signals_unavailable' });
    }
  });

  return router;
}
