import { test } from "node:test";
import assert from "node:assert/strict";
import { BreakReturnWatch, longBreakDue, NoInputWatch } from "./idle";

const MIN = 60_000;
const T0 = Date.parse("2026-10-30T14:00:00Z");
const LIMIT = 120 * 60;

test("fires once, at the moment input stopped, when the limit is reached", () => {
  const w = new NoInputWatch();
  assert.equal(w.update(T0 + 119 * MIN, 119 * 60, LIMIT), null);
  assert.equal(w.update(T0 + 120 * MIN, 120 * 60, LIMIT), T0);
  // Still no input: doesn't fire again.
  assert.equal(w.update(T0 + 130 * MIN, 130 * 60, LIMIT), null);
});

test("input resets it", () => {
  const w = new NoInputWatch();
  w.update(T0 + 120 * MIN, 120 * 60, LIMIT);
  assert.equal(w.update(T0 + 121 * MIN, 0, LIMIT), null);
  assert.equal(w.update(T0 + 241 * MIN, 120 * 60, LIMIT), T0 + 121 * MIN);
});

test("welcome back: asks once the person steps away and comes back", () => {
  const w = new BreakReturnWatch(60);
  // Still at the computer after starting the break: no prompt.
  assert.equal(w.update(T0, 0), null);
  assert.equal(w.update(T0 + 30_000, 30), null);
  // Away for a minute or more...
  assert.equal(w.update(T0 + 5 * MIN, 5 * 60), null);
  // ...then input again, 3 s ago: that's when they came back.
  assert.equal(w.update(T0 + 20 * MIN, 3), T0 + 20 * MIN - 3_000);
  // Asked once; keeps working, no second prompt.
  assert.equal(w.update(T0 + 21 * MIN, 1), null);
});

test("welcome back: after 'Still on break' they must step away again", () => {
  const w = new BreakReturnWatch(60);
  w.update(T0 + 2 * MIN, 120);
  assert.equal(w.update(T0 + 3 * MIN, 0), T0 + 3 * MIN);
  w.reset();
  assert.equal(w.update(T0 + 4 * MIN, 10), null);
  w.update(T0 + 10 * MIN, 90);
  assert.equal(w.update(T0 + 11 * MIN, 2), T0 + 11 * MIN - 2_000);
});

test("still on break? only after an hour, at the computer, and not right after 'Still on break'", () => {
  const start = T0;
  assert.equal(longBreakDue(start + 59 * MIN, start, 0, 0), false);
  assert.equal(longBreakDue(start + 60 * MIN, start, 0, 0), true);
  // Away from the computer: the welcome-back prompt asks when they return.
  assert.equal(longBreakDue(start + 90 * MIN, start, 5 * 60, 0), false);
  // Answered "Still on break" at 60 min: quiet for 30 more.
  assert.equal(longBreakDue(start + 80 * MIN, start, 0, start + 90 * MIN), false);
  assert.equal(longBreakDue(start + 90 * MIN, start, 0, start + 90 * MIN), true);
});
