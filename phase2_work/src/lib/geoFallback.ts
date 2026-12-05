export interface Coordinates {
  latitude: number;
  longitude: number;
  isFallback?: boolean;
}

const MUNICH_FALLBACK: Coordinates = {
  latitude: 48.1351,
  longitude: 11.5820,
  isFallback: true,
};

type DocumentWithPolicy = Document & {
  permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
};

export function isGeolocationAllowedByPolicy(): boolean {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return false;
  if (typeof document === 'undefined') return false;
  const doc = document as DocumentWithPolicy;
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  if (policy && typeof policy.allowsFeature === 'function') {
    try {
      return policy.allowsFeature('geolocation');
    } catch {
      return false;
    }
  }
  return false;
}

export async function getCurrentPositionSafe(timeoutMs = 5000): Promise<Coordinates> {
  if (!isGeolocationAllowedByPolicy()) {
    return MUNICH_FALLBACK;
  }

  return new Promise((resolve) => {
    let isResolved = false;

    const timer = setTimeout(() => {
      if (!isResolved) {
        isResolved = true;
        console.warn("Geolocation Timeout überschritten. Verwende München-Fallback.");
        resolve(MUNICH_FALLBACK);
      }
    }, timeoutMs);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!isResolved) {
          isResolved = true;
          clearTimeout(timer);
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            isFallback: false,
          });
        }
      },
      (error) => {
        if (!isResolved) {
          isResolved = true;
          clearTimeout(timer);
          if (error.code !== 1) {
            console.warn(`Geolocation-Fehler (${error.code}): ${error.message}. Verwende München-Fallback.`);
          } else {
            console.debug(`Geolocation nicht freigegeben. Verwende München-Fallback.`);
          }
          resolve(MUNICH_FALLBACK);
        }
      },
      { timeout: timeoutMs, maximumAge: 60000, enableHighAccuracy: false }
    );
  });
}
