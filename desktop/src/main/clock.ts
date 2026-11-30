// The server's time, as seen from this computer. Everything the app sends
// (activity, screenshots, clock times) is stamped with it, so a computer
// whose clock is wrong still records the right times: the person shouldn't
// have to fix a setting they never see. Learned from the Date header of
// every reply. Pure parts unit-tested in clock.test.ts.

let offsetMs = 0;

/** Now, by the server's clock. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** How far the server's clock is ahead of this computer's (negative: behind). */
export function serverOffset(): number {
  return offsetMs;
}

export function noteServerDate(header: string | null, sentAt: number, receivedAt: number) {
  offsetMs = nextOffset(offsetMs, header, sentAt, receivedAt);
}

/**
 * The offset after a reply that carried `header` (whole seconds, so the
 * server's time was somewhere in that second: take its middle) and took
 * sentAt..receivedAt by this computer's clock (the server answered about
 * halfway). Slow replies say little and are skipped; small changes are
 * ignored so times don't wobble by a second from reply to reply.
 */
export function nextOffset(current: number, header: string | null, sentAt: number, receivedAt: number): number {
  if (!header) return current;
  const server = Date.parse(header);
  if (Number.isNaN(server) || receivedAt < sentAt || receivedAt - sentAt > 5_000) return current;
  const estimate = Math.round(server + 500 - (sentAt + receivedAt) / 2);
  return Math.abs(estimate - current) > 2_000 ? estimate : current;
}
