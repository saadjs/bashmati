import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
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
  type Session,
} from "@bashmati/core";
import { chatScreen } from "./terminal-chat.ts";

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "timed out waiting for the turn");
    await delay(10);
  }
}

function mount<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  columns: number,
  rows: number,
  close: (message?: string) => void = () => {},
) {
  const screen = chatScreen(provider, session, () => app.frame.redraw(), close);
  const app = createTestApp({ ...screen.options, columns, rows });
  return { app, cancel: screen.cancel };
}

function activeSession(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bashmati-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.property(process, "env", { ...process.env, BASHMATI_HOME: dir });
  return newSession<string>(dir, "offline");
}

const usage = {
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};

function fixture(
  turns: number | HistoryItem[],
  columns = 112,
  rows = 18,
  close = () => {},
) {
  const session = newSession<HistoryItem>(process.cwd(), "offline");
  session.messages = Array.isArray(turns)
    ? turns
    : [...Array(turns).keys()].flatMap((i): HistoryItem[] => [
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
      ]);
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
  return mount(provider, session, columns, rows, close).app;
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
});

test("cancelling find restores the composer or the reader's place", () => {
  const app = fixture(8);
  app.type("Unsent draft");
  app.press("ctrl+f");
  app.type("row 4");
  app.press("escape");
  assert.ok(app.find("Unsent draft"));
  assert.equal(app.find("Transcript  ·"), null);

  app.press("ctrl+o");
  app.press("home");
  app.press("}");
  app.press("}");
  app.press("/");
  app.type("row 4");
  app.press("escape");
  assert.match(app.screen()[2], /Investigate module 2/);
  app.press("escape");
  assert.ok(app.find("Unsent draft"));
});

test("n / N repeat the last search in the reader, wrapping at the ends", () => {
  const app = fixture(8);
  app.press("ctrl+o");
  app.press("n");
  assert.ok(app.find("No previous search"));
  app.press("/");
  app.type("row 4");
  assert.ok(app.find("8 matches"));
  app.press("enter");
  assert.match(app.screen()[1], /module-0 row 4/);
  app.press("n");
  assert.match(app.screen()[1], /module-1 row 4/);
  app.press("n");
  assert.match(app.screen()[1], /module-2 row 4/);
  app.press("N");
  assert.match(app.screen()[1], /module-1 row 4/);
  app.press("N");
  app.press("N");
  assert.match(app.screen()[1], /module-7 row 4/);
  assert.ok(app.find("Search hit TOP, continuing at BOTTOM"));
  app.press("n");
  assert.match(app.screen()[1], /module-0 row 4/);
  assert.ok(app.find("Search hit BOTTOM, continuing at TOP"));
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
  "cancelling bash stops its process, saves the turn and leaves the next draft editable",
  { timeout: 5000 },
  async (t) => {
    const session = activeSession(t);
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
        usage,
      }),
    };
    const { app, cancel } = mount(provider, session, 90, 25);
    app.type("Run the tool");
    app.press("enter");
    const prompt = app.find("Run the tool");
    const composer = app.find("Waiting");
    assert.ok(prompt && composer);
    assert.equal(prompt.y, composer.y - 3);
    const pidFile = join(session.cwd, "child.pid");
    try {
      await waitFor(() => existsSync(pidFile));
      const pid = Number(readFileSync(pidFile, "utf8").trim());
      app.type("Next draft");
      app.press("escape");
      await waitFor(() => Boolean(app.find("Turn cancelled.")));
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      assert.ok(app.find("Next draft"));
      assert.ok(app.find("[cancelled]"));
      assert.deepEqual(loadSession(session.cwd, session.id).messages, [
        "Run the tool",
        "running tool",
        "result",
      ]);
    } finally {
      cancel();
    }
  },
);

test("long wrapped bash output folds to a five-row preview", () => {
  const app = fixture(
    [
      { kind: "prompt", text: "Dump it" },
      {
        kind: "call",
        call: { id: "1", input: { command: "cat big.json", timeout_s: 2 } },
      },
      {
        kind: "result",
        result: { id: "1", isError: false, output: "x".repeat(800) + "\n" },
      },
    ],
    41,
    30,
  );
  const rows = app.screen().filter((row) => /xxxx/.test(row));
  assert.equal(rows.length, 5);
  assert.ok(app.find("more lines"));
  app.press("ctrl+o");
  assert.ok(app.screen().filter((row) => /xxxx/.test(row)).length > 5);
});

