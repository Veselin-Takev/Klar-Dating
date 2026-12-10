export type HapticIntensity = 'light' | 'medium' | 'strong';

export function hapticFeedback(_pattern: number | number[] | HapticIntensity = 50) {
  // Vibration disabled by product rules
}

export const HAPTIC_PATTERNS = {
  SUCCESS: [40, 60, 40],
  MATCH_SUCCESS: [30, 50, 30, 50, 40],
  ERROR: [200, 100, 200, 100, 200],
  WARNING: [150, 100, 150],
  SYSTEM_WARNING: [150, 100, 150],
  LIGHT_TAP: 20,
  MEDIUM_TAP: 50,
  HEAVY_TAP: 100,
  DOUBLE_TAP: [40, 40, 40]
};

export function triggerHaptic(type: keyof typeof HAPTIC_PATTERNS) {
  hapticFeedback(HAPTIC_PATTERNS[type]);
}
