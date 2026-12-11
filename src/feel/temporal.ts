// FEEL's times, date-times and durations, as feel-scala 1.21.1 holds them in java.time types:
//
//   local time       LocalTime          time("10:30:00")
//   time             ZonedTime          time("10:30:00+01:00"), time("10:30:00@Europe/Paris")
//   local date-time  LocalDateTime      date and time("2020-01-01T10:30:00")
//   date-time        ZonedDateTime      date and time("2020-01-01T10:30:00@Europe/Paris")
//   years and months Period             duration("P1Y2M")
//   days and time    Duration           duration("P1DT2H")
//
// (A date is a FeelDate, date.ts.) Each parses with the grammar of feel-scala's formatters, prints
// as its toString and computes as java.time does: the details are recorded in
// test/fixtures/snippets/feel-temporal.json.
import { FeelDate } from './date.ts';
import {
  isOffsetZone,
  offsetAt,
  offsetId,
  parseZone,
  resolveLocal,
  standardOffsetNow,
  type Zone,
  zoneId,
} from './zones.ts';

const NANOS_PER_SECOND = 1_000_000_000;
const BIG_NANOS_PER_SECOND = 1_000_000_000n;
const BIG_NANOS_PER_DAY = 86_400n * BIG_NANOS_PER_SECOND;

const pad2 = (n: number) => String(n).padStart(2, '0');
const bigFloorDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : -((-a + b - 1n) / b));

/** appendFraction(NANO_OF_SECOND, 0, 9, true): nothing for 0, else the digits without trailing zeros. */
function fraction(nanos: number): string {
  return nanos === 0 ? '' : `.${String(nanos).padStart(9, '0').replace(/0+$/, '')}`;
}

/** The nanoseconds of a fraction's digits (`5` → 500000000). */
const fractionNanos = (digits: string | undefined) => (digits ? Number(digits.padEnd(9, '0')) : 0);

// ---------------------------------------------------------------------------------------------
// local time

/** A time of day without offset or zone (Java's LocalTime). */
export class FeelLocalTime {
  /** Nanoseconds from midnight. */
  readonly nanoOfDay: number;

  constructor(nanoOfDay: number) {
    this.nanoOfDay = nanoOfDay;
  }

  /** LocalTime.of: undefined when a field is out of range. */
  static of(hour: number, minute: number, second = 0, nano = 0): FeelLocalTime | undefined {
    const fields = [hour, minute, second, nano];
    if (!fields.every(Number.isInteger)) return undefined;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return undefined;
    }
    if (nano < 0 || nano >= NANOS_PER_SECOND) return undefined;
    return new FeelLocalTime(((hour * 60 + minute) * 60 + second) * NANOS_PER_SECOND + nano);
  }

  get hour(): number {
    return Math.floor(this.nanoOfDay / (3600 * NANOS_PER_SECOND));
  }
  get minute(): number {
    return Math.floor(this.nanoOfDay / (60 * NANOS_PER_SECOND)) % 60;
  }
  get second(): number {
    return Math.floor(this.nanoOfDay / NANOS_PER_SECOND) % 60;
  }
  get nano(): number {
    return this.nanoOfDay % NANOS_PER_SECOND;
  }
  get secondOfDay(): number {
    return Math.floor(this.nanoOfDay / NANOS_PER_SECOND);
  }

  /** LocalTime.plus(Duration): wraps around midnight. */
  plus(duration: DaysTimeDuration): FeelLocalTime {
    const nanos = BigInt(this.nanoOfDay) + (duration.nanos % BIG_NANOS_PER_DAY);
    return new FeelLocalTime(
      Number(((nanos % BIG_NANOS_PER_DAY) + BIG_NANOS_PER_DAY) % BIG_NANOS_PER_DAY)
    );
  }

  equals(other: FeelLocalTime): boolean {
    return this.nanoOfDay === other.nanoOfDay;
  }

  compareTo(other: FeelLocalTime): number {
    return Math.sign(this.nanoOfDay - other.nanoOfDay);
  }

  /** feel-scala's localTimeFormatter, and ISO_LOCAL_TIME: `10:30:00`, `10:30:00.5`. */
  toString(): string {
    return `${pad2(this.hour)}:${pad2(this.minute)}:${pad2(this.second)}${fraction(this.nano)}`;
  }

  /** Java's LocalTime.toString: `10:30`, `10:30:15`, `10:30:15.500`. */
  toJavaString(): string {
    const { second, nano } = this;
    let text = `${pad2(this.hour)}:${pad2(this.minute)}`;
    if (second > 0 || nano > 0) {
      text += `:${pad2(second)}`;
      if (nano > 0) {
        if (nano % 1_000_000 === 0) text += `.${String(nano / 1_000_000).padStart(3, '0')}`;
        else if (nano % 1000 === 0) text += `.${String(nano / 1000).padStart(6, '0')}`;
        else text += `.${String(nano).padStart(9, '0')}`;
      }
    }
    return text;
  }
}

