import type { Provider, Session } from "@bashmati/core";

const tokens = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function percent(part: number, whole: number): string {
  return `${whole ? Number(((100 * part) / whole).toFixed(1)) : 0}%`;
}

export function statusLine<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
): string {
  const { usage } = session;
  const window = provider.contextWindow;
  const context = window
    ? `${percent(usage.contextTokens, window)}/${tokens.format(window)}`
    : "—";
  const cost = usage.costUsd === null ? "$—" : `$${usage.costUsd.toFixed(4)}`;

  return [
    provider.model,
    provider.effort,
    `↑${tokens.format(usage.inputTokens)}`,
    `↓${tokens.format(usage.outputTokens)}`,
    `R${tokens.format(usage.cacheReadTokens)}`,
    `W${tokens.format(usage.cacheWriteTokens)}`,
    `CH${percent(usage.cacheReadTokens, usage.inputTokens)}`,
    cost,
    context,
  ].join(" ");
}
