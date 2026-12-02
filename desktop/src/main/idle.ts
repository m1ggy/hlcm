// Welcome-back prompt: while the person is on a break, notices them
// stepping away (no input for `awaySec`) and then coming back (input
// again), and returns the moment input started again, so the break can end
// then. Once per away period: after "Still on break" (reset) they have to
// step away again before it asks again. Reads only how long
// since the last input, never the input itself. Unit-tested in idle.test.ts.

export class BreakReturnWatch {
  private away = false;

  constructor(private awaySec = 60) {}

  /** Returns when input started again, the first tick after an away period; null otherwise. */
  update(now: number, systemIdleSec: number): number | null {
    if (systemIdleSec >= this.awaySec) {
      this.away = true;
      return null;
    }
    if (!this.away) return null;
    this.away = false;
    return now - systemIdleSec * 1000;
  }

  reset() {
    this.away = false;
  }
}

/**
 * "Still on break?": the break has run past `longMs`, the person is at the
 * computer (input within `awaySec`), and they haven't just said they're
 * still on break (`snoozedUntil`). Someone away from the computer is asked
 * by the welcome-back prompt when they return instead.
 */
export function longBreakDue(now: number, breakStart: number, systemIdleSec: number, snoozedUntil: number, longMs = 60 * 60_000, awaySec = 60): boolean {
  return now - breakStart >= longMs && systemIdleSec < awaySec && now >= snoozedUntil;
}
