import { test } from "node:test";
import assert from "node:assert/strict";
import { nextOffset } from "./clock";

const T = Date.parse("2026-11-30T11:00:00.000Z");
const header = (ms: number) => new Date(ms).toUTCString();

test("a computer 5 minutes fast learns the server is 5 minutes behind", () => {
  const fast = 5 * 60_000;
  // Sent and received by the computer's (fast) clock; the server stamped its own.
  const offset = nextOffset(0, header(T), T + fast - 100, T + fast + 100);
  assert.ok(Math.abs(offset + fast) <= 1_000, `offset ${offset}`);
});

test("a computer that's right stays at zero; second-sized wobble is ignored", () => {
  assert.equal(nextOffset(0, header(T), T + 200, T + 400), 0);
  assert.equal(nextOffset(-300_000, header(T), T + 300_000 + 900, T + 300_000 + 1_100), -300_000);
});

test("slow, missing or odd replies change nothing", () => {
  assert.equal(nextOffset(0, header(T), T + 600_000, T + 610_000), 0);
  assert.equal(nextOffset(0, null, T, T + 100), 0);
  assert.equal(nextOffset(0, "not a date", T, T + 100), 0);
});
