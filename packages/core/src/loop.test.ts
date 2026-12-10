import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "./loop.ts";
import { loadSession, newSession } from "./session.ts";
import type { Provider, ToolResult } from "./types.ts";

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

const usage = {
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};

test("calls in one turn run concurrently and report in call order, under the project instructions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bashmati-loop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  const repo = join(dir, "repo");
  const cwd = join(repo, "package");
  mkdirSync(home);
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(cwd);
  t.mock.property(process, "env", { ...process.env, BASHMATI_HOME: home });
  writeFileSync(join(home, "AGENTS.md"), "Global.");
  writeFileSync(join(dir, "AGENTS.md"), "Above.");
  writeFileSync(join(repo, "AGENTS.md"), "Use tabs.");
  writeFileSync(join(cwd, "AGENTS.md"), "Nearest.");

  const commands = [
    "until [ -e made ]; do sleep 0.01; done; echo waited",
    "touch made; echo touched",
  ];
  const systems: string[] = [];
  const reported: ToolResult[][] = [];
  const shown: string[] = [];
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    userMessage: (text) => text,
    toolResults(results) {
      reported.push(results);
      return "results";
    },
    history: () => [],
    async turn(history, request) {
      systems.push(request.system);
      const calls = commands.map((command, id) => ({
        id: String(id),
        input: { command, timeout_s: 5 },
      }));
      return history.length === 1
        ? { message: "calling", calls, stop: "tools", usage }
        : { message: "reply", calls: [], stop: "done", usage };
    },
  };

  await run(provider, newSession<string>(cwd, "offline"), "go", {
    ...hooks,
    onCommand: (command) => shown.push(command),
    onOutput: (output) => shown.push(output),
  });

  assert.deepEqual(reported, [
    [
      { id: "0", output: "waited", isError: false },
      { id: "1", output: "touched", isError: false },
    ],
  ]);
  assert.deepEqual(shown, [commands[0], "waited", commands[1], "touched"]);
  assert.match(
    systems[0],
    /home\/AGENTS\.md:\nGlobal\.[^]*repo\/AGENTS\.md:\nUse tabs\.\n\n.*package\/AGENTS\.md:\nNearest\.$/,
  );
  assert.doesNotMatch(systems[0], /Above\./);
});

test("cancelling while commands run saves the turn with what finished", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bashmati-loop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.property(process, "env", { ...process.env, BASHMATI_HOME: dir });

  const controller = new AbortController();
  const reported: ToolResult[][] = [];
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    userMessage: (text) => text,
    toolResults(results) {
      reported.push(results);
      return "results";
    },
    history: () => [],
    async turn() {
      const calls = ["echo finished", "sleep 30"].map((command, id) => ({
        id: String(id),
        input: { command, timeout_s: 60 },
      }));
      return { message: "calling", calls, stop: "tools", usage };
    },
  };
  const session = newSession<string>(dir, "offline");

  await assert.rejects(
    run(
      provider,
      session,
      "go",
      {
        ...hooks,
        onOutput: () => controller.abort(),
        steer: () => assert.fail("a cancelled turn took a queued prompt"),
      },
      controller.signal,
    ),
    { name: "AbortError" },
  );

  assert.deepEqual(reported, [
    [
      { id: "0", output: "finished", isError: false },
      { id: "1", output: "[cancelled]", isError: true },
    ],
  ]);
  assert.deepEqual(loadSession<string>(dir, session.id).messages, [
    "go",
    "calling",
    "results",
  ]);
});
