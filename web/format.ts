const DAY_MS = 86_400_000;
const MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

/** The longest age, in days, still shown as "N days ago". */
const MAX_RELATIVE_DAYS = 6;

/**
 * Midnight of the day a timestamp falls on, in the browser's time zone.
 * @param ts - Any moment of that day, in epoch milliseconds.
 * @returns That midnight, in epoch milliseconds.
 */
function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * "Last received" (§3.3): relative within a week, otherwise `MMM d`. Counts local calendar days, so a
 * message from 23:59 yesterday is "Yesterday". Rounding absorbs the 23- or 25-hour days around DST
 * changes. A timestamp in the future (clock skew) reads "Today".
 * @param ts - When the email arrived, in epoch milliseconds.
 * @param now - The current time, in epoch milliseconds.
 * @returns The text for the table cell.
 */
export function formatReceived(ts: number, now: number): string {
  const days = Math.round(
    (startOfLocalDay(now) - startOfLocalDay(ts)) / DAY_MS,
  );
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= MAX_RELATIVE_DAYS) return `${String(days)} days ago`;
  return MONTH_DAY.format(ts);
}
