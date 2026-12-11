/**
 * A FEEL date: a calendar date without time or zone (Java's `LocalDate`, proleptic Gregorian).
 * Immutable; compare with `compareDates` or `equals`.
 */
export class FeelDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;

  private constructor(year: number, month: number, day: number) {
    this.year = year;
    this.month = month;
    this.day = day;
  }

  /** The date, or null when the fields name no date (`date(2026, 2, 30)`). */
  static of(year: number, month: number, day: number): FeelDate | null {
    if (![year, month, day].every(Number.isInteger)) return null;
    // LocalDate's range: years -999999999 to 999999999.
    if (Math.abs(year) > 999_999_999) return null;
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    return new FeelDate(year, month, day);
  }

  /**
   * Parses `yyyy-mm-dd` as feel-scala does: the pattern `-?([1-9]\d{0,4})?\d{4}-[01]\d-[0-3]\d`,
   * then a strict calendar check (`2026-02-30` is no date). Null when it is not a date.
   */
  static parse(text: string): FeelDate | null {
    const match = /^(-?(?:[1-9]\d{0,4})?\d{4})-([01]\d)-([0-3]\d)$/.exec(text);
    if (!match) return null;
    return FeelDate.of(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  /** The date this many days from 1970-01-01 (LocalDate.ofEpochDay). */
  static ofEpochDay(days: number): FeelDate {
    // Howard Hinnant's civil_from_days.
    const z = days + 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor(
      (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
    );
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const month = mp < 10 ? mp + 3 : mp - 9;
    return new FeelDate(yoe + era * 400 + (month <= 2 ? 1 : 0), month, day);
  }

  /** Days from 1970-01-01. */
  get epochDay(): number {
    return epochDay(this.year, this.month, this.day);
  }

  /** ISO weekday: Monday 1 to Sunday 7. */
  get weekday(): number {
    // 1970-01-01 was a Thursday (4).
    return ((((this.epochDay + 3) % 7) + 7) % 7) + 1;
  }

  /** Day of the year, from 1. */
  get dayOfYear(): number {
    return this.epochDay - epochDay(this.year, 1, 1) + 1;
  }

  /** The week of the week-based year, as ISO 8601 numbers it (WeekFields.ISO). */
  get weekOfYear(): number {
    const thursday = FeelDate.ofEpochDay(this.epochDay - this.weekday + 4);
    return Math.floor((thursday.dayOfYear - 1) / 7) + 1;
  }

  get lengthOfMonth(): number {
    return daysInMonth(this.year, this.month);
  }

  /** LocalDate.plusMonths: a day the month does not have becomes its last day. */
  plusMonths(months: number): FeelDate {
    if (months === 0) return this;
    const total = this.year * 12 + (this.month - 1) + months;
    const year = Math.floor(total / 12);
    const month = total - year * 12 + 1;
    return new FeelDate(year, month, Math.min(this.day, daysInMonth(year, month)));
  }

  plusDays(days: number): FeelDate {
    return days === 0 ? this : FeelDate.ofEpochDay(this.epochDay + days);
  }

  withLastDayOfMonth(): FeelDate {
    return new FeelDate(this.year, this.month, this.lengthOfMonth);
  }

  /** The whole months of Period.between(this, end), its days dropped. */
  monthsUntil(end: FeelDate): number {
    let months = end.year * 12 + end.month - (this.year * 12 + this.month);
    const days = end.day - this.day;
    if (months > 0 && days < 0) months--;
    else if (months < 0 && days > 0) months++;
    return months;
  }

  equals(other: FeelDate): boolean {
    return compareDates(this, other) === 0;
  }

  /** As Java prints a `LocalDate`: `2026-01-01`, `+10000-01-01`, `-0001-01-01`. */
  toString(): string {
    const { year } = this;
    const absolute = Math.abs(year);
    const digits = absolute < 1000 ? String(absolute).padStart(4, '0') : String(absolute);
    const sign = year < 0 ? '-' : year > 9999 ? '+' : '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${sign}${digits}-${pad(this.month)}-${pad(this.day)}`;
  }
}

export function compareDates(a: FeelDate, b: FeelDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Days from 1970-01-01, by Howard Hinnant's days_from_civil; exact for every year. */
function epochDay(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
