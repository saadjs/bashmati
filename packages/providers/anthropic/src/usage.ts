import type Anthropic from "@anthropic-ai/sdk";
import type { TokenUsage } from "@bashmati/core";

type Model = {
  alias: string;
  id: string;
  input: number;
  output: number;
  cacheRead: number;
  longPrompt?: { over: number; multiplier: number };
};

const models: Model[] = [
  {
    alias: "opus",
    id: "claude-opus-5-5",
    input: 4,
    output: 20,
    cacheRead: 0.05,
  },
  {
    alias: "fable",
    id: "claude-fable-5-2",
    input: 8,
    output: 40,
    cacheRead: 0.025,
  },
  {
    alias: "sonnet",
    id: "claude-sonnet-5-5",
    input: 2,
    output: 10,
    cacheRead: 0.05,
  },
  {
    alias: "haiku",
    id: "claude-haiku-5-5",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.1,
    longPrompt: { over: 100_000, multiplier: 5 },
  },
];

export const aliases = models.map((model) => model.alias);

export const knows = (name: string) =>
  models.some((model) => model.alias === name || model.id === name);

const usOnlyMultiplier = 1.1;
const cacheWrite = 1.25;

const cacheTtlMs = 5 * 60_000;

const billedRefusals = new Set(["bio", "frontier_llm", "reasoning_extraction"]);

export function modelSettings(requested: string) {
  const model = models.find(
    (known) => known.alias === requested || known.id === requested,
  );
  return {
    model: model?.id ?? requested,
    contextWindow: model ? 1_000_000 : undefined,
  };
}

export function tokenUsage(
  message: Pick<
    Anthropic.Message,
    "model" | "usage" | "stop_reason" | "stop_details" | "content"
  >,
): TokenUsage {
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
  const rates = models.find((known) => known.id === model);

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

  const { input, output, cacheRead, longPrompt } = rates;
  const weightedInput =
    usage.input_tokens + writes * cacheWrite + reads * cacheRead;

  const tier =
    longPrompt && inputTokens > longPrompt.over ? longPrompt.multiplier : 1;
  const multiplier =
    usage.inference_geo === "us" ? tier * usOnlyMultiplier : tier;

  const costUsd =
    ((weightedInput * input + outputTokens * output) * multiplier) / 1_000_000;

  const cacheRewarmUsd =
    ((reads + writes) * input * (cacheWrite - cacheRead) * multiplier) /
    1_000_000;

  return { ...counts, costUsd, cacheRewarmUsd };
}