const TIME = String.raw`(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{0,9}))?)?`;

/**
 * A local time by one of feel-scala's time formatters: two-digit fields, the seconds optional.
 * `smart` is the default resolver, which reads 24:00:00 as midnight; date-times use STRICT.
 */
function localTimeOf(match: string[], from: number, smart: boolean): FeelLocalTime | undefined {
  const [h, m, s, f] = match.slice(from, from + 4);
  const hour = Number(h);
  const nano = fractionNanos(f);
  if (smart && hour === 24 && m === '00' && (s ?? '00') === '00' && nano === 0) {
    return new FeelLocalTime(0);
  }
  return FeelLocalTime.of(hour, Number(m), Number(s ?? 0), nano);
}

/** timeFormatterWithOptionalPrefix: `[T]HH:mm[:ss[.fraction]]`. */
export function parseLocalTime(text: string): FeelLocalTime | undefined {
  const match = new RegExp(`^T?${TIME}$`).exec(text);
  return match ? localTimeOf([...match], 1, true) : undefined;
}

// ---------------------------------------------------------------------------------------------
// time

/** A time of day with an offset, and maybe a zone (feel-scala's ZonedTime). */
export class FeelTime {
  readonly local: FeelLocalTime;
  /** The offset in seconds. */
  readonly offset: number;
  /** The zone; null when the time has only an offset. */
  readonly zone: Zone | null;

  constructor(local: FeelLocalTime, offset: number, zone: Zone | null = null) {
    this.local = local;
    this.offset = offset;
    this.zone = zone;
  }

  /** ZonedTime.of(time, zone): a region takes its standard offset of today. */
  static inZone(local: FeelLocalTime, zone: Zone): FeelTime {
    if (isOffsetZone(zone)) return new FeelTime(local, zone.offset);
    return new FeelTime(local, standardOffsetNow(zone), zone);
  }

  /** Nanoseconds from midnight at UTC, which orders times. */
  get nanos(): number {
    return this.local.nanoOfDay - this.offset * NANOS_PER_SECOND;
  }

  plus(duration: DaysTimeDuration): FeelTime {
    return new FeelTime(this.local.plus(duration), this.offset, this.zone);
  }

  /** ZonedTime.between: the distance, always positive. */
  between(other: FeelTime): DaysTimeDuration {
    return new DaysTimeDuration(BigInt(Math.abs(this.nanos - other.nanos)));
  }

  compareTo(other: FeelTime): number {
    return Math.sign(this.nanos - other.nanos);
  }

  /** Equal as ZonedTime's fields are: the same local time, offset and zone. */
  equals(other: FeelTime): boolean {
    return (
      this.local.equals(other.local) &&
      this.offset === other.offset &&
      (this.zone === null
        ? other.zone === null
        : other.zone !== null && zoneId(this.zone) === zoneId(other.zone))
    );
  }

  /** ZonedTime.format: `10:30:00+01:00`, `10:30:00@Europe/Paris`. */
  toString(): string {
    return this.zone ? `${this.local.toString()}@${zoneId(this.zone)}` : this.isoString();
  }

  /** ZonedTime.formatToIso: the offset, never the zone. */
  isoString(): string {
    return this.local.toString() + offsetId(this.offset);
  }

  /** Java's OffsetTime.toString, which the time becomes outside FEEL. */
  toJavaString(): string {
    return this.local.toJavaString() + offsetId(this.offset);
  }
}

