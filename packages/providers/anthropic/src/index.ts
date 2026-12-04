import Anthropic from "@anthropic-ai/sdk";
import type { ProviderFactory, StopReason } from "@bashmati/core";
import { ratesFor, tokenUsage } from "./usage.ts";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

function stopReason(message: Anthropic.Message, callCount: number): StopReason {
  if (message.stop_reason === "refusal") {
    return "refused";
  }

  if (message.stop_reason === "max_tokens") {
    return "truncated";
  }

  return callCount > 0 ? "tools" : "done";
}

const createProvider: ProviderFactory<Anthropic.MessageParam> = (options) => {
  const model = options.model ?? "claude-opus-5-5";
  const effort = EFFORTS.find((known) => known === (options.effort ?? "high"));

  if (effort === undefined) {
    throw new Error(
      `effort "${options.effort}" is not one of: ${EFFORTS.join(", ")}`,
    );
  }

  const client = new Anthropic();

  return {
    model,
    effort,
    contextWindow: ratesFor(model)?.[2],

    userMessage(text) {
      return { role: "user", content: text };
    },

    toolResults(results) {
      return {
        role: "user",
        content: results.map((result) => ({
          type: "tool_result",
          tool_use_id: result.id,
          content: result.output,
          is_error: result.isError,
        })),
      };
    },

    async turn(history, { system, tool, onText, onThinking }) {
      const stream = client.messages.stream({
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
      });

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