test("long bash commands fold to 3 rows in chat and show in full in the reader", () => {
  const command = Array.from({ length: 8 }, (_, n) => `echo step-${n}`).join(
    "\n",
  );
  const app = fixture(
    [
      { kind: "prompt", text: "Run it" },
      { kind: "call", call: { id: "1", input: { command, timeout_s: 2 } } },
      { kind: "result", result: { id: "1", isError: false, output: "ok\n" } },
    ],
    80,
    30,
  );
  const steps = () => app.screen().filter((row) => /step-\d/.test(row)).length;
  assert.equal(steps(), 3);
  assert.ok(app.find("$ echo step-0"));
  assert.ok(app.find("… 5 more lines"));
  assert.ok(app.find("ok"));
  assert.equal(app.find("echo step-7"), null);
  app.press("ctrl+o");
  assert.ok(app.find("echo step-7"));
  assert.equal(app.find("more lines"), null);
});

test("? opens actions from an empty composer and the reader, but types inside a message", () => {
  const app = fixture(1);
  app.press("?");
  assert.ok(app.find("Actions"));
  app.press("escape");
  assert.equal(app.find("Actions"), null);
  assert.ok(app.find("Ask about this workspace…"));
  assert.ok(app.find("? for actions"));
  app.type("why?");
  assert.ok(app.find("why?"));
  assert.equal(app.find("Actions"), null);
  assert.equal(app.find("? for actions"), null);
  app.press("ctrl+o");
  app.press("?");
  assert.ok(app.find("Actions"));
});

test("the reader scrolls with vim keys", () => {
  const app = fixture(8);
  app.press("ctrl+o");
  app.press("g");
  assert.match(app.screen()[1], /You/);
  app.press("j");
  assert.match(app.screen()[1], /Investigate module 0/);
  app.press("k");
  assert.match(app.screen()[1], /You/);
  app.press("ctrl+d");
  const half = app.screen()[1];
  assert.doesNotMatch(half, /You/);
  app.press("ctrl+u");
  assert.match(app.screen()[1], /You/);
  app.press("G");
  assert.ok(app.find("The module 7 is ready."));
  assert.equal(app.find("The module 0 is ready."), null);
  app.press("g");
  assert.match(app.screen()[1], /You/);
  app.press("escape");
  app.type("jk");
  assert.ok(app.find("jk"));
});

test("space and ctrl+b page the reader; alt+letters are not reader commands", () => {
  const app = fixture(8);
  app.press("ctrl+o");
  app.press("g");
  const top = app.screen()[1];
  app.type(" ");
  assert.notEqual(app.screen()[1], top);
  app.press("ctrl+b");
  assert.equal(app.screen()[1], top);
  app.press("alt+q");
  assert.ok(app.find("Transcript  ·"));
  app.press("alt+y");
  assert.deepEqual(app.copied(), []);
});

test("actions copy the latest reply and start a new session from the reader", () => {
  const app = fixture(2);
  app.press("?");
  app.press("down");
  app.press("enter");
  assert.equal(app.find("Actions"), null);
  assert.ok(app.find("Latest reply copied"));
  assert.match(app.copied()[0] ?? "", /module 1/);
  app.type("half typed");
  app.press("ctrl+o");
  app.press("?");
  for (let i = 0; i < 4; i++) app.press("down");
  app.press("enter");
  assert.equal(app.find("Actions"), null);
  assert.equal(app.find("half typed"), null);
  assert.equal(app.find("Investigate module 1"), null);
  assert.ok(app.find("Ask about this workspace…"));
});

