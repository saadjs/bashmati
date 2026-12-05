import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createTestApp } from "tui";
import {
  loadSession,
  newSession,
  type HistoryItem,
  type Provider,
} from "@bashmati/core";
import { chatScreen } from "./terminal-chat.ts";

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "timed out waiting for the turn");
    await delay(10);
  }
}

function fixture(turns: number, columns = 112) {
  const session = newSession<HistoryItem>(process.cwd(), "offline");
  for (let i = 0; i < turns; i++) {
    session.messages.push(
      { kind: "prompt", text: `Investigate module ${i}` },
      { kind: "thinking", text: `Trace path ${i}` },
      {
        kind: "call",
        call: {
          id: String(i),
          input: { command: `cat module-${i}`, timeout_s: 2 },
        },
      },
      {
        kind: "result",
        result: {
          id: String(i),
          isError: false,
          output: Array.from(
            { length: 10 },
            (_, n) => `module-${i} row ${n}`,
          ).join("\n"),
        },
      },
      { kind: "text", text: `## Findings\n\nThe **module ${i}** is ready.` },
    );
  }
  const provider: Provider<HistoryItem> = {
    model: "test",
    effort: "low",
    contextWindow: 1000,
    history: (messages) => messages,
    userMessage: (text) => ({ kind: "prompt", text }),
    toolResults: () => {
      throw Error("unexpected tool call");
    },
    turn: () => {
      throw Error("unexpected turn");
    },
  };
  const screen = chatScreen(
    provider,
    session,
    () => app.frame.redraw(),
    () => {},
  );
  const app = createTestApp({ ...screen.options, columns, rows: 18 });
  return app;
}

test("transcript jumps land on prompt and tool output headings, even at the ends", () => {
  const app = fixture(8);
  app.type("const x = {}");
  app.press("ctrl+o");
  app.press("home");
  assert.match(app.screen()[1], /You/);
  app.press("}");
  assert.match(app.screen()[2], /Investigate module 1/);
  app.press("]");
  assert.match(app.screen()[1], /Output.*cat module-1/);
  assert.match(app.screen()[11], /module-1 row 9/);
  app.press("[");
  assert.match(app.screen()[1], /Output.*cat module-0/);
  app.press("{");
  assert.match(app.screen()[2], /Investigate module 0/);
  app.press("end");
  app.press("{");
  assert.match(app.screen()[2], /Investigate module 7/);
  app.press("escape");
  assert.ok(app.find("const x = {}"));
  app.press("ctrl+o");
  assert.match(app.screen()[2], /Investigate module 7/);
});

test("find jumps to folded output and works in a narrow terminal", () => {
  const app = fixture(8, 52);
  app.press("ctrl+f");
  app.type("module-3 row 8");
  assert.ok(app.find("1 match"));
  app.press("enter");
  assert.match(app.screen()[1], /module-3 row 8/);
  app.press("{");
  assert.match(app.screen()[2], /Investigate module 3/);
  app.press("escape");
  app.press("up");
  assert.ok(app.find("Investigate module 7"));
  app.press("f1");
  assert.ok(app.find("Actions"));
  app.press("escape");
  assert.ok(app.find("Investigate module 7"));
});

test("reader preserves location through resize, copies raw entries, and shows Markdown source", () => {
  const app = fixture(5);
  app.press("ctrl+o");
  app.press("home");
  app.press("}");
  app.press("}");
  app.resize(48, 15);
  assert.match(app.screen()[2], /Investigate module 2/);
  app.press("y");
  assert.deepEqual(app.copied(), ["Investigate module 2"]);
  app.press("v");
  app.press("end");
  app.press("pageup");
  assert.ok(app.find("## Findings"));
  app.press("v");
  assert.equal(app.find("## Findings"), null);
});

test("chat keeps its newest text just above the composer as the terminal grows", () => {
  const empty = fixture(0, 160);
  const status = empty.find("test low");
  assert.ok(status && status.x >= 30);
  assert.ok(
    empty
      .screen()
      .slice(0, status.y)
      .every((line) => !line.trim()),
  );
  assert.ok(empty.find("Ask about this workspace"));
  assert.equal(empty.find("↑0"), null);

  const app = fixture(1, 160);
  app.resize(160, 32);
  const reply = app.find("The module 0 is ready.");
  const composer = app.find("Message");
  assert.ok(reply && composer);
  assert.equal(reply.y, composer.y - 3);
  assert.equal(app.screen()[0].trim(), "");
  assert.equal(app.find("Thinking"), null);
  assert.ok(app.find("Investigate module 0"));

  app.resize(70, 9);
  assert.ok(app.find("The module 0 is ready."));
  const scrollback = fixture(8, 100);
  scrollback.press("pageup");
  assert.equal(scrollback.find("The module 7 is ready."), null);
  scrollback.press("pagedown");
  assert.ok(scrollback.find("The module 7 is ready."));
});

test(
  "cancelling bash stops its process and leaves the next draft editable",
  { timeout: 5000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "bashmati-chat-"));
    const previous = process.env.BASHMATI_HOME;
    process.env.BASHMATI_HOME = dir;
    try {
      const session = newSession<string>(dir, "offline");
      const provider: Provider<string> = {
        model: "test",
        effort: "low",
        history: () => [],
        userMessage: (text) => text,
        toolResults: () => "result",
        turn: async () => ({
          message: "running tool",
          stop: "tools",
          calls: [
            {
              id: "one",
              input: {
                command: "echo $$ > child.pid; exec sleep 30",
                timeout_s: 45,
              },
            },
          ],
          usage: {
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: 0,
          },
        }),
      };
      const screen = chatScreen(
        provider,
        session,
        () => app.frame.redraw(),
        () => {},
      );
      const app = createTestApp({ ...screen.options, columns: 90, rows: 25 });
      app.type("Run the tool");
      app.press("enter");
      const prompt = app.find("Run the tool");
      const composer = app.find("Waiting");
      assert.ok(prompt && composer);
      assert.equal(prompt.y, composer.y - 3);
      const pidFile = join(dir, "child.pid");
      try {
        await waitFor(() => existsSync(pidFile));
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        app.type("Next draft");
        app.press("escape");
        await waitFor(() => Boolean(app.find("Turn cancelled.")));
        assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
        assert.ok(app.find("Next draft"));
        assert.deepEqual(loadSession(dir, session.id).messages, [
          "Run the tool",
        ]);
      } finally {
        screen.cancel();
      }
    } finally {
      if (previous === undefined) delete process.env.BASHMATI_HOME;
      else process.env.BASHMATI_HOME = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
