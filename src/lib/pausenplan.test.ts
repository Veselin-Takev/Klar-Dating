import { describe, expect, it } from 'vitest';
import {
  leererPlan,
  pausenplanAusSpeicher,
  pausenplanFuerFirestore,
  pausierteStunden,
  TAGE,
  STUNDEN,
} from './pausenplan';

describe('pausenplan Firestore serialization', () => {
  it('serializes a 7x24 schedule as a Firestore-safe map without nested arrays', () => {
    const plan = leererPlan();
    plan[0]![18] = true;
    plan[4]![22] = true;
    plan[6]![9] = true;

    const encoded = pausenplanFuerFirestore(plan);
    expect(Array.isArray(encoded)).toBe(false);
    expect(Object.keys(encoded)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    for (let day = 0; day < TAGE; day++) {
      const row = encoded[String(day)];
      expect(Array.isArray(row)).toBe(true);
      expect(row).toHaveLength(STUNDEN);
      expect(row?.every((cell) => typeof cell === 'boolean')).toBe(true);
    }

    const decoded = pausenplanAusSpeicher(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded?.[0]?.[18]).toBe(true);
    expect(decoded?.[4]?.[22]).toBe(true);
    expect(decoded?.[6]?.[9]).toBe(true);
    expect(pausierteStunden(decoded)).toBe(3);
  });

  it('still reads legacy 7x24 boolean array schedules cleanly', () => {
    const legacy = leererPlan();
    legacy[2]![14] = true;

    const decoded = pausenplanAusSpeicher(legacy);
    expect(decoded).not.toBeNull();
    expect(decoded?.[2]?.[14]).toBe(true);
    expect(pausierteStunden(decoded)).toBe(1);
  });

  it('rejects malformed stored schedule payloads', () => {
    expect(pausenplanAusSpeicher(null)).toBeNull();
    expect(pausenplanAusSpeicher({})).toBeNull();
    expect(pausenplanAusSpeicher({ '0': [true] })).toBeNull();
    expect(pausenplanAusSpeicher([[true]])).toBeNull();
  });
});