test("typing a slash lists commands to cycle through and run", () => {
  const app = fixture(2);
  app.type("/");
  assert.ok(app.find("› /compact"));
  assert.equal(app.find("/logout"), null);
  app.press("ctrl+n");
  app.press("down");
  assert.ok(app.find("› /exit"));
  for (const key of ["ctrl+p", "up", "ctrl+p", "up"]) app.press(key);
  assert.ok(app.find("› /new"));
  app.press("enter");
  assert.equal(app.find("/compact"), null);
  assert.equal(app.find("Investigate module 1"), null);
  app.type("/c");
  assert.ok(app.find("› /compact"));
  assert.equal(app.find("/new"), null);
});

const idle = (model: string, effort = "low"): Provider<HistoryItem> => ({
  model,
  effort,
  efforts: ["low", "high"],
  history: (messages) => messages,
  userMessage: (text) => ({ kind: "prompt", text }),
  toolResults: () => ({ kind: "text", text: "" }),
  turn: () => {
    throw Error("unexpected turn");
  },
});

test("/effort and /model list their choices; only a model switch starts a new session", async () => {
  const session = newSession<HistoryItem>(process.cwd(), "offline");
  session.messages = [{ kind: "prompt", text: "Earlier work" }];
  const loaded: string[] = [];
  const screen = chatScreen(
    idle("first"),
    session,
    () => app.frame.redraw(),
    () => {},
    {
      list: async () => ["opus", "sonnet", "sol"],
      async load(model, effort) {
        loaded.push(effort ? `${model} ${effort}` : model);
        if (model === "sonet") throw Error("unknown model");
        return {
          name: "other",
          provider: idle(model.replace("offline/", ""), effort),
        };
      },
    },
  );
  const app = createTestApp({ ...screen.options, columns: 112, rows: 18 });
  await delay(0);
  app.type("/ef");
  app.press("enter");
  assert.ok(app.find("› low"));
  assert.ok(app.find("Re-bills this context"));
  app.press("ctrl+n");
  app.press("enter");
  await waitFor(() => Boolean(app.find("first high")));
  assert.ok(app.find("Earlier work"));
  app.type("/m");
  assert.ok(app.find("› /model"));
  app.press("enter");
  assert.ok(app.find("› opus"));
  assert.ok(app.find("Starts a new session"));
  app.type("so");
  assert.equal(app.find("opus"), null);
  assert.ok(app.find("› sonnet"));
  app.press("ctrl+n");
  assert.ok(app.find("› sol"));
  app.press("enter");
  await waitFor(() => Boolean(app.find("sol high")));
  assert.deepEqual(loaded, ["offline/first high", "sol high"]);
  assert.equal(app.find("Earlier work"), null);
  app.type("/model sonet");
  assert.ok(app.find("› sonet"));
  app.press("enter");
  await waitFor(() => Boolean(app.find("unknown model")));
  assert.ok(app.find("sol high"));
});

test("messages sent mid-turn steer at the next step, or start the next turn", async (t) => {
  const session = activeSession(t);
  const gates = [0, 1, 2].map(() => Promise.withResolvers<void>());
  const seen: string[][] = [];
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    history: () => [],
    userMessage: (text) => text,
    toolResults: (_results, notes) => `results ${notes.join("|")}`,
    turn: async (history) => {
      seen.push([...history]);
      await gates[seen.length - 1].promise;
      return seen.length === 1
        ? {
            message: "tool",
            stop: "tools",
            calls: [{ id: "1", input: { command: "true", timeout_s: 5 } }],
            usage,
          }
        : { message: `reply ${seen.length}`, stop: "done", calls: [], usage };
    },
  };
  const { app } = mount(provider, session, 90, 25);
  app.type("Fix the bug");
  app.press("enter");
  app.type("/new ");
  app.press("enter");
  assert.ok(app.find("Finish or cancel the current turn first"));
  assert.ok(app.find("Fix the bug"));
  app.type("Only touch tests");
  app.press("enter");
  const queuedRow = app.find("› Only touch tests");
  const status = app.find("test low");
  assert.ok(queuedRow && status && queuedRow.y === status.y - 1);
  app.type("Typo");
  app.press("enter");
  app.press("up");
  assert.ok(app.find("│Typo"));
  assert.equal(app.screen().filter((row) => row.includes("Typo")).length, 1);
  app.press("ctrl+a");
  app.press("ctrl+k");
  app.type("Keep it short");
  app.press("enter");
  gates[0].resolve();
  await waitFor(() => seen.length === 2);
  assert.deepEqual(seen[1], [
    "Fix the bug",
    "tool",
    "results Only touch tests\n\nKeep it short",
  ]);
  app.type("Then commit");
  app.press("enter");
  gates[1].resolve();
  await waitFor(() => seen.length === 3);
  assert.equal(seen[2].at(-1), "Then commit");
  gates[2].resolve();
  await waitFor(() => Boolean(app.find("Ask about this workspace")));
});

