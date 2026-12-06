import type OpenAI from "openai";
import type { TokenUsage } from "@bashmati/core";

const models = [
  {
    alias: "astra",
    id: "gpt-6.2-astra",
    effort: "medium",
    input: 8,
    output: 40,
    cacheRead: 0.4,
  },
  { alias: "sol", id: "gpt-6.2-sol", input: 2, output: 10, cacheRead: 0.1 },
  {
    alias: "terra",
    id: "gpt-6.1-terra",
    none: true,
    input: 1,
    output: 5,
    cacheRead: 0.05,
  },
  {
    alias: "luna",
    id: "gpt-6-luna",
    none: true,
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
  },
];

export const aliases = models.map((model) => model.alias);

function findModel(requested: string) {
  return models.find(
    (model) => model.alias === requested || model.id === requested,
  );
}

export const knows = (name: string) => findModel(name) !== undefined;

export function modelSettings(requested: string) {
  const model = findModel(requested);
  return {
    model: model?.id ?? requested,
    defaultEffort: model?.effort ?? "high",
    acceptsNone: model?.none ?? !model,
  };
}

export const contextWindow = 1_050_000;

const cacheTtlMs = 30 * 60_000;
const cacheWrite = 1.25;

export function tokenUsage(
  model: string,
  usage: OpenAI.Responses.Response["usage"],
  billed: boolean,
): TokenUsage {
  const inputTokens = usage?.input_tokens ?? 0;
  const reads = usage?.input_tokens_details.cached_tokens ?? 0;
  const writes = usage?.input_tokens_details.cache_write_tokens ?? 0;
  const outputTokens = usage?.output_tokens ?? 0;
  const counts = {
    inputTokens,
    cacheReadTokens: reads,
    cacheWriteTokens: writes,
    outputTokens,
    cacheTtlMs,
  };
  const rates = findModel(model);

  if (!billed || !rates) {
    return { ...counts, costUsd: null };
  }

  const { input, output, cacheRead } = rates;
  const uncached = inputTokens - reads - writes;
  const costUsd =
    (uncached * input +
      writes * input * cacheWrite +
      reads * cacheRead +
      outputTokens * output) /
    1_000_000;
  const cacheRewarmUsd =
    ((reads + writes) * (input * cacheWrite - cacheRead)) / 1_000_000;

  return { ...counts, costUsd, cacheRewarmUsd };
}
