import Anthropic from "@anthropic-ai/sdk";
import type { HistoryItem, ProviderFactory, StopReason } from "@bashmati/core";
import { ratesFor, tokenUsage } from "./usage.ts";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const ALIASES = new Map([
  ["opus", "claude-opus-5-5"],
  ["fable", "claude-fable-5-2"],
  ["sonnet", "claude-sonnet-5-5"],
  ["haiku", "claude-haiku-5-5"],
]);

function stopReason(message: Anthropic.Message, callCount: number): StopReason {
  if (message.stop_reason === "refusal") {
    return "refused";
  }

  if (message.stop_reason === "max_tokens") {
    return "truncated";
  }

  return callCount > 0 ? "tools" : "done";
}

function historyItems(message: Anthropic.MessageParam): HistoryItem[] {
  const { role, content } = message;

  if (typeof content === "string") {
    return [{ kind: role === "user" ? "prompt" : "text", text: content }];
  }

  return content.flatMap((block): HistoryItem[] => {
    switch (block.type) {
      case "text":
        return [
          { kind: role === "user" ? "prompt" : "text", text: block.text },
        ];
      case "thinking":
        return [{ kind: "thinking", text: block.thinking }];
      case "tool_use":
        return [{ kind: "call", call: { id: block.id, input: block.input } }];
      case "tool_result":
        return [
          {
            kind: "result",
            result: {
              id: block.tool_use_id,
              output: typeof block.content === "string" ? block.content : "",
              isError: block.is_error ?? false,
            },
          },
        ];
      default:
        return [];
    }
  });
}

const createProvider: ProviderFactory<Anthropic.MessageParam> = (options) => {
  const requested = options.model ?? "opus";
  const model = ALIASES.get(requested) ?? requested;
  const effort = EFFORTS.find(
    (known) => known === (options.effort ?? "medium"),
  );

  if (effort === undefined) {
    throw new Error(
      `effort "${options.effort}" is not one of: ${EFFORTS.join(", ")}`,
    );
  }

  const client = new Anthropic();

  return {
    model,
    effort,
    contextWindow: ratesFor(model)?.window,

    history(messages) {
      return messages.flatMap(historyItems);
    },

    userMessage(text) {
      return { role: "user", content: text };
    },

    toolResults(results, notes) {
      return {
        role: "user",
        content: [
          ...results.map((result) => ({
            type: "tool_result" as const,
            tool_use_id: result.id,
            content: result.output,
            is_error: result.isError,
          })),
          ...notes.map((text) => ({ type: "text" as const, text })),
        ],
      };
    },

    async turn(history, { system, tool, onText, onThinking, signal }) {
      const stream = client.messages.stream(
        {
          model,
          max_tokens: 64000,
          system,
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort },
          cache_control: { type: "ephemeral" },
          messages: history,
          tools: [
            {
              name: tool.name,
              description: tool.description,
              input_schema: { ...tool.parameters, type: "object" },
            },
          ],
        },
        { signal },
      );

      stream.on("text", onText);
      stream.on("thinking", onThinking);

      const message = await stream.finalMessage();

      const calls = message.content.flatMap((block) => {
        return block.type === "tool_use"
          ? [{ id: block.id, input: block.input }]
          : [];
      });

      return {
        message: { role: "assistant", content: message.content },
        calls,
        stop: stopReason(message, calls.length),
        usage: tokenUsage(message),
      };
    },
  };
};

export default createProvider;
