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

  /** ISO weekday: Monday 1 to Sunday 7. */
  get weekday(): number {
    // Days since 1970-01-01, which was a Thursday (4).
    const days = epochDay(this.year, this.month, this.day);
    return ((((days + 3) % 7) + 7) % 7) + 1;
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
