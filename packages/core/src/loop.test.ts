import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "./loop.ts";
import { loadSession, newSession } from "./session.ts";
import type { Provider } from "./types.ts";

const hooks = {
  onText() {},
  onThinking() {},
  onCommand() {},
  onOutput() {},
};

test("compaction continues from a summary and keeps the full history", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bashmati-loop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.property(process, "env", {
    ...process.env,
    BASHMATI_HOME: dir,
    BASHMATI_COMPACT_AT: "10",
  });

  const sent: string[][] = [];
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    userMessage: (text) => text,
    toolResults: () => "results",
    history: (messages) => messages.map((text) => ({ kind: "text", text })),
    async turn(history) {
      sent.push(history);
      const summarizing = history.at(-1)?.startsWith("Summarize");
      return {
        message: summarizing ? "the summary" : "reply",
        calls: [],
        stop: "done",
        usage: {
          inputTokens: 20,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0,
        },
      };
    },
  };
  const session = newSession<string>(dir, "offline");
  const summary = "Summary of the conversation so far:\nthe summary";

  await run(provider, session, "first", hooks);
  await run(provider, session, "second", hooks);
  assert.deepEqual(sent[2], [summary, "second"]);

  await run(provider, session, "/compact", hooks);
  assert.equal(sent.length, 4);

  const saved = loadSession<string>(dir, session.id);
  assert.deepEqual(saved.messages, session.messages);
  assert.deepEqual(saved.messages.slice(saved.start), [summary]);
  assert.equal(saved.messages[0], "first");
});
