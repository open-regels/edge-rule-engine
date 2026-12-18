import { describe, expect, it } from 'vitest';

import { offsetAt, offsetId, parseOffset, parseZone, standardOffsetNow } from './zones.ts';

describe('parseOffset', () => {
  it.each([
    ['+01:02:03', 3723],
    ['-010203', -3723],
    ['+18:00', 64800],
    ['+18:01', undefined],
    ['+19', undefined],
    ['+01:60', undefined],
    ['+1:00', undefined],
    ['+01:0203', undefined],
  ])('reads %s as ZoneOffset.of does: %s', (text, seconds) => {
    expect(parseOffset(text)).toBe(seconds);
  });

  it('gives an id with seconds back', () => {
    expect(offsetId(3723)).toBe('+01:02:03');
    expect(offsetId(-3723)).toBe('-01:02:03');
  });
});

describe('zones', () => {
  it('reads a prefixed offset as ZoneId.of does', () => {
    expect(parseZone('UTC+19')).toBeUndefined();
    expect(parseZone('GMT+0')).toEqual({ region: 'GMT' });
    expect(offsetAt({ region: 'UTC+01:00' }, 0)).toBe(3600);
  });

  it('knows the offset of an instant before our era', () => {
    // Local mean time in Amsterdam, then at +00:18 or +00:19:32 by the version of the database.
    const offset = offsetAt({ region: 'Europe/Amsterdam' }, -70_000_000_000);
    expect(offset).toBeGreaterThan(1000);
    expect(offset).toBeLessThan(1200);
  });

  it('knows the standard offset of a zone', () => {
    expect(standardOffsetNow({ offset: 60 })).toBe(60);
    expect(standardOffsetNow({ region: 'Europe/Paris' })).toBe(3600);
    expect(standardOffsetNow({ region: 'Australia/Sydney' })).toBe(36000);
  });
});
