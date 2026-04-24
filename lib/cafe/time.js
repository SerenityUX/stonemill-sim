/**
 * Cafe clock: each tick advances simulated time by a fixed number of minutes.
 * Provides day-of-week / hour lookups for busy-ness curves and TUI display.
 */

export const MINUTES_PER_TICK = 3;

/** Minute 0 = Monday 07:00. Day index 0=Mon, 6=Sun. */
const START_DAY = 0; // Monday
const START_HOUR = 7;

/** Cafe operating hours (inclusive start, exclusive end). */
export const OPEN_HOUR = 7;
export const CLOSE_HOUR = 20;

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * @param {number} tick
 */
export function cafeClock(tick) {
  const totalMinutes = tick * MINUTES_PER_TICK + (START_DAY * 24 * 60 + START_HOUR * 60);
  const mins = totalMinutes % 60;
  const totalHours = Math.floor(totalMinutes / 60);
  const hour24 = totalHours % 24;
  const totalDays = Math.floor(totalHours / 24);
  const dayIndex = totalDays % 7;
  const weekIndex = Math.floor(totalDays / 7);
  return {
    dayIndex,
    dayName: DAYS[dayIndex],
    hour24,
    minute: mins,
    weekIndex,
    isOpen: hour24 >= OPEN_HOUR && hour24 < CLOSE_HOUR,
  };
}

/**
 * Pretty string for TUI header: "Mon 07:42"
 * @param {number} tick
 */
export function clockString(tick) {
  const c = cafeClock(tick);
  const h = String(c.hour24).padStart(2, "0");
  const m = String(c.minute).padStart(2, "0");
  const week = c.weekIndex > 0 ? ` wk${c.weekIndex + 1}` : "";
  return `${c.dayName} ${h}:${m}${week}${c.isOpen ? "" : " CLOSED"}`;
}

/**
 * Busy-ness multiplier for spawn probability.
 * Based on typical Google "popular times" for a Japanese-style matcha cafe:
 *   weekdays peak around 8-9am (commute), dip 11am, lunch rush 12-1pm,
 *   afternoon lull, small pick-me-up around 3-4pm.
 *   weekends: later start, long brunch 10am-2pm, quieter later.
 * Multiplier of 0 disables spawning; 1.0 is baseline; >1 means busy.
 * @param {number} tick
 */
export function busynessMultiplier(tick) {
  const { dayIndex, hour24, isOpen } = cafeClock(tick);
  if (!isOpen) return 0;

  const weekdayCurve = {
     7: 0.5,
     8: 1.4,
     9: 1.6,
    10: 0.9,
    11: 0.5,
    12: 1.5,
    13: 1.3,
    14: 0.6,
    15: 1.0,
    16: 0.8,
    17: 0.6,
    18: 0.4,
    19: 0.2,
  };
  const weekendCurve = {
     7: 0.2,
     8: 0.6,
     9: 1.0,
    10: 1.6,
    11: 1.8,
    12: 1.7,
    13: 1.3,
    14: 0.9,
    15: 0.7,
    16: 0.6,
    17: 0.5,
    18: 0.3,
    19: 0.2,
  };
  const isWeekend = dayIndex >= 5;
  return (isWeekend ? weekendCurve[hour24] : weekdayCurve[hour24]) ?? 0;
}
