// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const mocks = vi.hoisted(() => ({
  setApiKey: vi.fn(),
  send: vi.fn(),
  getDb: vi.fn(),
  getUser: vi.fn(),
  generateEmailVerificationLink: vi.fn(),
  logSafeFailure: vi.fn(),
  generateDispatchDigest: vi.fn(() => 'test-dispatch-digest'),
}));

vi.mock('@sendgrid/mail', () => ({
  default: {
    setApiKey: mocks.setApiKey,
    send: mocks.send,
  },
}));

vi.mock('./db', () => ({
  getDb: mocks.getDb,
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    getUser: mocks.getUser,
    generateEmailVerificationLink: mocks.generateEmailVerificationLink,
  }),
}));

vi.mock('./authorization', () => ({
  currentUserId: () => null,
}));

vi.mock('./safeErrorLog', () => ({
  logSafeFailure: mocks.logSafeFailure,
}));

vi.mock('./platform/statutoryMailEngine', () => ({
  renderStatutoryConfirmation: vi.fn(),
  generateDispatchDigest: mocks.generateDispatchDigest,
}));

type MailJob = {
  [key: string]: unknown;
  uid: string;
  type: string;
  payload: Record<string, unknown>;
  status: string;
  retryCount: number;
  timestamp: Date;
  nextAttemptAt: Date;
  mailLease?: string | null;
  mailLeaseUntil?: Date | number;
};

type QueueRef = { id: string };

type Filter = {
  field: string;
  operator: string;
  value: unknown;
};

type QueueQuery = {
  where(field: string, operator: string, value: unknown): QueueQuery;
  orderBy(field: string, direction: string): QueueQuery;
  limit(count: number): QueueQuery;
  get(): Promise<{
    docs: Array<{
      id: string;
      ref: QueueRef;
      data: () => MailJob | undefined;
    }>;
  }>;
};

type Transaction = {
  get(ref: QueueRef): Promise<{
    exists: boolean;
    data: () => MailJob | undefined;
  }>;
  update(ref: QueueRef, changes: Partial<MailJob>): void;
};

function matchesFilter(job: MailJob, filter: Filter): boolean {
  const currentValue = job[filter.field];

  if (filter.operator === 'in') {
    return Array.isArray(filter.value) && filter.value.includes(currentValue);
  }

  if (filter.operator === '<=') {
    const currentTime = currentValue instanceof Date
      ? currentValue.getTime()
      : Number(currentValue);
    const expectedTime = filter.value instanceof Date
      ? filter.value.getTime()
      : Number(filter.value);

    return Number.isFinite(currentTime)
      && Number.isFinite(expectedTime)
      && currentTime <= expectedTime;
  }

  return false;
}

function createQueueDb(initialJobs: MailJob[] = []) {
  const jobs = new Map<string, MailJob>();
  let nextId = 0;

  initialJobs.forEach(job => {
    nextId += 1;
    jobs.set(`job-${nextId}`, job);
  });

  function createQuery(filters: Filter[]): QueueQuery {
    const query: QueueQuery = {
      where: (field, operator, value) => {
        filters.push({ field, operator, value });
        return query;
      },
      orderBy: () => query,
      limit: () => query,
      get: async () => ({
        docs: [...jobs.entries()]
          .filter(([, job]) => filters.every(filter => matchesFilter(job, filter)))
          .map(([id]) => ({
            id,
            ref: { id },
            data: () => jobs.get(id),
          })),
      }),
    };

    return query;
  }

  const db = {
    collection: (name: string) => {
      if (name !== 'mail_queue') {
        throw new Error(`Unexpected collection in email test: ${name}`);
      }

      return {
        add: async (job: MailJob) => {
          nextId += 1;
          const id = `job-${nextId}`;
          jobs.set(id, job);
          return { id };
        },
        where: (field: string, operator: string, value: unknown) =>
          createQuery([{ field, operator, value }]),
      };
    },

    runTransaction: async (
      operation: (transaction: Transaction) => Promise<unknown>,
    ) => {
      const transaction: Transaction = {
        get: async ref => {
          const job = jobs.get(ref.id);
          return {
            exists: Boolean(job),
            data: () => job,
          };
        },
        update: (ref, changes) => {
          const current = jobs.get(ref.id);
          if (!current) throw new Error(`Missing queue item: ${ref.id}`);
          jobs.set(ref.id, { ...current, ...changes });
        },
      };

      return operation(transaction);
    },
  };

  return { db, jobs };
}

