import type { ProviderName } from './tasks/routing.ts';

const PACIFIC_TZ = 'America/Los_Angeles';

const pacificPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface DateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function getPacificParts(timestampMs: number): DateParts {
  const parts = pacificPartsFormatter.formatToParts(new Date(timestampMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    const val = Number(part.value);
    if (part.type === 'year') year = val;
    else if (part.type === 'month') month = val;
    else if (part.type === 'day') day = val;
    else if (part.type === 'hour') hour = val === 24 ? 0 : val;
    else if (part.type === 'minute') minute = val;
    else if (part.type === 'second') second = val;
  }
  return { year, month, day, hour, minute, second };
}

export function minuteBucket(nowMs: number): number {
  return Math.floor(nowMs / 60_000);
}

export function nextMinuteResetMs(nowMs: number): number {
  return (minuteBucket(nowMs) + 1) * 60_000;
}

export function utcDayBucket(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function pacificDayBucket(nowMs: number): string {
  const p = getPacificParts(nowMs);
  const m = String(p.month).padStart(2, '0');
  const d = String(p.day).padStart(2, '0');
  return `${p.year}-${m}-${d}`;
}

export function dayBucketForProvider(provider: ProviderName, nowMs: number): string {
  return provider === 'gemini' ? pacificDayBucket(nowMs) : utcDayBucket(nowMs);
}

export function nextUtcMidnightMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

export function nextPacificMidnightMs(nowMs: number): number {
  const nowParts = getPacificParts(nowMs);
  const nextDateUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1));
  const targetYear = nextDateUtc.getUTCFullYear();
  const targetMonth = nextDateUtc.getUTCMonth() + 1;
  const targetDay = nextDateUtc.getUTCDate();
  const targetWallMs = Date.UTC(targetYear, targetMonth - 1, targetDay, 0, 0, 0, 0);

  // Start with PST (UTC-8) estimate and refine against actual America/Los_Angeles offset (handles PDT/PST DST).
  let candidate = targetWallMs + 8 * 3_600_000;
  for (let i = 0; i < 3; i += 1) {
    const p = getPacificParts(candidate);
    const actualWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = targetWallMs - actualWallMs;
    if (diff === 0) break;
    candidate += diff;
  }

  return candidate > nowMs ? candidate : nowMs + 60_000;
}

export function nextDailyResetMs(provider: ProviderName, nowMs: number): number {
  return provider === 'gemini' ? nextPacificMidnightMs(nowMs) : nextUtcMidnightMs(nowMs);
}

export function computeCooldownUntilMs(
  provider: ProviderName,
  outcome: 'rate_limited' | 'daily_exhausted' | 'auth' | 'key_unavailable',
  nowMs: number,
  retryAfterSeconds?: number,
): number {
  if (outcome === 'auth') {
    return nowMs + 24 * 60 * 60 * 1_000;
  }
  if (outcome === 'key_unavailable') {
    return nowMs + 60 * 1_000;
  }
  if (outcome === 'daily_exhausted') {
    const resetMs = nextDailyResetMs(provider, nowMs);
    if (
      provider === 'groq'
      && typeof retryAfterSeconds === 'number'
      && Number.isFinite(retryAfterSeconds)
      && retryAfterSeconds > 0
    ) {
      return Math.max(nowMs + Math.ceil(retryAfterSeconds) * 1_000, nowMs + 60_000);
    }
    return resetMs;
  }
  // 'rate_limited'
  if (
    typeof retryAfterSeconds === 'number'
    && Number.isFinite(retryAfterSeconds)
    && retryAfterSeconds > 0
  ) {
    return nowMs + Math.ceil(retryAfterSeconds) * 1_000;
  }
  return nowMs + 60 * 1_000;
}