/** ZonedTime.parse, by timeFormatterWithOffsetAndOptionalPrefix. */
function parseZonedTime(text: string): FeelTime | undefined {
  const match = new RegExp(String.raw`^T?${TIME}(?:([+-]\d{2}:\d{2}(?::\d{2})?|Z)|@(.+))$`).exec(
    text
  );
  if (!match) return undefined;
  const local = localTimeOf([...match], 1, true);
  if (!local) return undefined;
  const [offsetText, regionText] = [match[5], match[6]];
  if (offsetText !== undefined) {
    const zone = parseZone(offsetText);
    return zone && isOffsetZone(zone) ? new FeelTime(local, zone.offset) : undefined;
  }
  const zone = parseZone(regionText as string);
  return zone ? FeelTime.inZone(local, zone) : undefined;
}

const OFFSET_TIME = /^T?\d{2}:\d{2}:\d{2}(\.\d{1,9})?([+-]\d{2}:\d{2}|Z|@.*)$/;

/** isOffsetTime: whether `time(…)` reads the text as a time with offset or zone. */
export const isOffsetTime = (text: string) => OFFSET_TIME.test(text);

/** `time(text)`: a time when the text has an offset or zone, else a local time. */
export function parseTime(text: string): FeelTime | FeelLocalTime | undefined {
  return isOffsetTime(text) ? parseZonedTime(text) : parseLocalTime(text);
}

// ---------------------------------------------------------------------------------------------
// local date-time

/** A date and a time of day, without offset or zone (Java's LocalDateTime). */
export class FeelLocalDateTime {
  readonly date: FeelDate;
  readonly time: FeelLocalTime;

  constructor(date: FeelDate, time: FeelLocalTime) {
    this.date = date;
    this.time = time;
  }

  static ofEpochSecond(epochSecond: number, nano: number): FeelLocalDateTime {
    const days = Math.floor(epochSecond / 86_400);
    const secondOfDay = epochSecond - days * 86_400;
    return new FeelLocalDateTime(
      FeelDate.ofEpochDay(days),
      new FeelLocalTime(secondOfDay * NANOS_PER_SECOND + nano)
    );
  }

  /** Seconds from 1970-01-01T00:00, read as if at UTC. */
  get epochSecond(): number {
    return this.date.epochDay * 86_400 + this.time.secondOfDay;
  }

  plusMonths(months: number): FeelLocalDateTime {
    return new FeelLocalDateTime(this.date.plusMonths(months), this.time);
  }

  plus(duration: DaysTimeDuration): FeelLocalDateTime {
    const nanos =
      BigInt(this.date.epochDay) * BIG_NANOS_PER_DAY + BigInt(this.time.nanoOfDay) + duration.nanos;
    const days = bigFloorDiv(nanos, BIG_NANOS_PER_DAY);
    return new FeelLocalDateTime(
      FeelDate.ofEpochDay(Number(days)),
      new FeelLocalTime(Number(nanos - days * BIG_NANOS_PER_DAY))
    );
  }

  /** Nanoseconds from 1970-01-01T00:00, read as if at UTC. */
  get epochNanos(): bigint {
    return BigInt(this.date.epochDay) * BIG_NANOS_PER_DAY + BigInt(this.time.nanoOfDay);
  }

  compareTo(other: FeelLocalDateTime): number {
    const days = this.date.epochDay - other.date.epochDay;
    return Math.sign(days !== 0 ? days : this.time.nanoOfDay - other.time.nanoOfDay);
  }

  equals(other: FeelLocalDateTime): boolean {
    return this.compareTo(other) === 0;
  }

  /** localDateTimeFormatter and ISO_LOCAL_DATE_TIME: `2020-01-01T10:30:00`. */
  toString(): string {
    return `${this.date.toString()}T${this.time.toString()}`;
  }

  /** Java's LocalDateTime.toString: `2020-01-01T10:30`. */
  toJavaString(): string {
    return `${this.date.toString()}T${this.time.toJavaString()}`;
  }
}

const DATE = String.raw`(-?\d{4,9})-(\d{2})-(\d{2})`;

/** The date and time of a date-time match, by the STRICT dateFormatter and timeFormatterWithPrefix. */
function localDateTimeOf(match: string[]): FeelLocalDateTime | undefined {
  const date = FeelDate.of(Number(match[1]), Number(match[2]), Number(match[3]));
  const time = localTimeOf(match, 4, false);
  return date && time ? new FeelLocalDateTime(date, time) : undefined;
}

