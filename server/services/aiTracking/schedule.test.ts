import { describe, expect, it } from 'vitest';
import {
  addDays,
  billingMonthStart,
  isScheduledDay,
  minuteOfDayUtc,
  nextScheduledDay,
  schedulePatternFor,
  todayUtc,
} from './schedule';

describe('schedulePatternFor', () => {
  it('is stable for a domain and the minute is in range', () => {
    const id = '6f1c2b1e-0000-4000-8000-000000000001';
    expect(schedulePatternFor(id)).toEqual(schedulePatternFor(id));
    expect(schedulePatternFor(id).slotMinute).toBeGreaterThanOrEqual(0);
    expect(schedulePatternFor(id).slotMinute).toBeLessThan(1440);
  });

  it('spreads domains over both schedules and every minute stays in range', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = schedulePatternFor(`6f1c2b1e-0000-4000-8000-${String(i).padStart(12, '0')}`);
      seen.add(p.schedule);
      expect(Number.isInteger(p.slotMinute)).toBe(true);
      expect(p.slotMinute).toBeGreaterThanOrEqual(0);
      expect(p.slotMinute).toBeLessThan(1440);
    }
    expect([...seen].sort()).toEqual(['mwf', 'tts']);
  });

  it('derives schedule and minute from the sha256 bytes', () => {
    // sha256('a') starts ca 97 81: 0xca is even -> mwf; 0x9781 = 38785; 38785 % 1440 = 1345
    expect(schedulePatternFor('a')).toEqual({ schedule: 'mwf', slotMinute: 1345 });
    // sha256('c') starts 2e 7d 2c: even -> mwf; 0x7d2c = 32044; 32044 % 1440 = 364
    expect(schedulePatternFor('c')).toEqual({ schedule: 'mwf', slotMinute: 364 });
    // sha256('e') starts 3f 79 bb: 0x3f is odd -> tts; 0x79bb = 31163; 31163 % 1440 = 923
    expect(schedulePatternFor('e')).toEqual({ schedule: 'tts', slotMinute: 923 });
  });
});

describe('isScheduledDay', () => {
  it('mwf is Monday, Wednesday, Friday and tts is Tuesday, Thursday, Saturday', () => {
    // 2026-12-14 is a Monday.
    const days = Array.from({ length: 7 }, (_, i) => addDays('2026-12-14', i));
    expect(days.map((d) => isScheduledDay('mwf', d))).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      false,
    ]);
    expect(days.map((d) => isScheduledDay('tts', d))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });
});

describe('nextScheduledDay', () => {
  it('follows the pattern, inclusive', () => {
    expect(nextScheduledDay('mwf', '2026-12-15')).toBe('2026-12-16'); // Tue -> Wed
    expect(nextScheduledDay('tts', '2026-12-19')).toBe('2026-12-19'); // Sat is a tts day
    expect(nextScheduledDay('mwf', '2026-12-19')).toBe('2026-12-21'); // Sat -> Mon
  });

  it('crosses a year border', () => {
    expect(nextScheduledDay('tts', '2026-12-31')).toBe('2026-12-31'); // Thu is a tts day
    expect(nextScheduledDay('mwf', '2026-12-31')).toBe('2027-01-01'); // Thu -> Fri
    expect(nextScheduledDay('mwf', '2027-01-02')).toBe('2027-01-04');
  });
});

describe('addDays', () => {
  it('adds and subtracts days in UTC across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-14', 0)).toBe('2026-12-14');
    expect(addDays('2026-12-14', 30)).toBe('2027-01-13');
  });

  it('throws on a day that is not YYYY-MM-DD', () => {
    expect(() => addDays('nonsense', 1)).toThrow();
    expect(() => addDays('2026-13-40', 1)).toThrow();
  });
});

describe('todayUtc and minuteOfDayUtc', () => {
  it('use UTC, not the local zone', () => {
    const now = new Date('2026-12-14T23:59:30Z');
    expect(todayUtc(now)).toBe('2026-12-14');
    expect(minuteOfDayUtc(now)).toBe(1439);
    expect(minuteOfDayUtc(new Date('2026-12-15T00:00:00Z'))).toBe(0);
    expect(todayUtc(new Date('2026-12-14T23:30:00-05:00'))).toBe('2026-12-15');
    expect(minuteOfDayUtc(new Date('2026-12-14T10:07:59Z'))).toBe(607);
  });
});

describe('billingMonthStart', () => {
  it('starts on the billing day', () => {
    expect(billingMonthStart(new Date('2026-12-14T10:00:00Z'), 1).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(billingMonthStart(new Date('2026-12-03T10:00:00Z'), 5).toISOString()).toBe(
      '2026-11-05T00:00:00.000Z',
    );
  });

  it('counts the billing day itself and crosses the year border', () => {
    expect(billingMonthStart(new Date('2026-12-05T00:00:00Z'), 5).toISOString()).toBe(
      '2026-12-05T00:00:00.000Z',
    );
    expect(billingMonthStart(new Date('2026-12-04T23:59:59Z'), 5).toISOString()).toBe(
      '2026-11-05T00:00:00.000Z',
    );
    expect(billingMonthStart(new Date('2027-01-02T10:00:00Z'), 15).toISOString()).toBe(
      '2026-12-15T00:00:00.000Z',
    );
  });
});
