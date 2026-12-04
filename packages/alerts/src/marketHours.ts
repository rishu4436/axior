/**
 * US equity regular session (NYSE/Nasdaq): Mon–Fri 09:30–16:00 America/New_York.
 * Exchange holidays and early closes are NOT modeled; the alert says so.
 */
export function usEquitySessionOpen(nowMs: number): boolean {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs)).map((p) => [p.type, p.value]));
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const m = Number(parts.hour) * 60 + Number(parts.minute);
  return m >= 9 * 60 + 30 && m < 16 * 60;
}
