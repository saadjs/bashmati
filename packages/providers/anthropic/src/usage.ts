import type Anthropic from "@anthropic-ai/sdk";
import type { TokenUsage } from "@bashmati/core";

type Rates = {
  input: number;
  output: number;
  window: number;
  cacheRead: number;
};

const models = new Map<string, Rates>([
  [
    "claude-opus-5-5",
    { input: 4, output: 20, window: 1_000_000, cacheRead: 0.05 },
  ],
  [
    "claude-fable-5-2",
    { input: 8, output: 40, window: 1_000_000, cacheRead: 0.025 },
  ],
  [
    "claude-sonnet-5-5",
    { input: 2, output: 10, window: 1_000_000, cacheRead: 0.05 },
  ],
  [
    "claude-haiku-5-5",
    { input: 0.1, output: 0.5, window: 1_000_000, cacheRead: 0.1 },
  ],
]);

const longPrompt = { model: "claude-haiku-5-5", over: 100_000, multiplier: 5 };
const usOnlyMultiplier = 1.1;

const cacheTtlMs = 5 * 60_000;

const billedRefusals = new Set(["bio", "frontier_llm", "reasoning_extraction"]);

export function ratesFor(model: string) {
  return models.get(model);
}

export function tokenUsage(message: Anthropic.Message): TokenUsage {
  const { model, usage } = message;
  const writes = usage.cache_creation_input_tokens ?? 0;
  const reads = usage.cache_read_input_tokens ?? 0;
  const inputTokens = usage.input_tokens + writes + reads;
  const outputTokens = usage.output_tokens;
  const counts = {
    inputTokens,
    cacheReadTokens: reads,
    cacheWriteTokens: writes,
    outputTokens,
    cacheTtlMs,
  };
  const rates = ratesFor(model);

  if (!rates) {
    return { ...counts, costUsd: null };
  }

  if (
    message.stop_reason === "refusal" &&
    message.content.length === 0 &&
    !billedRefusals.has(message.stop_details?.category ?? "")
  ) {
    return { ...counts, costUsd: 0 };
  }

  const { input, output, cacheRead } = rates;
  const weightedInput = usage.input_tokens + writes * 1.25 + reads * cacheRead;

  let multiplier = 1;

  if (model === longPrompt.model && inputTokens > longPrompt.over) {
    multiplier *= longPrompt.multiplier;
  }

  if (usage.inference_geo === "us") multiplier *= usOnlyMultiplier;

  const costUsd =
    ((weightedInput * input + outputTokens * output) * multiplier) / 1_000_000;

  const cacheRewarmUsd =
    ((reads + writes) * input * (1.25 - cacheRead) * multiplier) / 1_000_000;

  return { ...counts, costUsd, cacheRewarmUsd };
}
