/**
 * Time that only passes while something sleeps, so a test can cross long waits without waiting.
 *
 * @returns A clock to spread into RetryOptions.
 */
export function virtualClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms: number) => {
      const wakeAt = time + ms;
      await new Promise((r) => setTimeout(r, 1));
      time = Math.max(time, wakeAt);
    },
  };
}
