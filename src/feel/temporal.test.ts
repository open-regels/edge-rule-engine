import { describe, expect, it } from 'vitest';

import { FeelDate } from './date.ts';
import {
  DaysTimeDuration,
  FeelDateTime,
  FeelLocalTime,
  parseDateTime,
  parseDuration,
  parseFeelDuration,
  parseLocalDateTime,
  parseTime,
} from './temporal.ts';
import { offsetAt, parseZone, resolveLocal, zoneId } from './zones.ts';

describe('parseZone', () => {
  it.each([
    ['Europe/Paris', 'Europe/Paris'],
    ['Z', 'Z'],
    ['+01:00', '+01:00'],
    ['-00:00', 'Z'],
    ['+5', '+05:00'],
    ['+0530', '+05:30'],
    ['UTC', 'UTC'],
    ['UTC+01:00', 'UTC+01:00'],
    ['GMT+1', 'GMT+01:00'],
  ])('reads %s as Java does: %s', (text, id) => {
    const zone = parseZone(text);
    expect(zone && zoneId(zone)).toBe(id);
  });

  it.each(['europe/paris', 'Mars/Base', '+19:00', '+01:60', '', 'Europe/Paris '])(
    'refuses %j, as ZoneId.of does',
    (text) => {
      expect(parseZone(text)).toBeUndefined();
    }
  );
});

describe('zone rules', () => {
  const paris = parseZone('Europe/Paris') as NonNullable<ReturnType<typeof parseZone>>;
  const local = (text: string) =>
    (parseLocalDateTime(text) as NonNullable<ReturnType<typeof parseLocalDateTime>>).epochSecond;

  it('gives the offset at an instant', () => {
    expect(offsetAt(paris, Date.UTC(2020, 0, 1) / 1000)).toBe(3600);
    expect(offsetAt(paris, Date.UTC(2020, 6, 1) / 1000)).toBe(7200);
  });

  it('moves a local time in a gap forward by the gap', () => {
    expect(resolveLocal(paris, local('2020-03-29T02:30:00'))).toEqual({
      offset: 7200,
      shift: 3600,
    });
  });

  it('takes the earlier offset in an overlap, unless another is preferred', () => {
    const overlap = local('2020-10-25T02:30:00');
    expect(resolveLocal(paris, overlap)).toEqual({ offset: 7200, shift: 0 });
    expect(resolveLocal(paris, overlap, 3600)).toEqual({ offset: 3600, shift: 0 });
  });

  it('keeps the offset of a date-time when months are added, if it is still valid', () => {
    const before = parseDateTime('2020-09-25T02:30:00+01:00[Europe/Paris]') as FeelDateTime;
    expect(before.offset).toBe(7200);
    const later = FeelDateTime.ofLocal(before.local.plusMonths(1), paris, 3600);
    expect(later.offset).toBe(3600);
  });
});

describe('durations', () => {
  it.each([
    ['PT0S', 'PT0S', 'P0D', 0],
    ['PT1.5S', 'PT1.5S', 'PT1S', 1.5],
    ['-PT1.5S', 'PT-1.5S', '-PT2S', -1.5],
    ['-PT0.5S', 'PT-0.5S', '-PT1S', -0.5],
    ['P1DT1H', 'PT25H', 'P1DT1H', 90000],
    ['PT-1H30M', 'PT-30M', '-PT30M', -1800],
  ])('%s: Java writes %s, FEEL %s, Jackson %d', (text, java, feel, seconds) => {
    const duration = parseDuration(text) as DaysTimeDuration;
    expect(duration.toJavaString()).toBe(java);
    expect(duration.toString()).toBe(feel);
    expect(duration.toSecondsNumber()).toBe(seconds);
  });

  it('reads FEEL durations only by FEEL patterns', () => {
    expect(parseFeelDuration('P1Y2M')?.toString()).toBe('P1Y2M');
    expect(parseFeelDuration('pt1h')).toBeUndefined();
    expect(parseDuration('pt1h')?.toString()).toBe('PT1H');
  });
});

describe('times and dates', () => {
  it('reads 24:00:00 as midnight in a time, not in a date-time', () => {
    expect(parseTime('24:00:00')?.toString()).toBe('00:00:00');
    expect(parseDateTime('2020-01-01T24:00:00')).toBeUndefined();
  });

  it('counts ISO weeks and the months between dates as java.time does', () => {
    const date = (text: string) => FeelDate.parse(text) as FeelDate;
    expect(date('2021-01-03').weekOfYear).toBe(53);
    expect(date('2021-01-04').weekOfYear).toBe(1);
    expect(date('2020-01-31').monthsUntil(date('2020-02-29'))).toBe(0);
    expect(date('2020-01-31').plusMonths(1).toString()).toBe('2020-02-29');
    expect(FeelDate.ofEpochDay(-1).toString()).toBe('1969-12-31');
  });
});

describe('FeelLocalTime', () => {
  it('names no time outside the fields’ ranges, as LocalTime.of', () => {
    expect(FeelLocalTime.of(1.5, 0)).toBeUndefined();
    expect(FeelLocalTime.of(24, 0)).toBeUndefined();
    expect(FeelLocalTime.of(1, 0, 0, 1_000_000_000)).toBeUndefined();
  });

  it.each([
    [250_000_000, '10:00:00.25'],
    [250_000, '10:00:00.00025'],
    [1, '10:00:00.000000001'],
  ])('keeps %d nanoseconds', (nano, text) => {
    const time = FeelLocalTime.of(10, 0, 0, nano);
    expect(time?.nano).toBe(nano);
    expect(String(time)).toBe(text);
  });
});