/** localDateTimeFormatter. */
export function parseLocalDateTime(text: string): FeelLocalDateTime | undefined {
  const match = new RegExp(`^${DATE}T${TIME}$`).exec(text);
  return match ? localDateTimeOf([...match]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// date-time

/** A date-time in a zone, or at an offset (Java's ZonedDateTime). */
export class FeelDateTime {
  readonly local: FeelLocalDateTime;
  readonly offset: number;
  /** A region, or the offset itself when the date-time has no zone. */
  readonly zone: Zone;

  constructor(local: FeelLocalDateTime, offset: number, zone: Zone) {
    this.local = local;
    this.offset = offset;
    this.zone = zone;
  }

  /** ZonedDateTime.ofLocal: the offset resolved in the zone, preferring `preferred`. */
  static ofLocal(local: FeelLocalDateTime, zone: Zone, preferred?: number): FeelDateTime {
    const { offset, shift } = resolveLocal(zone, local.epochSecond, preferred);
    const shifted = shift === 0 ? local : local.plus(DaysTimeDuration.ofSeconds(shift));
    return new FeelDateTime(shifted, offset, zone);
  }

  /** ZonedDateTime.ofInstant. */
  static ofInstant(epochSecond: number, nano: number, zone: Zone): FeelDateTime {
    const offset = offsetAt(zone, epochSecond);
    return new FeelDateTime(
      FeelLocalDateTime.ofEpochSecond(epochSecond + offset, nano),
      offset,
      zone
    );
  }

  /** The current date-time in a zone, at the platform clock. */
  static now(zone: Zone): FeelDateTime {
    const nanos = nowNanos();
    const epochSecond = Number(bigFloorDiv(nanos, BIG_NANOS_PER_SECOND));
    return FeelDateTime.ofInstant(
      epochSecond,
      Number(nanos - BigInt(epochSecond) * BIG_NANOS_PER_SECOND),
      zone
    );
  }

  /** Whether the date-time has a zone, not only an offset (ValDateTime.hasTimeZone). */
  get hasZone(): boolean {
    return !isOffsetZone(this.zone);
  }

  get epochSecond(): number {
    return this.local.epochSecond - this.offset;
  }

  get epochNanos(): bigint {
    return this.local.epochNanos - BigInt(this.offset) * BIG_NANOS_PER_SECOND;
  }

  /** Months are added to the local date-time, keeping the offset if it is still valid. */
  plusMonths(months: number): FeelDateTime {
    return FeelDateTime.ofLocal(this.local.plusMonths(months), this.zone, this.offset);
  }

  /** A duration is added to the instant. */
  plus(duration: DaysTimeDuration): FeelDateTime {
    const nanos = this.epochNanos + duration.nanos;
    const epochSecond = bigFloorDiv(nanos, BIG_NANOS_PER_SECOND);
    return FeelDateTime.ofInstant(
      Number(epochSecond),
      Number(nanos - epochSecond * BIG_NANOS_PER_SECOND),
      this.zone
    );
  }

  withZoneSameInstant(zone: Zone): FeelDateTime {
    return FeelDateTime.ofInstant(this.epochSecond, this.local.time.nano, zone);
  }

  /** ChronoZonedDateTime.compareTo: the instant, then the local date-time, then the zone id. */
  compareTo(other: FeelDateTime): number {
    const instant = this.epochNanos - other.epochNanos;
    if (instant !== 0n) return instant < 0n ? -1 : 1;
    const local = this.local.compareTo(other.local);
    if (local !== 0) return local;
    const [a, b] = [zoneId(this.zone), zoneId(other.zone)];
    return a < b ? -1 : a > b ? 1 : 0;
  }

  /** ZonedDateTime.equals: the same local date-time, offset and zone. */
  equals(other: FeelDateTime): boolean {
    return (
      this.local.equals(other.local) &&
      this.offset === other.offset &&
      isOffsetZone(this.zone) === isOffsetZone(other.zone) &&
      zoneId(this.zone) === zoneId(other.zone)
    );
  }

  /** ValDateTime.format: `2020-01-01T10:30:00+01:00`, `2020-01-01T10:30:00@Europe/Paris`. */
  toString(): string {
    return this.hasZone ? `${this.local.toString()}@${zoneId(this.zone)}` : this.offsetString();
  }

  /** ISO_OFFSET_DATE_TIME: `2020-01-01T10:30:00+01:00`. */
  offsetString(): string {
    return this.local.toString() + offsetId(this.offset);
  }

  /** ISO_ZONED_DATE_TIME: the offset, and the zone in brackets. */
  zonedString(): string {
    return this.offsetString() + (this.hasZone ? `[${zoneId(this.zone)}]` : '');
  }

  /** Java's ZonedDateTime.toString. */
  toJavaString(): string {
    const text = this.local.toJavaString() + offsetId(this.offset);
    return this.hasZone ? `${text}[${zoneId(this.zone)}]` : text;
  }
}

let lastNow = 0n;

/** The platform clock in nanoseconds; never the same twice, as Java's clock advances. */
function nowNanos(): bigint {
  const performance = (globalThis as { performance?: { timeOrigin: number; now(): number } })
    .performance;
  const ms = performance ? performance.timeOrigin + performance.now() : Date.now();
  let nanos = BigInt(Math.floor(ms * 1000)) * 1000n;
  if (nanos <= lastNow) nanos = lastNow + 1n;
  lastNow = nanos;
  return nanos;
}

const OFFSET_DATE_TIME = new RegExp(
  String.raw`^-?([1-9]\d{0,4})?\d{4}-[01][0-9]-[0-3]\dT[0-2][0-9]:[0-5][0-9](:[0-5][0-9])?(\.\d{1,9})?(((([+-][01][0-9]:[0-5][0-9])|Z)(\[.+\])?)|@.*)$`
);
const LOCAL_DATE_TIME = new RegExp(
  String.raw`^-?([1-9]\d{0,4})?\d{4}-[01][0-9]-[0-3]\dT[0-2][0-9]:[0-5][0-9](:[0-5][0-9])?(\.\d{1,9})?$`
);

export const isOffsetDateTime = (text: string) => OFFSET_DATE_TIME.test(text);
export const isLocalDateTime = (text: string) => LOCAL_DATE_TIME.test(text);

/**
 * ZonedDateTime.parse with dateTimeFormatter: with an offset, the instant it names, in the zone of
 * the brackets if there is one; with only a zone, the local date-time resolved in it.
 */
export function parseDateTimeWithZone(text: string): FeelDateTime | undefined {
  const match = new RegExp(
    String.raw`^${DATE}T${TIME}(?:([+-]\d{2}:\d{2}(?::\d{2})?|Z)(?:\[(.+)\])?|@(.+))$`
  ).exec(text);
  if (!match) return undefined;
  const local = localDateTimeOf([...match]);
  if (!local) return undefined;
  const [offsetText, bracketed, region] = [match[8], match[9], match[10]];
  if (offsetText !== undefined) {
    const offsetZone = parseZone(offsetText);
    if (!offsetZone || !isOffsetZone(offsetZone)) return undefined;
    const zone = bracketed === undefined ? offsetZone : parseZone(bracketed);
    if (!zone) return undefined;
    return FeelDateTime.ofInstant(local.epochSecond - offsetZone.offset, local.time.nano, zone);
  }
  const zone = parseZone(region as string);
  return zone ? FeelDateTime.ofLocal(local, zone) : undefined;
}

// ---------------------------------------------------------------------------------------------
// durations

/** A duration in years and months (Java's Period, normalised: days are never part of it). */
export class YearsMonthsDuration {
  readonly totalMonths: number;

  constructor(totalMonths: number) {
    // -0 would print as 0 but is a different number.
    this.totalMonths = totalMonths === 0 ? 0 : totalMonths;
  }

  get years(): number {
    return Math.trunc(this.totalMonths / 12);
  }
  get months(): number {
    return this.totalMonths % 12 || 0;
  }

  equals(other: YearsMonthsDuration): boolean {
    return this.totalMonths === other.totalMonths;
  }

  compareTo(other: YearsMonthsDuration): number {
    return Math.sign(this.totalMonths - other.totalMonths);
  }

  /** ValYearMonthDuration.format: `P1Y2M`, `-P1Y2M`, `P0Y`. */
  toString(): string {
    const { years, months } = this;
    if (years === 0 && months === 0) return 'P0Y';
    const text = (y: number, m: number) => `P${y === 0 ? '' : `${y}Y`}${m === 0 ? '' : `${m}M`}`;
    return years <= 0 && months <= 0 ? `-${text(-years, -months)}` : text(years, months);
  }

  /** Java's Period.toString: `P1Y2M`, `P-1Y-2M`, `P0D`. */
  toJavaString(): string {
    const { years, months } = this;
    if (years === 0 && months === 0) return 'P0D';
    return `P${years === 0 ? '' : `${years}Y`}${months === 0 ? '' : `${months}M`}`;
  }
}

/** A duration in days and time (Java's Duration), exact to the nanosecond. */
export class DaysTimeDuration {
  readonly nanos: bigint;

  constructor(nanos: bigint) {
    this.nanos = nanos;
  }

  static ofSeconds(seconds: number): DaysTimeDuration {
    return new DaysTimeDuration(BigInt(seconds) * BIG_NANOS_PER_SECOND);
  }

  /** Duration.getSeconds: rounded down, so -1.5 seconds is -2 seconds and 0.5 more. */
  get seconds(): bigint {
    return bigFloorDiv(this.nanos, BIG_NANOS_PER_SECOND);
  }
  /** Duration.getNano: from 0 to 999999999. */
  get nano(): number {
    return Number(this.nanos - this.seconds * BIG_NANOS_PER_SECOND);
  }

  /** Duration.toMillis: rounded toward zero. */
  get millis(): bigint {
    return this.nanos / 1_000_000n;
  }

  get isZero(): boolean {
    return this.nanos === 0n;
  }

  /** toDays, toHours % 24, toMinutes % 60, getSeconds % 60: Java's long arithmetic. */
  get parts(): { days: bigint; hours: bigint; minutes: bigint; seconds: bigint } {
    const s = this.seconds;
    return {
      days: s / 86_400n,
      hours: (s / 3600n) % 24n,
      minutes: (s / 60n) % 60n,
      seconds: s % 60n,
    };
  }

  plus(other: DaysTimeDuration): DaysTimeDuration {
    return new DaysTimeDuration(this.nanos + other.nanos);
  }

  minus(other: DaysTimeDuration): DaysTimeDuration {
    return new DaysTimeDuration(this.nanos - other.nanos);
  }

  equals(other: DaysTimeDuration): boolean {
    return this.nanos === other.nanos;
  }

  compareTo(other: DaysTimeDuration): number {
    return this.nanos < other.nanos ? -1 : this.nanos > other.nanos ? 1 : 0;
  }

  /** ValDayTimeDuration.format: whole seconds only, `P1DT2H`, `-PT30M`, `P0D`. */
  toString(): string {
    const { days, hours, minutes, seconds } = this.parts;
    const all = [days, hours, minutes, seconds];
    if (all.every((n) => n === 0n)) return 'P0D';
    const text = (d: bigint, h: bigint, m: bigint, s: bigint) => {
      const time = [
        [h, 'H'],
        [m, 'M'],
        [s, 'S'],
      ]
        .filter(([n]) => n !== 0n)
        .map(([n, unit]) => `${n}${unit}`)
        .join('');
      return `P${d === 0n ? '' : `${d}D`}${time ? `T${time}` : ''}`;
    };
    return all.every((n) => n <= 0n)
      ? `-${text(-days, -hours, -minutes, -seconds)}`
      : text(days, hours, minutes, seconds);
  }

  /** Java's Duration.toString: `PT24H`, `PT1.5S`, `PT-0.5S`. */
  toJavaString(): string {
    if (this.nanos === 0n) return 'PT0S';
    const { seconds, nano } = this;
    const effective = seconds < 0n && nano > 0 ? seconds + 1n : seconds;
    const hours = effective / 3600n;
    const minutes = (effective % 3600n) / 60n;
    const secs = effective % 60n;
    let text = 'PT';
    if (hours !== 0n) text += `${hours}H`;
    if (minutes !== 0n) text += `${minutes}M`;
    if (secs === 0n && nano === 0 && text.length > 2) return text;
    text += seconds < 0n && nano > 0 && secs === 0n ? '-0' : String(secs);
    if (nano > 0) {
      const digits = String(seconds < 0n ? 2 * NANOS_PER_SECOND - nano : nano + NANOS_PER_SECOND);
      text += `.${digits.slice(1).replace(/0+$/, '')}`;
    }
    return `${text}S`;
  }

  /** As Jackson writes a Duration: its exact seconds as a decimal number (-1.5, not -2 + 0.5). */
  toSecondsNumber(): number {
    const negative = this.nanos < 0n;
    const digits = String(negative ? -this.nanos : this.nanos).padStart(10, '0');
    return Number(`${negative ? '-' : ''}${digits.slice(0, -9)}.${digits.slice(-9)}`);
  }
}

const YEAR_MONTH_DURATION = /^-?P-?(\d+Y)?-?(\d+M)?$/;
const DAY_TIME_DURATION = /^-?P(-?(\d+D)?(T-?(\d+H)?-?(\d+M)?-?(\d+(.\d*)?S)?)?)$/;

export const isYearMonthDuration = (text: string) => YEAR_MONTH_DURATION.test(text);
export const isDayTimeDuration = (text: string) => DAY_TIME_DURATION.test(text);

/** Java's Period.parse, normalised; FEEL's pattern admits only years and months. */
export function parsePeriod(text: string): YearsMonthsDuration | undefined {
  const match = /^([-+]?)P(?:([-+]?\d+)Y)?(?:([-+]?\d+)M)?(?:([-+]?\d+)W)?(?:([-+]?\d+)D)?$/i.exec(
    text
  );
  if (!match || match.slice(2).every((group) => group === undefined)) return undefined;
  if (match[4] !== undefined || match[5] !== undefined) return undefined;
  const months = Number(match[2] ?? 0) * 12 + Number(match[3] ?? 0);
  return new YearsMonthsDuration(match[1] === '-' ? -months : months);
}

/** Java's Duration.parse. */
export function parseDuration(text: string): DaysTimeDuration | undefined {
  const match =
    /^([-+]?)P(?:([-+]?\d+)D)?(T(?:([-+]?\d+)H)?(?:([-+]?\d+)M)?(?:([-+]?\d+)(?:[.,](\d{0,9}))?S)?)?$/i.exec(
      text
    );
  if (!match) return undefined;
  const [, sign, days, t, hours, minutes, seconds, digits] = match;
  if (t !== undefined && [hours, minutes, seconds].every((g) => g === undefined)) return undefined;
  if (t === undefined && days === undefined) return undefined;
  const whole =
    BigInt(days ?? 0) * 86_400n +
    BigInt(hours ?? 0) * 3600n +
    BigInt(minutes ?? 0) * 60n +
    BigInt(seconds ?? 0);
  let fractional = BigInt(fractionNanos(digits));
  if (seconds?.startsWith('-')) fractional = -fractional;
  const nanos = whole * BIG_NANOS_PER_SECOND + fractional;
  return new DaysTimeDuration(sign === '-' ? -nanos : nanos);
}

// ---------------------------------------------------------------------------------------------
// FEEL's parsing of temporal text

/** The value of `@"…"`, as feel-scala's parser reads it; undefined for no temporal value. */
export function parseTemporalLiteral(text: string): Temporal | undefined {
  if (FeelDate.parse(text)) return FeelDate.parse(text) as FeelDate;
  if (isOffsetTime(text)) return parseZonedTime(text);
  if (isOffsetDateTime(text)) return parseDateTimeWithZone(text);
  if (isLocalDateTime(text)) return parseLocalDateTime(text);
  if (isYearMonthDuration(text)) return parsePeriod(text);
  if (isDayTimeDuration(text)) return parseDuration(text);
  return parseLocalTime(text);
}

/** `date and time(text)`: a date is midnight; with an offset or zone a date-time. */
export function parseDateTime(text: string): FeelDateTime | FeelLocalDateTime | undefined {
  const date = FeelDate.parse(text);
  if (date) return new FeelLocalDateTime(date, new FeelLocalTime(0));
  if (isOffsetDateTime(text)) return parseDateTimeWithZone(text);
  if (isLocalDateTime(text)) return parseLocalDateTime(text);
  return undefined;
}

/** `duration(text)`. */
export function parseFeelDuration(
  text: string
): YearsMonthsDuration | DaysTimeDuration | undefined {
  if (isYearMonthDuration(text)) return parsePeriod(text);
  if (isDayTimeDuration(text)) return parseDuration(text);
  return undefined;
}

/** Every temporal value but the date. */
export type Temporal =
  | FeelDate
  | FeelLocalTime
  | FeelTime
  | FeelLocalDateTime
  | FeelDateTime
  | YearsMonthsDuration
  | DaysTimeDuration;