test("cancelling a turn returns queued messages to the composer", async (t) => {
  const session = activeSession(t);
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    history: () => [],
    userMessage: (text) => text,
    toolResults: () => "results",
    turn: (_history, { signal }) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason)),
      ),
  };
  const { app } = mount(provider, session, 90, 25);
  app.type("Fix the bug");
  app.press("enter");
  app.type("Wrong file");
  app.press("enter");
  app.type("Unsent draft");
  app.press("escape");
  app.press("ctrl+o");
  await waitFor(() => Boolean(app.find("Turn cancelled.")));
  app.press("escape");
  assert.ok(app.find("│Wrong file"));
  assert.ok(app.find("│Unsent draft"));
  assert.equal(
    app.screen().filter((row) => row.includes("Wrong file")).length,
    1,
  );
});

test("queued messages start the next turn without clearing the draft", async (t) => {
  const session = activeSession(t);
  const gate = Promise.withResolvers<void>();
  const seen: string[] = [];
  const provider: Provider<string> = {
    model: "test",
    effort: "low",
    history: () => [],
    userMessage: (text) => text,
    toolResults: () => "results",
    turn: async (history) => {
      seen.push(history.at(-1) ?? "");
      if (seen.length === 1) await gate.promise;
      return {
        message: "reply",
        stop: "done",
        calls: [],
        usage,
      };
    },
  };
  const { app } = mount(provider, session, 90, 25);
  app.type("First");
  app.press("enter");
  app.type("Second");
  app.press("enter");
  app.type("still typing");
  gate.resolve();
  await waitFor(() => seen.length === 2);
  assert.deepEqual(seen, ["First", "Second"]);
  await waitFor(() => Boolean(app.find("Message")));
  assert.ok(app.find("│still typing"));
});

test("sign out is offered only when the provider signed in, and /logout quits", () => {
  let signedOut = 0;
  const closed: (string | undefined)[] = [];
  const session = newSession<HistoryItem>(process.cwd(), "offline");
  const provider: Provider<HistoryItem> = {
    model: "test",
    effort: "low",
    history: (messages) => messages,
    userMessage: (text) => ({ kind: "prompt", text }),
    toolResults: () => ({ kind: "text", text: "" }),
    turn: () => {
      throw Error("unexpected turn");
    },
    logout: () => void signedOut++,
  };
  const { app } = mount(provider, session, 112, 18, (message) =>
    closed.push(message),
  );
  app.press("?");
  assert.ok(app.find("Sign out"));
  app.press("escape");
  const plain = fixture(1);
  plain.press("?");
  assert.ok(plain.find("Actions"));
  assert.equal(plain.find("Sign out"), null);
  app.type("/logout");
  app.press("enter");
  assert.equal(signedOut, 1);
  assert.deepEqual(closed, ["Signed out of offline.\n"]);
});

test("the reader's hint line comes from its key bindings", () => {
  const app = fixture(2);
  app.press("ctrl+o");
  app.press("y");
  assert.ok(app.find("Entry copied"));
  app.press("j");
  assert.ok(app.find("{ / } prompts   [ / ] outputs   / find   n / N next"));
  assert.ok(app.find("prompt 2/2"));
});

test("ctrl+d quits from an empty composer but not from find", () => {
  let closed = 0;
  const app = fixture(1, 112, 18, () => closed++);
  app.press("ctrl+f");
  app.press("ctrl+d");
  assert.equal(closed, 0);
  app.press("escape");
  app.press("ctrl+d");
  assert.equal(closed, 1);
});
