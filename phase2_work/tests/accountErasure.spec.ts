// @vitest-environment node
import { emptyDeletionCounts } from '../src/server/deletionAccounting';
import { createHash, randomUUID } from 'node:crypto';
import { DeletionPageComplete, DeletionStoragePageComplete } from '../src/server/deletionProgress';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { getDb } from '../src/server/db';
import { getAppBucket } from '../src/server/storage';
import { createCanonicalProfileMediaRef } from '../src/lib/profileMediaRef';
import { handleDeleteAccount } from '../src/server/trustAndSafety';
import { purgeAccountData } from '../src/server/trustAndSafety';
import { appendAuditLog } from '../src/server/platform/auditLog';
import { runAccountDeletion } from '../src/server/accountDeletion';
import {
  registerFinalizedVerificationObject,
  TRUSTED_VERIFICATION_WRITER_MARKER,
} from '../src/server/platform/verificationObjectRegistration';
import {
  VERIFICATION_DELETION_FENCE_COLLECTION,
  VERIFICATION_DELETION_WRITER_INTENT_COLLECTION,
} from '../src/server/platform/verificationDeletionFence';

describe('account erasure including archived messages and photos', () => {
  beforeEach(() => vi.stubEnv('CONSENT_AUDIT_SECRET', 'test-only-erasure-audit-key-not-for-production'));
  afterEach(() => vi.unstubAllEnvs());
  it.runIf(!!(process.env.FIREBASE_STORAGE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST))('deletes owned data without recreating an analytics identity', async () => {
    const uid = `erase-${crypto.randomUUID()}`;
    const db = getDb(); const auth = getAuth();
    await auth.createUser({ uid });
    const chat = db.collection('chats').doc(uid);
    await db.collection('users').doc(uid).set({ name: 'Test' });
    await db.collection('users').doc(uid).collection('ai_budget').doc('2026-09-28').set({ reservedUnits: 100 });
    await chat.set({ participants: [uid, 'partner'] });
    await chat.collection('archived_messages').doc('one').set({ senderId: uid, text: 'private' });
    await chat.collection('messages').doc('two').set({ senderId: uid, text: 'private' });
    for (const name of ['analytics_events', 'funnel_events']) await db.collection(name).doc(uid).set({ userId: uid });
    const file = getAppBucket().file(`verification/${uid}/photo.jpg`); await file.save('private-photo');
    let status = 200; let result: any;
    const res = { status(code: number) { status = code; return this; }, json(value: unknown) { result = value; return this; } };
    await handleDeleteAccount({ user: { uid, auth_time: Math.floor(Date.now() / 1000) } } as unknown as Request, res as unknown as Response);
    expect(status).toBe(202); expect(result).toMatchObject({ ok: true, status: 'pending' });
    expect((await auth.getUser(uid)).disabled).toBe(true);
    const job = db.collection('account_deletions').doc(uid);
    expect((await job.get()).data()?.status).toBe('pending');
    // This integration journey owns the concrete Firestore/Storage purge only.
    // Worker leasing, provider ordering, final_sweep and completion are covered
    // by the deterministic deletionLifecycle suite.
    const deletionRequestId = result.requestId as string;
    // No automatic path may erase this verification object while the common
    // Firestore/GCS legal-hold fence is unproven. The durable deletion request
    // remains pending and must NOT claim Art. 17 erasure completed.
    await expect(purgeAccountData(uid, deletionRequestId))
      .rejects.toThrow('verification_photo_p0_fencing_unverified');
    expect((await file.exists())[0]).toBe(true);
    expect((await db.collection('users').doc(uid).get()).exists).toBe(true);
    expect((await job.get()).data()).toMatchObject({ status: 'pending', phase: 'purge' });

    // Simulate separately authorized fixture-only cleanup in the isolated
    // Storage emulator; never invoke the unfenced application purge to do it.
    await file.delete();
    await purgeAccountData(uid, deletionRequestId);
    expect((await db.collection('users').doc(uid).get()).exists).toBe(false);
    expect((await db.collection('users').doc(uid).collection('ai_budget').get()).empty).toBe(true);
    expect((await chat.collection('archived_messages').get()).empty).toBe(true);
    expect((await chat.collection('messages').get()).empty).toBe(true);
    for (const name of ['analytics_events', 'funnel_events']) expect((await db.collection(name).where('userId', '==', uid).get()).empty).toBe(true);
    expect((await file.exists())[0]).toBe(false);
    // The durable job remains pending because this test intentionally does not
    // execute the worker orchestration path. That boundary is tested separately.
    expect((await job.get()).data()).toMatchObject({ status: 'pending', phase: 'purge' });
    await job.delete();
  });
  it.runIf(!!process.env.FIREBASE_STORAGE_EMULATOR_HOST)('finishes a real 51-chat purge and repeats it without orphaning nested data or double-counting cumulative totals', async () => {
    const db = getDb();
    const uid = `erase-pages-${randomUUID()}`;
    const requestId = randomUUID();
    const receipt = db.collection('deletion_log').doc(createHash('sha256').update(`deletion-receipt:${requestId}`).digest('hex'));
    const profile = db.collection('users').doc(uid);
    const job = db.doc(`account_deletions/${uid}`);
    await job.set({ requestId, status: 'pending', accountingVersion: 2, deletedCounts: emptyDeletionCounts() });
    const owned = Array.from({ length: 51 }, (_, i) => db.collection('chats').doc(`${uid}-${i}`));
    const unrelated = db.collection('chats').doc(`${uid}-other`);
    try {
      const batch = db.batch();
      batch.set(profile, { name: 'Synthetic deletion test' });
      for (const ref of [...owned, unrelated]) {
        batch.set(ref, { participants: ref === unrelated ? ['unrelated-user'] : [uid] });
        for (const child of ['messages', 'archived_messages', 'gate_answers']) {
          batch.set(ref.collection(child).doc('sample'), { text: 'synthetic data' });
        }
      }
      await batch.commit();
      for (let page = 0; page < 2; page += 1) {
        await expect(purgeAccountData(uid, requestId)).rejects.toBeInstanceOf(DeletionPageComplete);
        expect((await receipt.get()).exists).toBe(false);
      }
      await purgeAccountData(uid, requestId);
      expect((await profile.get()).exists).toBe(false);
      for (const ref of owned) {
        expect((await ref.get()).exists).toBe(false);
        for (const child of ['messages', 'archived_messages', 'gate_answers']) {
          expect((await ref.collection(child).get()).empty).toBe(true);
        }
      }
      const firstCounts = (await job.get()).data()?.deletedCounts;
      expect(firstCounts).toMatchObject({ chats: 51, nachrichten: 102, gateAntworten: 51 });
      expect((await receipt.get()).exists).toBe(false);
      await purgeAccountData(uid, requestId);
      expect((await job.get()).data()?.deletedCounts).toEqual(firstCounts);
      expect((await receipt.get()).exists).toBe(false);
      expect((await unrelated.get()).exists).toBe(true);
      expect((await unrelated.collection('messages').doc('sample').get()).exists).toBe(true);
    } finally {
      for (const ref of [...owned, unrelated, profile]) await db.recursiveDelete(ref);
      await receipt.delete();
      await job.delete();
    }
  }, 30_000);

  it.runIf(!!(process.env.FIREBASE_STORAGE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST))('erases a klar-media:v1 profile photo reference and its owned Storage object', async () => {
    const uid = `erase-profile-media-${randomUUID()}`;
    const db = getDb();
    const auth = getAuth();
    const bucket = getAppBucket();
    const profile = db.collection('users').doc(uid);
    const job = db.collection('account_deletions').doc(uid);
    const objectPath = `profiles/${uid}/avatar_${randomUUID()}.jpg`;
    const mediaRef = createCanonicalProfileMediaRef(uid, objectPath);
    const file = bucket.file(objectPath);
    let userCreated = false;

    try {
      await auth.createUser({ uid });
      userCreated = true;
      await profile.set({ photoURL: mediaRef });
      await file.save(Buffer.from('private-profile-photo'), {
        metadata: { contentType: 'image/jpeg' },
      });

      expect(mediaRef).toMatch(/^klar-media:v1:/);
      expect((await file.exists())[0]).toBe(true);
      const [verificationFilesBefore] = await bucket.getFiles({ prefix: `verification/${uid}/` });
      expect(verificationFilesBefore).toHaveLength(0);

      let status = 200;
      let result: any;
      const res = {
        status(code: number) { status = code; return this; },
        json(value: unknown) { result = value; return this; },
      };
      await handleDeleteAccount(
        { user: { uid, auth_time: Math.floor(Date.now() / 1000) } } as unknown as Request,
        res as unknown as Response,
      );
      expect(status).toBe(202);
      expect(result).toMatchObject({ ok: true, status: 'pending' });

      const deletionRequestId = result.requestId as string;
      await expect(purgeAccountData(uid, deletionRequestId)).rejects.toBeInstanceOf(DeletionStoragePageComplete);
      expect((await file.exists())[0]).toBe(false);
      expect((await profile.get()).exists).toBe(true);
      expect((await profile.get()).data()?.photoURL).toBe(mediaRef);
      expect((await job.get()).data()).toMatchObject({ status: 'pending', phase: 'purge' });

      await purgeAccountData(uid, deletionRequestId);
      expect((await profile.get()).exists).toBe(false);
      expect((await file.exists())[0]).toBe(false);
      expect((await job.get()).data()).toMatchObject({ status: 'pending', phase: 'purge' });

      const [verificationFilesAfter] = await bucket.getFiles({ prefix: `verification/${uid}/` });
      expect(verificationFilesAfter).toHaveLength(0);
    } finally {
      await db.recursiveDelete(profile).catch(() => undefined);
      await job.delete().catch(() => undefined);
      await file.delete().catch(() => undefined);
      if (userCreated) await auth.deleteUser(uid).catch(() => undefined);
    }
  }, 30_000);

  it('requires recent authentication before creating a destructive job', async () => {
    let status = 200;
    const res = { status(code: number) { status = code; return this; }, json() { return this; } };
    await handleDeleteAccount({ user: { uid: 'stale-session', auth_time: Math.floor(Date.now() / 1000) - 600 } } as unknown as Request, res as unknown as Response);
    expect(status).toBe(401);
    expect((await getDb().doc('account_deletions/stale-session').get()).exists).toBe(false);
  });

  it.runIf(!!process.env.FIRESTORE_EMULATOR_HOST)(
    'keeps Art. 17 pending when a finalized verification object appears after the initial Storage-prefix scan',
    async () => {
      const uid = `erase-late-finalize-${randomUUID()}`;
      const db = getDb();
      const requestId = randomUUID();
      const job = db.doc(`account_deletions/${uid}`);
      const objectPath = `verification/${uid}/late-capture.jpg`;
      const bucket = 'synthetic-klar-verification-test';
      let removeAuthCalled = false;

      await job.set({
        requestId, status: 'pending', phase: 'purge',
        createdAt: new Date(), nextAttemptAt: new Date(Date.now() - 1_000),
        leaseUntil: 0, attempts: 0, accountingVersion: 2,
        deletedCounts: emptyDeletionCounts(), hasDidit: false,
        verificationArtifactsUnresolved: false, verificationArtifactsReviewRequired: false,
      });
      try {
        await runAccountDeletion(uid, {
          db,
          now: Date.now,
          disable: async () => undefined,
          cancelSubscription: async () => undefined,
          eraseProvider: async () => true,
          // Represents the point after the initial Storage-prefix scan returned
          // empty: a previously in-flight object-finalize event now arrives.
          purge: async () => {
            const fence = await registerFinalizedVerificationObject(db, bucket, {
              bucket, name: objectPath, generation: '8801', metageneration: '1',
              metadata: {
                klarWriter: TRUSTED_VERIFICATION_WRITER_MARKER,
                uid, challengeId: `challenge-${uid}`, createdBy: 'late-finalize-emulator',
              },
            });
            expect(fence).toMatchObject({ state: 'held', accountErasureActive: true });
          },
          removeAuth: async () => { removeAuthCalled = true; },
        });

        expect(removeAuthCalled).toBe(false);
        expect((await db.collection(VERIFICATION_DELETION_FENCE_COLLECTION)
          .where('uid', '==', uid).get()).docs.map(doc => doc.data()))
          .toEqual([expect.objectContaining({
            state: 'held', accountErasureActive: true, storagePath: objectPath,
          })]);
        expect((await job.get()).data()).toMatchObject({
          status: 'pending',
          verificationArtifactsUnresolved: true,
          verificationArtifactsReviewRequired: true,
          lastError: 'verification_artifacts_unresolved',
        });
        expect((await db.collection(VERIFICATION_DELETION_WRITER_INTENT_COLLECTION)
          .where('uid', '==', uid).get()).empty).toBe(true);
      } finally {
        const fences = await db.collection(VERIFICATION_DELETION_FENCE_COLLECTION).where('uid', '==', uid).get();
        await Promise.all(fences.docs.map(doc => doc.ref.delete()));
        const intents = await db.collection(VERIFICATION_DELETION_WRITER_INTENT_COLLECTION).where('uid', '==', uid).get();
        await Promise.all(intents.docs.map(doc => doc.ref.delete()));
        await job.delete().catch(() => undefined);
      }
    },
  );

  it.runIf(!!(process.env.FIREBASE_STORAGE_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST))(
    'deletes legacy audit_logs with direct userId during Art. 17 erasure while retaining new pseudonymized appendAuditLog entries',
    async () => {
      const db = getDb();
      const uid = `erase-audit-art17-${randomUUID()}`;
      const otherUid = `erase-audit-other-${randomUUID()}`;
      const requestId = randomUUID();
      const job = db.doc(`account_deletions/${uid}`);
      const legacyOwnRef = db.collection('audit_logs').doc(`legacy-own-${randomUUID()}`);
      const legacyOtherRef = db.collection('audit_logs').doc(`legacy-other-${randomUUID()}`);
      let pseudonymizedAuditId: string | null = null;

      await job.set({
        requestId,
        status: 'pending',
        accountingVersion: 2,
        deletedCounts: emptyDeletionCounts(),
      });

      try {
        await legacyOwnRef.create({
          schemaVersion: 0,
          type: 'legacy.direct_uid.event',
          userId: uid,
          timestamp: new Date(),
        });
        await legacyOtherRef.create({
          schemaVersion: 0,
          type: 'legacy.direct_uid.other',
          userId: otherUid,
          timestamp: new Date(),
        });

        pseudonymizedAuditId = await appendAuditLog(db, {
          type: 'art17.pseudonymized.retention_test',
          actorUid: uid,
          metadata: { source: 'accountErasure.spec' },
        });
        const newAuditRef = db.collection('audit_logs').doc(pseudonymizedAuditId);
        const beforeSnap = await newAuditRef.get();
        expect(beforeSnap.exists).toBe(true);
        const beforeData = beforeSnap.data() as Record<string, unknown>;
        expect(beforeData.actorPseudonym).toMatch(/^[a-f0-9]{64}$/);
        expect('userId' in beforeData).toBe(false);

        await purgeAccountData(uid, requestId);

        expect((await legacyOwnRef.get()).exists).toBe(false);
        const afterSnap = await newAuditRef.get();
        expect(afterSnap.exists).toBe(true);
        expect(afterSnap.data()).toMatchObject({
          schemaVersion: 1,
          type: 'art17.pseudonymized.retention_test',
          actorPseudonym: beforeData.actorPseudonym,
        });
        expect('userId' in (afterSnap.data() as Record<string, unknown>)).toBe(false);
        expect((await legacyOtherRef.get()).exists).toBe(true);
      } finally {
        await legacyOwnRef.delete().catch(() => undefined);
        await legacyOtherRef.delete().catch(() => undefined);
        if (pseudonymizedAuditId) {
          await db.collection('audit_logs').doc(pseudonymizedAuditId).delete().catch(() => undefined);
        }
        await job.delete().catch(() => undefined);
      }
    },
    30_000,
  );

});

