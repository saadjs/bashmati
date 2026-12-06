import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenUsage } from "./usage.ts";

test("OpenAI prices cache reads and writes only for known API-key models", () => {
  const usage = {
    input_tokens: 2000,
    input_tokens_details: { cached_tokens: 1024, cache_write_tokens: 512 },
    output_tokens: 100,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 2100,
  };
  const counts = {
    inputTokens: 2000,
    cacheReadTokens: 1024,
    cacheWriteTokens: 512,
    outputTokens: 100,
    cacheTtlMs: 30 * 60_000,
  };
  const model = "gpt-6.2-sol";
  const { costUsd, cacheRewarmUsd, ...apiCounts } = tokenUsage(
    model,
    usage,
    true,
  );

  assert.deepEqual(apiCounts, counts);
  assert.ok(costUsd !== null && Math.abs(costUsd - 0.0033104) < 1e-10);
  assert.ok(
    cacheRewarmUsd !== undefined &&
      Math.abs(cacheRewarmUsd - 0.0036864) < 1e-10,
  );
  assert.deepEqual(tokenUsage(model, usage, false), {
    ...counts,
    costUsd: null,
  });
  assert.deepEqual(tokenUsage("custom-model", usage, true), {
    ...counts,
    costUsd: null,
  });
});
