import * as Location from 'expo-location';

const placeCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

function isPlusCode(value: string): boolean {
  return /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}$/i.test(value.trim());
}

function joinUniqueParts(parts: (string | null | undefined)[], maxParts = 4): string | null {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of parts) {
    const val = raw?.trim();
    if (!val || isPlusCode(val)) continue;
    const key = val.toLowerCase();
    // Skip exact duplicates or substrings already contained inside a previous part
    if (seen.has(key) || clean.some((prev) => prev.toLowerCase().includes(key))) continue;
    seen.add(key);
    clean.push(val);
    if (clean.length >= maxParts) break;
  }
  return clean.length ? clean.join(', ') : null;
}

async function fetchNominatimAddress(latitude: number, longitude: number): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'NearUs/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const a = data.address ?? {};
    const exact = joinUniqueParts([
      a.house_number && a.road ? `${a.house_number} ${a.road}` : a.road,
      a.amenity || a.building || a.shop || data.name,
      a.neighbourhood || a.suburb || a.quarter || a.residential || a.hamlet,
      a.city_district || a.city || a.town || a.village || a.county || a.state_district,
    ]);
    if (exact) return exact;
    if (data.display_name) {
      return joinUniqueParts(data.display_name.split(',').slice(0, 4));
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves exact street/neighborhood/city place name for a GPS coordinate.
 * Uses Android/iOS native reverseGeocoder first, falling back to OpenStreetMap
 * Nominatim (free, zero API key) when native geocoding returns empty/incomplete.
 */
export async function resolveExactPlaceName(
  point?: { latitude: number; longitude: number } | null,
): Promise<string | null> {
  if (!point) return null;
  // ~11m bucket so moving down the street updates the displayed location name
  const key = `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)}`;
  const cached = placeCache.get(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    let resolved: string | null = null;

    // 1. Native device geocoder (fast when Google Play Services / Apple Geocoder works)
    try {
      const [result] = await Location.reverseGeocodeAsync({
        latitude: point.latitude,
        longitude: point.longitude,
      });
      if (result) {
        const streetLine = result.streetNumber && result.street
          ? `${result.streetNumber} ${result.street}`
          : result.street;
        resolved = joinUniqueParts([
          streetLine,
          result.name && result.name !== result.streetNumber ? result.name : null,
          result.district || result.subregion,
          result.city || result.region,
        ]);
      }
    } catch {
      // Fall through to Nominatim
    }

    // 2. Fallback to Nominatim if native geocoder returned empty or only a city/region
    const looksGeneric = !resolved || resolved.split(',').length < 2;
    if (looksGeneric) {
      const osm = await fetchNominatimAddress(point.latitude, point.longitude);
      if (osm && (!resolved || osm.length > resolved.length)) {
        resolved = osm;
      }
    }

    if (resolved) placeCache.set(key, resolved);
    return resolved;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, promise);
  return promise;
}
