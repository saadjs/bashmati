import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenUsage } from "./usage.ts";

test("Anthropic Haiku applies its long-prompt price above 100k input tokens", () => {
  const message = {
    model: "claude-haiku-5-5",
    content: [],
    stop_reason: "end_turn" as const,
    stop_details: null,
    usage: {
      input_tokens: 100_000,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation: null,
      inference_geo: null,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: null,
      speed: null,
    },
  };

  assert.equal(tokenUsage(message).costUsd, 0.01);
  assert.equal(
    tokenUsage({
      ...message,
      usage: { ...message.usage, input_tokens: 200_000 },
    }).costUsd,
    0.1,
  );
});
