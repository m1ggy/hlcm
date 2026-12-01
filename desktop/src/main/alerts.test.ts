import { test } from "node:test";
import assert from "node:assert/strict";
import { AlertInbox, type Alert } from "./alerts";

const a = (id: string): Alert => ({ id, title: "Task assigned to you", message: `Task ${id}`, url: `https://x.test/n/${id}` });

test("shows each alert once", () => {
  const inbox = new AlertInbox();
  assert.deepEqual(inbox.take([a("1")]), { kind: "one", alert: a("1") });
  assert.equal(inbox.take([a("1")]), null);
  assert.deepEqual(inbox.take([a("2"), a("1")]), { kind: "one", alert: a("2") });
});

test("several new at once become one summary", () => {
  const inbox = new AlertInbox();
  assert.deepEqual(inbox.take([a("1"), a("2"), a("3")]), { kind: "many", count: 3 });
  assert.equal(inbox.take([a("1"), a("2"), a("3")]), null);
});

test("an older server without alerts shows nothing", () => {
  assert.equal(new AlertInbox().take(undefined), null);
});

test("read ones are forgotten; clear starts over", () => {
  const inbox = new AlertInbox();
  inbox.take([a("1")]);
  inbox.take([]);
  // Same id again only if the server sends it unread again, which it won't
  // for a read notification; what matters is the set was emptied.
  assert.deepEqual(inbox.take([a("1")]), { kind: "one", alert: a("1") });
  inbox.clear();
  assert.deepEqual(inbox.take([a("1")]), { kind: "one", alert: a("1") });
});
