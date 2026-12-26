export function extractInviteCode(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/[?&]code=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4})/i)
    ?? trimmed.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4})\b/i);
  return (match?.[1] ?? trimmed).toLowerCase();
}

export function isValidInviteCode(code: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$/.test(code.trim().toLowerCase());
}

export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function formatRelativeTime(value: string, nowMs: number = Date.now()): string {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function isLocationStale(value: string, thresholdMinutes = 15, nowMs: number = Date.now()): boolean {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return true;
  return nowMs - timestamp > thresholdMinutes * 60_000;
}

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = 6371;
  const dLat = (bLat - aLat) * Math.PI / 180;
  const dLon = (bLon - aLon) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const COMPASS_LABELS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export function compassBearing(fromLat: number, fromLon: number, toLat: number, toLon: number): string {
  const phi1 = (fromLat * Math.PI) / 180;
  const phi2 = (toLat * Math.PI) / 180;
  const dLon = ((toLon - fromLon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return COMPASS_LABELS[Math.round(deg / 45) % 8];
}

export function formatDaysTogether(createdAt: string, nowMs: number = Date.now()): string {
  const start = new Date(createdAt).getTime();
  if (Number.isNaN(start)) return '';
  const days = Math.max(1, Math.floor((nowMs - start) / 86_400_000) + 1);
  return days === 1 ? 'Day 1 together' : `${days} days together`;
}

export function daysUntilNextAnniversary(dateStr: string, nowMs: number = Date.now()): number | null {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date(nowMs);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const month = parsed.getUTCMonth();
  const day = parsed.getUTCDate();
  let candidate = Date.UTC(now.getUTCFullYear(), month, day);
  if (candidate < todayUtc) {
    candidate = Date.UTC(now.getUTCFullYear() + 1, month, day);
  }
  return Math.round((candidate - todayUtc) / 86_400_000);
}

export function findNextPriority(existingPriorities: number[], max = 10): number | null {
  const used = new Set(existingPriorities);
  for (let slot = 1; slot <= max; slot++) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

export function isValidPhoneNumber(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 3 || trimmed.length > 40) return false;
  if (!/^[+()\d\s.-]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 3 && digits.length <= 20;
}

export function isValidTime24h(value: string | null | undefined): boolean {
  return !!value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, message = 'Request timed out'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
