const ny = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// Gregorian Easter (Meeus/Jones/Butcher), less two days. UTC is used for
// calendar arithmetic only, after converting the instant to a New York date.
function goodFriday(year: number): number {
  const century = Math.floor(year / 100), y = year % 100, cycle = year % 19;
  const correction = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const h = (19 * cycle + century - Math.floor(century / 4) - correction + 15) % 30;
  const l = (32 + 2 * (century % 4) + 2 * Math.floor(y / 4) - h - y % 4) % 7;
  const m = Math.floor((cycle + 11 * h + 22 * l) / 451);
  const date = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1 - 2);
}

/** Modern NYSE calendar, including scheduled 13:00 closes.
 * https://www.nyse.com/markets/hours-calendars
 * A schedule cannot account for unexpected halts or emergency closures. */
export function usEquitySession(nowMs: number) {
  const parts = Object.fromEntries(ny.formatToParts(nowMs).map((p) => [p.type, Number(p.value)]));
  const year = parts.year!, month = parts.month!, day = parts.day!;
  const date = Date.UTC(year, month - 1, day);
  const weekday = new Date(date).getUTCDay();
  const closed = { open: false, label: "US market closed" };
  if (weekday === 0 || weekday === 6) return closed;
  const observed = (d: number) => day === d || (weekday === 5 && day === d - 1) || (weekday === 1 && day === d + 1);
  const thirdMonday = weekday === 1 && day >= 15 && day <= 21;
  const holiday =
    // A Saturday Jan 1 does not close the prior trading year on Dec 31.
    (month === 1 && (observed(1) || thirdMonday)) ||
    (month === 2 && thirdMonday) ||
    date === goodFriday(year) ||
    (month === 5 && weekday === 1 && day >= 25) ||
    (year >= 2022 && month === 6 && observed(19)) ||
    (month === 7 && observed(4)) ||
    (month === 9 && weekday === 1 && day <= 7) ||
    (month === 11 && weekday === 4 && day >= 22 && day <= 28) ||
    (month === 12 && observed(25)) ||
    date === Date.UTC(2025, 0, 9); // national day of mourning
  if (holiday) return { open: false, label: "US market holiday" };
  const shortDay = (month === 7 && day === 3) || (month === 11 && weekday === 5 && day >= 23 && day <= 29) || (month === 12 && day === 24);
  const minute = parts.hour! * 60 + parts.minute!;
  if (minute < 4 * 60) return closed;
  if (minute < 9 * 60 + 30) return { open: false, label: "US pre-market" };
  if (minute < (shortDay ? 13 : 16) * 60) return { open: true, label: shortDay ? "US session open · 1 pm ET close" : "US regular session open" };
  return !shortDay && minute < 20 * 60 ? { open: false, label: "US after-hours" } : closed;
}

export function usEquitySessionOpen(nowMs: number): boolean {
  return usEquitySession(nowMs).open;
}
