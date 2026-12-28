import type { WorldClock } from '@coc-kp/shared';

// ============================================================================
// World Clock & Time Slot Utilities
// ============================================================================

export type TimeSlot = WorldClock['timeSlot'];

export const MINUTES_PER_DAY = 1440;

/**
 * Derives a CoC timeSlot bucket from minuteOfDay (0..1439).
 */
export function deriveTimeSlot(minuteOfDay: number): TimeSlot {
  const m = ((Math.trunc(minuteOfDay) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (m < 300) return 'late_night'; // 00:00 - 04:59
  if (m < 420) return 'dawn'; // 05:00 - 06:59
  if (m < 660) return 'morning'; // 07:00 - 10:59
  if (m < 780) return 'noon'; // 11:00 - 12:59
  if (m < 1050) return 'afternoon'; // 13:00 - 17:29
  if (m < 1260) return 'evening'; // 17:30 - 20:59
  return 'night'; // 21:00 - 23:59
}

/**
 * Formats minuteOfDay (0..1439) as 'HH:MM'.
 */
export function formatClockTime(minuteOfDay: number): string {
  const m = ((Math.trunc(minuteOfDay) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Formats a concise human-readable clock label, e.g. '1994年4月1日 07:30'.
 */
export function formatClockLabel(clock: Pick<WorldClock, 'dateLabel' | 'minuteOfDay'>): string {
  return `${clock.dateLabel} ${formatClockTime(clock.minuteOfDay)}`;
}

/**
 * Best-effort date label shift when advancing by whole days.
 * Supports Chinese 'YYYY年M月D日', ISO 'YYYY-MM-DD', '第N天', and 'Day N'.
 */
function shiftDateLabel(dateLabel: string, daysDelta: number): string {
  if (daysDelta === 0) return dateLabel;

  const zhMatch = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(dateLabel);
  if (zhMatch) {
    const year = Number.parseInt(zhMatch[1]!, 10);
    const month = Number.parseInt(zhMatch[2]!, 10);
    const day = Number.parseInt(zhMatch[3]!, 10);
    const d = new Date(Date.UTC(year, month - 1, day + daysDelta));
    const replacement = `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
    return dateLabel.replace(zhMatch[0], replacement);
  }

  const isoMatch = /(\d{4})-(\d{2})-(\d{2})/.exec(dateLabel);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1]!, 10);
    const month = Number.parseInt(isoMatch[2]!, 10);
    const day = Number.parseInt(isoMatch[3]!, 10);
    const d = new Date(Date.UTC(year, month - 1, day + daysDelta));
    const replacement = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
    return dateLabel.replace(isoMatch[0], replacement);
  }

  const zhDayMatch = /第(\d+)天/.exec(dateLabel);
  if (zhDayMatch) {
    const next = Math.max(0, Number.parseInt(zhDayMatch[1]!, 10) + daysDelta);
    return dateLabel.replace(zhDayMatch[0], `第${next}天`);
  }

  const enDayMatch = /\bDay\s+(\d+)\b/i.exec(dateLabel);
  if (enDayMatch) {
    const next = Math.max(0, Number.parseInt(enDayMatch[1]!, 10) + daysDelta);
    return dateLabel.replace(enDayMatch[0], `Day ${next}`);
  }

  return dateLabel;
}

export interface ClockAdvanceResult {
  clock: WorldClock;
  minutesAdvanced: number;
  daysAdvanced: number;
  hoursCrossed: number;
}

/**
 * Purely advances the world clock by `deltaMinutes` (>= 0).
 */
export function advanceWorldClock(clock: WorldClock, deltaMinutes: number): ClockAdvanceResult {
  const safeDelta = Math.max(0, Math.trunc(deltaMinutes));
  if (safeDelta === 0) {
    return {
      clock: { ...clock },
      minutesAdvanced: 0,
      daysAdvanced: 0,
      hoursCrossed: 0,
    };
  }

  const totalMinutes = clock.minuteOfDay + safeDelta;
  const daysAdvanced = Math.floor(totalMinutes / MINUTES_PER_DAY);
  const nextMinuteOfDay = totalMinutes % MINUTES_PER_DAY;
  const hoursCrossed = Math.floor(totalMinutes / 60) - Math.floor(clock.minuteOfDay / 60);

  return {
    clock: {
      ...clock,
      day: clock.day + daysAdvanced,
      dateLabel: shiftDateLabel(clock.dateLabel, daysAdvanced),
      minuteOfDay: nextMinuteOfDay,
      timeSlot: deriveTimeSlot(nextMinuteOfDay),
    },
    minutesAdvanced: safeDelta,
    daysAdvanced,
    hoursCrossed,
  };
}
