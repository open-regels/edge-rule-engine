// Time zones as java.time knows them, with the rules of the platform's Intl API. A zone is a fixed
// offset (`+01:00`, `Z`) or a region (`Europe/Paris`, `UTC`, `UTC+01:00`) whose offset depends on
// the instant. Operaton 2.1.5 runs Java 17 with tzdata 2026b; the browser brings its own tzdata,
// which agrees for any date its rules have not changed for.

/** A zone: a fixed offset in seconds, or a region with an id. */
export interface OffsetZone {
  readonly offset: number;
}
export interface RegionZone {
  readonly region: string;
}
export type Zone = OffsetZone | RegionZone;

export const isOffsetZone = (zone: Zone): zone is OffsetZone => 'offset' in zone;

/** Java's ZoneOffset.getId: `Z`, `+01:00`, `-05:30`, `+01:00:30`. */
export function offsetId(seconds: number): string {
  if (seconds === 0) return 'Z';
  const sign = seconds < 0 ? '-' : '+';
  const abs = Math.abs(seconds);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(Math.floor(abs / 3600))}:${pad(Math.floor(abs / 60) % 60)}`;
  return `${sign}${hms}${abs % 60 === 0 ? '' : `:${pad(abs % 60)}`}`;
}

/** Java's ZoneOffset.of: `Z`, `±h`, `±hh`, `±hh:mm`, `±hhmm`, `±hh:mm:ss`, `±hhmmss`; ±18:00. */
export function parseOffset(text: string): number | undefined {
  if (text === 'Z') return 0;
  const match =
    /^([+-])(\d{1,2})$/.exec(text) ??
    /^([+-])(\d{2}):?(\d{2})$/.exec(text) ??
    /^([+-])(\d{2}):(\d{2}):(\d{2})$/.exec(text) ??
    /^([+-])(\d{2})(\d{2})(\d{2})$/.exec(text);
  if (!match) return undefined;
  const [hours, minutes = 0, seconds = 0] = match.slice(2).map(Number) as [
    number,
    number?,
    number?,
  ];
  if (hours > 18 || minutes > 59 || seconds > 59) return undefined;
  const total = hours * 3600 + minutes * 60 + seconds;
  if (total > 18 * 3600) return undefined;
  return match[1] === '-' ? -total : total;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(region: string): Intl.DateTimeFormat | undefined {
  let format = formatters.get(region);
  if (format) return format;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: region,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    return undefined;
  }
  formatters.set(region, format);
  return format;
}

const FIXED_REGIONS = ['UTC', 'GMT', 'UT'];

/**
 * Java's ZoneId.of: an offset, a prefixed offset (`UTC+01:00`) or a region the time-zone database
 * has. Region ids are case-sensitive in Java, so a case variant the platform would accept is not
 * a zone. Undefined when the text names no zone.
 */
export function parseZone(text: string): Zone | undefined {
  if (text === 'Z' || text.startsWith('+') || text.startsWith('-')) {
    const offset = parseOffset(text);
    return offset === undefined ? undefined : { offset };
  }
  for (const prefix of FIXED_REGIONS) {
    if (text === prefix) return { region: prefix };
    if (text.startsWith(prefix) && /^[+-]/.test(text.slice(prefix.length))) {
      const offset = parseOffset(text.slice(prefix.length));
      if (offset === undefined) return undefined;
      return { region: offset === 0 ? prefix : `${prefix}${offsetId(offset)}` };
    }
  }
  if (!/^[A-Za-z][A-Za-z0-9~/._+-]+$/.test(text)) return undefined;
  const format = formatter(text);
  if (!format) return undefined;
  const resolved = format.resolvedOptions().timeZone;
  if (resolved !== text && resolved.toLowerCase() === text.toLowerCase()) return undefined;
  return { region: text };
}

/** The id of a zone, as Java's ZoneId.getId gives it. */
export function zoneId(zone: Zone): string {
  return isOffsetZone(zone) ? offsetId(zone.offset) : zone.region;
}

const MS_PER_DAY = 86_400_000;

/** The offset of a zone at an instant, in seconds. */
export function offsetAt(zone: Zone, epochSecond: number): number {
  if (isOffsetZone(zone)) return zone.offset;
  const fixed = fixedRegionOffset(zone.region);
  if (fixed !== undefined) return fixed;
  const format = formatter(zone.region) as Intl.DateTimeFormat;
  // Intl's range of instants; beyond it, the offset at its end.
  const ms = Math.min(Math.max(epochSecond * 1000, -8.64e15), 8.64e15);
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(ms))) parts[part.type] = part.value;
  // The year of the era: 1 BC is year 0.
  const year = parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year);
  const local = new Date(0);
  local.setUTCFullYear(year, Number(parts.month) - 1, Number(parts.day));
  local.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second), 0);
  return Math.round((local.getTime() - Math.floor(ms / 1000) * 1000) / 1000);
}

function fixedRegionOffset(region: string): number | undefined {
  for (const prefix of FIXED_REGIONS) {
    if (region === prefix) return 0;
    if (region.startsWith(prefix) && /^[+-]/.test(region.slice(prefix.length))) {
      return parseOffset(region.slice(prefix.length));
    }
  }
  return undefined;
}

/**
 * The offset for a local date-time (seconds from the epoch, read as if at UTC) in a zone, as
 * ZonedDateTime.ofLocal resolves it: the one valid offset; in an overlap the preferred offset if it
 * is valid, else the earlier one; in a gap the offset after it, with the local time moved forward
 * by the length of the gap (returned as `shift`).
 */
export function resolveLocal(
  zone: Zone,
  localSecond: number,
  preferred?: number
): { offset: number; shift: number } {
  if (isOffsetZone(zone)) return { offset: zone.offset, shift: 0 };
  const day = MS_PER_DAY / 1000;
  const before = offsetAt(zone, localSecond - day);
  const after = offsetAt(zone, localSecond + day);
  const valid = [...new Set([before, after])].filter(
    (offset) => offsetAt(zone, localSecond - offset) === offset
  );
  if (valid.length === 1) return { offset: valid[0] as number, shift: 0 };
  if (valid.length > 1) {
    return {
      offset: preferred !== undefined && valid.includes(preferred) ? preferred : before,
      shift: 0,
    };
  }
  // A gap: the offset after the transition, the local time later by the gap's length.
  return { offset: after, shift: after - before };
}

/**
 * The standard offset of a zone now, as ZonedTime uses for a time with a region: the smaller of
 * its offsets in January and July of this year (summer time adds to the standard offset).
 */
export function standardOffsetNow(zone: Zone): number {
  if (isOffsetZone(zone)) return zone.offset;
  const year = new Date().getUTCFullYear();
  const january = offsetAt(zone, Date.UTC(year, 0, 1) / 1000);
  const july = offsetAt(zone, Date.UTC(year, 6, 1) / 1000);
  return Math.min(january, july);
}

/** The zone the platform runs in, as Java's ZoneId.systemDefault. */
export function systemZone(): Zone {
  const region = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return parseZone(region) ?? { region: 'UTC' };
}
