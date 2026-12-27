import * as Location from 'expo-location';

const placeCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

function isPlusCode(value: string): boolean {
  return /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}$/i.test(value.trim());
}

function isNoisyLabel(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (isPlusCode(trimmed)) return true;
  if (/^unnamed(\s+road)?$/i.test(trimmed)) return true;
  // Pure house/plot numbers like "14", "42/3", "12-B" aren't useful standalone place names.
  if (/^\d+[\s/\-A-Za-z]{0,3}$/.test(trimmed)) return true;
  return false;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function joinUniqueParts(parts: (string | null | undefined)[], maxParts = 4): string | null {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of parts) {
    const val = raw?.trim();
    if (!val || isNoisyLabel(val)) continue;
    const key = val.toLowerCase();
    if (seen.has(key) || clean.some((prev) => prev.toLowerCase().includes(key))) continue;
    seen.add(key);
    clean.push(val);
    if (clean.length >= maxParts) break;
  }
  return clean.length ? clean.join(', ') : null;
}

async function fetchWithTimeout(url: string, headers: Record<string, string> = {}, ms = 5000): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    return res.ok ? res : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 1. Native device geocoder (Google Maps geocoder on Android) — most accurate street & locality names. */
async function fetchNativeAddress(latitude: number, longitude: number): Promise<{ text: string; detailed: boolean } | null> {
  try {
    const [result] = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (!result) return null;
    const street = result.street && !isNoisyLabel(result.street) ? result.street : null;
    const district = result.district && !isNoisyLabel(result.district) ? result.district : null;
    const city = result.city && !isNoisyLabel(result.city) ? result.city : null;
    const subregion = result.subregion && !isNoisyLabel(result.subregion) ? result.subregion : null;
    const region = result.region && !isNoisyLabel(result.region) ? result.region : null;
    // Skip result.name if it's just a door number or duplicates street/city; keep real landmark/road names.
    const cleanName =
      result.name &&
      !isNoisyLabel(result.name) &&
      result.name !== result.streetNumber &&
      result.name !== city &&
      result.name !== region &&
      !result.name.includes(',')
        ? result.name
        : null;

    const text = joinUniqueParts([
      street || cleanName,
      district,
      city || subregion,
      !city && !subregion ? region : null,
    ], 3);
    if (!text) return null;
    return { text, detailed: Boolean(street || district) };
  } catch {
    return null;
  }
}

/** 2. OpenStreetMap Nominatim — accurate road, neighbourhood, suburb & city without random POI snapping. */
async function fetchNominatimAddress(latitude: number, longitude: number): Promise<string | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&zoom=18&addressdetails=1`;
  const res = await fetchWithTimeout(url, { Accept: 'application/json', 'User-Agent': 'NearUs/1.0' });
  if (!res) return null;
  try {
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const a = data.address ?? {};
    const road = a.road || a.pedestrian || a.residential;
    const area = a.neighbourhood || a.suburb || a.quarter || a.hamlet || a.village;
    const city = a.city || a.town || a.city_district || a.county || a.state_district;
    const exact = joinUniqueParts([
      road,
      area,
      city,
      !city ? a.state : null,
    ], 3);
    if (exact) return exact;
    if (data.display_name) {
      return joinUniqueParts(data.display_name.split(',').slice(0, 3), 3);
    }
    return null;
  } catch {
    return null;
  }
}

/** 3. Esri ArcGIS World GeocodeServer — restricted to Street/Locality (never snaps to random nearby POI/shops). */
async function fetchArcGisAddress(latitude: number, longitude: number): Promise<string | null> {
  const url =
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode` +
    `?f=json&featureTypes=StreetAddress,StreetName,Locality&location=${encodeURIComponent(longitude)},${encodeURIComponent(latitude)}`;
  const res = await fetchWithTimeout(url, { Accept: 'application/json' });
  if (!res) return null;
  try {
    const data = (await res.json()) as {
      location?: { x?: number; y?: number };
      address?: {
        Address?: string;
        Neighborhood?: string;
        Sector?: string;
        District?: string;
        City?: string;
        Subregion?: string;
        Region?: string;
        LongLabel?: string;
      };
    };
    if (
      typeof data.location?.y === 'number' &&
      typeof data.location?.x === 'number' &&
      haversineMeters(latitude, longitude, data.location.y, data.location.x) > 250
    ) {
      return null;
    }
    const a = data.address;
    if (!a) return null;
    const formatted = joinUniqueParts([
      a.Address,
      a.Neighborhood || a.District || a.Sector,
      a.City || a.Subregion || a.Region,
    ], 3);
    if (formatted) return formatted;
    if (a.LongLabel) {
      return joinUniqueParts(a.LongLabel.split(',').slice(0, 3), 3);
    }
    return null;
  } catch {
    return null;
  }
}

/** 4. Komoot Photon — final OSM fallback using street/locality (no random shop names). */
async function fetchPhotonAddress(latitude: number, longitude: number): Promise<string | null> {
  const url = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`;
  const res = await fetchWithTimeout(url, { Accept: 'application/json', 'User-Agent': 'NearUs/1.0' });
  if (!res) return null;
  try {
    const data = (await res.json()) as {
      features?: { properties?: Record<string, string | undefined> }[];
    };
    const p = data.features?.[0]?.properties;
    if (!p) return null;
    return joinUniqueParts([
      p.street,
      p.locality || p.district,
      p.city || p.county || p.state,
    ], 3);
  } catch {
    return null;
  }
}

/**
 * Resolves exact street, neighborhood & city name for a GPS coordinate without
 * snapping to random nearby shops/POIs.
 * Provider order: Native device Geocoder (Google on Android) -> Nominatim -> ArcGIS (no POI) -> Photon.
 */
export async function resolveExactPlaceName(
  point?: { latitude: number; longitude: number } | null,
): Promise<string | null> {
  if (!point) return null;
  const key = `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)}`;
  const cached = placeCache.get(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    // 1. Native device geocoder first (fastest & most accurate on Android via Google Play Services).
    const nativeRes = await fetchNativeAddress(point.latitude, point.longitude);
    if (nativeRes?.detailed) {
      placeCache.set(key, nativeRes.text);
      return nativeRes.text;
    }

    // 2. Nominatim (OSM street/neighbourhood without random POI snapping).
    let resolved = await fetchNominatimAddress(point.latitude, point.longitude);

    // 3. ArcGIS restricted to streets/localities only, within 250 m of actual pin.
    if (!resolved) {
      resolved = await fetchArcGisAddress(point.latitude, point.longitude);
    }

    // 4. Photon fallback.
    if (!resolved) {
      resolved = await fetchPhotonAddress(point.latitude, point.longitude);
    }

    // Fallback to coarse native city/region if all web lookups failed.
    const finalName = resolved || nativeRes?.text || null;
    if (finalName) placeCache.set(key, finalName);
    return finalName;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, promise);
  return promise;
}
