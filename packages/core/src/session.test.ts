import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  listSessions,
  newSession,
  saveSession,
  sessionTitle,
} from "./session.ts";

test("sessions list by last use and give their title", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bashmati-loop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.property(process, "env", { ...process.env, BASHMATI_HOME: dir });

  const older = { ...newSession<string>(dir, "offline"), id: "1", title: "a" };
  const newer = { ...newSession<string>(dir, "offline"), id: "2", title: "b" };
  saveSession(older);
  saveSession(newer);

  const [name] = readdirSync(join(dir, "sessions"));
  utimesSync(join(dir, "sessions", name, "1.jsonl"), 3, 3);
  utimesSync(join(dir, "sessions", name, "2.jsonl"), 2, 2);
  assert.deepEqual(listSessions(dir), ["2", "1"]);
  assert.equal(sessionTitle(dir, "1"), "a");
});
