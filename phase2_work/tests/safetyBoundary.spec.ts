import { afterEach, describe, expect, it } from 'vitest';
import { parseSafetyMessage, SAFETY_MESSAGE_MAX_CHARS, serializeSafetyAuditOutput } from '../src/server/platform/safetyBoundary';
import {
  assessSafetyMessage,
  CLOUD_RUNTIME_ENV_MARKERS,
  deterministicEmulatorSafetyAllowed,
  hasCloudRuntimeIndicator,
} from '../src/server/safetyService';

describe('safety endpoint boundary', () => {
  it('accepts and trims a bounded text message', () => {
    expect(parseSafetyMessage('  Hallo  ')).toBe('Hallo');
  });

  it.each([undefined, null, 42, true, '', '   ', 'x'.repeat(SAFETY_MESSAGE_MAX_CHARS + 1)])(
    'rejects invalid or oversized messages',
    value => {
      expect(parseSafetyMessage(value)).toBeNull();
    },
  );

  it('serializes only the actual safety result shape for audit logging', () => {
    const serialized = serializeSafetyAuditOutput({
      isFlagged: true,
      explanation: 'Problematisch',
      suggestions: ['Abstand halten', 'Blockieren'],
      herkunft: 'ki',
      text: 'must-not-be-used',
      arbitrary: 'must-not-leak',
    });

    expect(JSON.parse(serialized)).toEqual({
      isFlagged: true,
      explanation: 'Problematisch',
      suggestions: ['Abstand halten', 'Blockieren'],
      herkunft: 'ki',
    });
    expect(serialized).not.toContain('must-not-be-used');
    expect(serialized).not.toContain('must-not-leak');
  });
});

describe('RR-04 — emulator safety bypass excludes cloud runtimes', () => {
  const baseEmulatorEnv: Record<string, string | undefined> = {
    NODE_ENV: 'test',
    KLAR_TEST_SAFETY_MODE: 'allow',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  };

  const savedEnv = new Map<string, string | undefined>();
  const setTempEnv = (key: string, value: string | undefined) => {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  afterEach(() => {
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    savedEnv.clear();
  });

  it('allows deterministic emulator safety only in a clean local test emulator environment', () => {
    expect(hasCloudRuntimeIndicator(baseEmulatorEnv)).toBe(false);
    expect(deterministicEmulatorSafetyAllowed(baseEmulatorEnv)).toBe(true);
    expect(deterministicEmulatorSafetyAllowed({ ...baseEmulatorEnv, NODE_ENV: 'production' })).toBe(false);
    expect(deterministicEmulatorSafetyAllowed({ ...baseEmulatorEnv, FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' })).toBe(false);
  });

  it.each(CLOUD_RUNTIME_ENV_MARKERS)(
    'independently disables deterministic emulator safety when cloud marker %s is set',
    (marker) => {
      const envWithCloudMarker = { ...baseEmulatorEnv, [marker]: 'cloud-runtime-value' };
      expect(hasCloudRuntimeIndicator(envWithCloudMarker)).toBe(true);
      expect(deterministicEmulatorSafetyAllowed(envWithCloudMarker)).toBe(false);
    },
  );

  it.each(['production', 'staging'] as const)(
    'disables deterministic emulator safety when KLAR_RUNTIME_ENV=%s',
    (runtimeEnv) => {
      const envWithRuntime = { ...baseEmulatorEnv, KLAR_RUNTIME_ENV: runtimeEnv };
      expect(hasCloudRuntimeIndicator(envWithRuntime)).toBe(true);
      expect(deterministicEmulatorSafetyAllowed(envWithRuntime)).toBe(false);
    },
  );

  it('fails closed with 503 safety_screening_unavailable in assessSafetyMessage when a cloud marker is set alongside test emulator vars', async () => {
    setTempEnv('NODE_ENV', 'test');
    setTempEnv('KLAR_TEST_SAFETY_MODE', 'allow');
    setTempEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080');
    setTempEnv('K_SERVICE', 'klar-api-prod');
    setTempEnv('GEMINI_API_KEY', 'must-not-be-called');

    const result = await assessSafetyMessage('Hallo, wie geht es dir?');
    expect(result).toEqual({
      checked: false,
      status: 503,
      code: 'safety_screening_unavailable',
    });
  });
});
