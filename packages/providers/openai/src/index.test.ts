import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import createProvider from "./index.ts";

const request = {
  system: "",
  tool: {
    name: "bash",
    description: "",
    parameters: { type: "object" as const },
  },
  onText() {},
  onThinking() {},
};

function mockStream(
  t: TestContext,
  events: { type: string; [key: string]: unknown }[],
) {
  t.mock.property(process, "env", {
    ...process.env,
    OPENAI_API_KEY: "fixture-key",
  });
  const body = events
    .map(
      (event, sequence_number) =>
        `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`,
    )
    .join("");
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(body, {
        headers: { "content-type": "text/event-stream" },
      }),
  );
}

test("a blank API key uses the saved ChatGPT token only at the OpenAI endpoint", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "bashmati-openai-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  t.mock.property(process, "env", {
    ...process.env,
    BASHMATI_HOME: home,
    OPENAI_API_KEY: "",
    OPENAI_BASE_URL: "https://example.invalid/v1",
  });
  writeFileSync(
    join(home, "auth.json"),
    JSON.stringify({
      openai: {
        access: "fixture-token",
        refresh: "fixture-refresh",
        expires: Date.now() + 60_000,
        clientId: "fixture-client",
      },
    }),
  );
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response(null, { status: 400 }),
  );

  const provider = await createProvider({});
  assert.ok(provider.logout);
  await assert.rejects(provider.turn([], request), { status: 400 });

  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0]!.arguments;
  assert.equal(String(url), "https://api.openai.com/v1/responses");
  assert.equal(
    new Headers(init?.headers).get("authorization"),
    "Bearer fixture-token",
  );
});

test("OpenAI defaults to medium for Astra and high for other models", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    OPENAI_API_KEY: "fixture-key",
  });

  const defaultProvider = await createProvider({});
  assert.equal(defaultProvider.model, "gpt-6.2-sol");
  assert.equal(defaultProvider.effort, "high");
  for (const model of ["terra", "luna", "custom-model"]) {
    assert.equal((await createProvider({ model })).effort, "high", model);
  }
  for (const model of ["astra", "gpt-6.3-astra"]) {
    const provider = await createProvider({ model });
    assert.equal(provider.model, "gpt-6.3-astra", model);
    assert.equal(provider.effort, "medium", model);
  }
  assert.equal(
    (await createProvider({ model: "sol", effort: "low" })).effort,
    "low",
  );
  assert.equal(
    (await createProvider({ model: "astra", effort: "high" })).effort,
    "high",
  );
});

test("OpenAI streams text and completes even when response metadata arrives", async (t) => {
  const initial = { id: "resp_fixture", status: "in_progress", output: [] };
  const part = { type: "output_text", text: "", annotations: [] };
  const item = {
    type: "message",
    id: "msg_fixture",
    role: "assistant",
    content: [],
    status: "in_progress",
  };
  const done = {
    ...item,
    status: "completed",
    content: [{ ...part, text: "OK" }],
  };
  const position = { item_id: item.id, output_index: 0, content_index: 0 };
  mockStream(t, [
    { type: "response.created", response: initial },
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.content_part.added", ...position, part },
    { type: "response.output_text.delta", ...position, delta: "OK" },
    { type: "response.metadata", response_id: initial.id, metadata: {} },
    { type: "response.output_item.done", output_index: 0, item: done },
    {
      type: "response.completed",
      response: { ...initial, status: "completed", output: [done] },
    },
  ]);

  const provider = await createProvider({});
  assert.equal(provider.logout, undefined);
  const chunks: string[] = [];
  const turn = await provider.turn([], {
    ...request,
    onText: (chunk) => chunks.push(chunk),
  });

  assert.deepEqual(chunks, ["OK"]);
  assert.deepEqual(turn.message, [done]);
  assert.equal(turn.stop, "done");
});

test("OpenAI reports a failed response instead of saving it as a reply", async (t) => {
  mockStream(t, [
    {
      type: "response.failed",
      response: {
        id: "resp_fixture",
        status: "failed",
        output: [],
        error: { code: "server_error", message: "fixture failure" },
      },
    },
  ]);
  const provider = await createProvider({});
  await assert.rejects(provider.turn([], request), /fixture failure/);
});

test("OpenAI rejects a stream that ends before a terminal response", async (t) => {
  mockStream(t, [
    {
      type: "response.created",
      response: { id: "resp_fixture", status: "in_progress", output: [] },
    },
  ]);
  const provider = await createProvider({});
  await assert.rejects(
    provider.turn([], request),
    /ended before a final response/,
  );
});