function queuedVerification(): MailJob {
  return {
    uid: 'uid-test',
    type: 'verification',
    payload: {},
    status: 'pending',
    retryCount: 0,
    timestamp: new Date(),
    nextAttemptAt: new Date(),
  };
}

async function importEmailModule() {
  vi.resetModules();
  return import('./email');
}

async function runWorkerPoll(email: typeof import('./email')) {
  const stopWorker = email.startEmailWorker();

  try {
    await vi.advanceTimersByTimeAsync(10_000);
  } finally {
    await stopWorker();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SENDGRID_API_KEY', 'unit-test-sendgrid-key');
  vi.stubEnv('SENDGRID_FROM_EMAIL', 'no-reply@example.test');
  mocks.getUser.mockResolvedValue({ email: 'person@example.test' });
  mocks.generateEmailVerificationLink.mockResolvedValue(
    'https://example.test/verification-fixture',
  );
  mocks.send.mockResolvedValue(undefined);
  mocks.generateDispatchDigest.mockReturnValue('test-dispatch-digest');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('SendGrid email worker', () => {
  it('initializes the SDK and queues verification without sending synchronously', async () => {
    const { db, jobs } = createQueueDb();
    mocks.getDb.mockReturnValue(db as never);

    const email = await importEmailModule();

    expect(mocks.setApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.setApiKey).toHaveBeenCalledWith('unit-test-sendgrid-key');

    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };

    await email.handleSendVerification(
      { user: { uid: 'uid-test' }, body: {} } as unknown as Request,
      response as unknown as Response,
    );

    expect(response.json).toHaveBeenCalledWith({ ok: true });
    expect(jobs.get('job-1')).toMatchObject({
      uid: 'uid-test',
      type: 'verification',
      status: 'pending',
      retryCount: 0,
    });
    expect(jobs.get('job-1')).not.toHaveProperty('email');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('dispatches one queued verification and marks it successful', async () => {
    const { db, jobs } = createQueueDb([queuedVerification()]);
    mocks.getDb.mockReturnValue(db as never);

    const email = await importEmailModule();

    vi.useFakeTimers();
    await runWorkerPoll(email);

    expect(mocks.generateEmailVerificationLink).toHaveBeenCalledWith(
      'person@example.test',
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'person@example.test',
      from: 'no-reply@example.test',
      customArgs: expect.objectContaining({
        klar_mail_job_id: 'job-1',
        klar_dispatch_digest: 'test-dispatch-digest',
      }),
    }));
    expect(jobs.get('job-1')).toMatchObject({ status: 'success' });
  });

  it('requeues a failure before provider dispatch with a 60s first backoff', async () => {
    vi.useFakeTimers();
    const { db, jobs } = createQueueDb([queuedVerification()]);
    mocks.getDb.mockReturnValue(db as never);
    mocks.getUser.mockRejectedValue(new Error('temporary auth lookup failure'));

    const email = await importEmailModule();
    const before = Date.now();

    await runWorkerPoll(email);
    await runWorkerPoll(email);

    const job = jobs.get('job-1');
    expect(job).toMatchObject({
      status: 'pending',
      retryCount: 1,
    });
    expect(job?.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + 60_000);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.getUser).toHaveBeenCalledTimes(1);
  });

  it('does not automatically resend an ambiguous provider dispatch failure', async () => {
    vi.useFakeTimers();
    const { db, jobs } = createQueueDb([queuedVerification()]);
    mocks.getDb.mockReturnValue(db as never);
    mocks.send.mockRejectedValue(new Error('connection reset after dispatch'));

    const email = await importEmailModule();

    await runWorkerPoll(email);
    await runWorkerPoll(email);

    expect(jobs.get('job-1')).toMatchObject({
      status: 'dispatch_unknown',
      retryCount: 1,
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
