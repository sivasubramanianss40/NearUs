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
    if (seen.has(key) || clean.some((prev) => prev.toLowerCase().includes(key))) continue;
    seen.add(key);
    clean.push(val);
    if (clean.length >= maxParts) break;
  }
  return clean.length ? clean.join(', ') : null;
}

async function fetchWithTimeout(url: string, headers: Record<string, string> = {}, ms = 5500): Promise<Response | null> {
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

/** 1. Esri ArcGIS World GeocodeServer — free, zero API key, pinpoint street + landmark accuracy. */
async function fetchArcGisAddress(latitude: number, longitude: number): Promise<string | null> {
  const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${encodeURIComponent(longitude)},${encodeURIComponent(latitude)}`;
  const res = await fetchWithTimeout(url, { Accept: 'application/json' });
  if (!res) return null;
  try {
    const data = (await res.json()) as {
      address?: {
        PlaceName?: string;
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
    const a = data.address;
    if (!a) return null;
    const formatted = joinUniqueParts([
      a.PlaceName,
      a.Address,
      a.Neighborhood || a.District || a.Sector,
      a.Subregion || a.City || a.Region,
    ]);
    if (formatted) return formatted;
    if (a.LongLabel) {
      return joinUniqueParts(a.LongLabel.split(',').slice(0, 4));
    }
    return null;
  } catch {
    return null;
  }
}

/** 2. Komoot Photon — fast OSM fallback with clean street & locality properties. */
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
    const street = p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street;
    return joinUniqueParts([p.name, street, p.locality || p.district, p.city || p.county || p.state]);
  } catch {
    return null;
  }
}

/** 3. OpenStreetMap Nominatim — final web fallback. */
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
 * Resolves exact landmark, street, neighborhood & city name for a GPS coordinate.
 * Provider order: ArcGIS -> Native device Geocoder -> Photon -> Nominatim.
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
    // 1. ArcGIS first (most detailed street + POI + neighborhood on Android without API keys)
    let resolved = await fetchArcGisAddress(point.latitude, point.longitude);

    // 2. Native device geocoder fallback
    if (!resolved) {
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
            result.name && result.name !== result.streetNumber ? result.name : null,
            streetLine,
            result.district || result.subregion,
            result.city || result.region,
          ]);
        }
      } catch {
        // Continue to Photon / Nominatim
      }
    }

    // 3. Photon fallback
    if (!resolved) {
      resolved = await fetchPhotonAddress(point.latitude, point.longitude);
    }

    // 4. Nominatim fallback
    if (!resolved) {
      resolved = await fetchNominatimAddress(point.latitude, point.longitude);
    }

    if (resolved) placeCache.set(key, resolved);
    return resolved;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, promise);
  return promise;
}
