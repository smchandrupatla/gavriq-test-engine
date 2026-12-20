/**
 * Time for aggregate windows: ISO 8601 durations, IANA time zones, local days and business
 * days. Pure functions; no clock is read here.
 *
 * Every rule of where a window edge falls is decided in sequence.ts and documented in
 * kinds.ts WINDOW_TYPE_HELP. This module only answers "which local day / business day /
 * tumbling block is this instant in".
 */

const DAY_MS = 86_400_000;
/** Longest window a rule may use: one year and a day. */
const MAX_WINDOW_MS = 366 * DAY_MS;

function fail(message: string): never {
  throw Object.assign(new Error(message), { code: "validation_failed" });
}

/** A parsed window length. `days` is set when the duration is a whole number of days. */
export type Duration = { text: string; ms: number; days: number | null };

/**
 * Parses an ISO 8601 duration such as PT24H, P1D, P2W or P1DT12H. Years and months are
 * refused: their length changes from one to the next, so a window in them would have two
 * meanings. Durations below one second or above MAX_WINDOW_MS are refused too.
 */
export function parseDuration(raw: unknown): Duration {
  const text = String(raw ?? "").trim().toUpperCase();
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text);
  if (!m || text === "P" || text.endsWith("T")) {
    if (/^P(?:\d+Y)|^P(?:\d+Y)?\d+M/.test(text)) fail("window.length cannot use years or months; use days (for example P30D)");
    fail("window.length must be an ISO 8601 duration such as PT24H, P1D or P7D");
  }
  const part = (index: number) => {
    const value = m[index];
    return value === undefined ? 0 : Number(value);
  };
  const ms = Math.round(((part(1) * 7 + part(2)) * 86_400 + part(3) * 3600 + part(4) * 60 + part(5)) * 1000);
  if (ms < 1000) fail("window.length must be at least one second");
  if (ms > MAX_WINDOW_MS) fail("window.length must be at most 366 days");
  return { text, ms, days: ms % DAY_MS === 0 ? ms / DAY_MS : null };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True when the name is a time zone this runtime knows (an IANA name such as Australia/Sydney, or UTC). */
export function isValidTimeZone(timeZone: unknown): boolean {
  if (typeof timeZone !== "string" || !timeZone.trim() || timeZone.length > 64) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock date and time of an instant in a time zone (weekday 0 = Sunday). */
export function localParts(epochMs: number, timeZone: string) {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(epochMs))) parts[p.type] = p.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
    weekday: parts.weekday === undefined ? 0 : WEEKDAYS[parts.weekday] ?? 0,
  };
}

/** The local calendar day of an instant, as a day number (days since 1970-01-01). */
export function localDayNumber(epochMs: number, timeZone: string): number {
  const p = localParts(epochMs, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day) / DAY_MS;
}

/** The weekday of a day number (0 = Sunday). 1970-01-01 was a Thursday. */
export function weekdayOfDay(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/**
 * The business day an instant counts toward, as a running number of business days.
 * Saturday and Sunday roll forward to the next Monday, the way a bank books weekend
 * payments. No public-holiday calendar is applied (Wave 1); every weekday is a business day.
 */
export function businessDayNumber(epochMs: number, timeZone: string): number {
  let day = localDayNumber(epochMs, timeZone);
  const w = weekdayOfDay(day);
  if (w === 6) day += 2;
  else if (w === 0) day += 1;
  const mondayOffset = (weekdayOfDay(day) + 6) % 7; // 0 on Monday
  const monday = day - mondayOffset;
  const firstMonday = -3; // 1969-12-29
  return ((monday - firstMonday) / 7) * 5 + mondayOffset;
}

/**
 * The instant a local wall-clock time has in a time zone (day = local day number). A local
 * time the clock skips (spring forward) maps to the instant just after the jump; a local time
 * that happens twice (fall back) maps to one of its two instants. The scenario planner only
 * places events at 09:00, just before midnight and just after it, never in a changeover hour.
 */
export function zonedInstant(day: number, hour: number, minute: number, second: number, timeZone: string): number {
  const wall = day * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000;
  const wallOf = (ms: number) => {
    const p = localParts(ms, timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  let guess = wall;
  let previous = wall;
  for (let i = 0; i < 4; i++) {
    const seen = wallOf(guess);
    if (seen === wall) return guess;
    previous = guess;
    guess += wall - seen;
  }
  // Still alternating between the two sides of a skipped hour: take the later one.
  return Math.max(guess, previous);
}

/**
 * The tumbling block an instant falls in, as a number that never goes down as time goes on.
 * A block of a whole number of days is that many local calendar days, counted from
 * 1970-01-01 in the rule's time zone. A shorter block is a slice of real elapsed time from the
 * local midnight that starts the instant's day, so a daylight-saving change never makes a
 * later event land in an earlier block (the day just has one block more or less).
 */
export function tumblingBlock(epochMs: number, timeZone: string, lengthMs: number): number {
  const day = localDayNumber(epochMs, timeZone);
  if (lengthMs % DAY_MS === 0) return Math.floor(day / (lengthMs / DAY_MS));
  const perDay = Math.ceil((25 * 3_600_000) / lengthMs);
  const sinceMidnight = epochMs - zonedInstant(day, 0, 0, 0, timeZone);
  return day * perDay + Math.floor(Math.max(0, sinceMidnight) / lengthMs);
}

const OFFSETLESS_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Epoch milliseconds of an ISO 8601 text or a number; NaN when it is neither. A date and time
 * written without an offset ("2026-03-06T23:30:00") is read as UTC, the same as a date on its
 * own, so the result never depends on the time zone of the machine the API runs on.
 */
export function toEpochMs(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && value.trim()) {
    const text = value.trim();
    return Date.parse(OFFSETLESS_DATE_TIME.test(text) ? `${text}Z` : text);
  }
  return NaN;
}
