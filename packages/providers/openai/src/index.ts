import OpenAI from "openai";
import type { HistoryItem, ProviderFactory, StopReason } from "@bashmati/core";
import { accessToken, login, logout, RESOURCE, signedIn } from "./auth.ts";
import { contextWindow, modelSettings, tokenUsage } from "./usage.ts";

type Item = OpenAI.Responses.ResponseInputItem;

const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;

export const auth = { login, logout };
export { aliases as models, knows } from "./usage.ts";

function stopReason(
  response: OpenAI.Responses.Response,
  callCount: number,
): StopReason {
  const reason = response.incomplete_details?.reason;
  const refused = response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((part) => part.type === "refusal"),
  );

  if (refused || reason === "content_filter") {
    return "refused";
  }

  if (reason === "max_output_tokens" || response.status === "incomplete") {
    return "truncated";
  }

  return callCount > 0 ? "tools" : "done";
}

function parseArguments(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function historyItem(item: Item): HistoryItem[] {
  if (!("type" in item) || item.type === "message") {
    if (!("role" in item) || item.role === "developer") return [];

    const kind = item.role === "user" ? "prompt" : "text";
    const texts =
      typeof item.content === "string"
        ? [item.content]
        : item.content.flatMap((part) => {
            if (part.type === "input_text" || part.type === "output_text") {
              return [part.text];
            }
            return part.type === "refusal" ? [part.refusal] : [];
          });

    return texts.map((text) => ({ kind, text }));
  }

  switch (item.type) {
    case "reasoning":
      return item.summary.map((part) => ({
        kind: "thinking",
        text: part.text,
      }));
    case "function_call":
      return [
        {
          kind: "call",
          call: { id: item.call_id, input: parseArguments(item.arguments) },
        },
      ];
    case "function_call_output":
      return [
        {
          kind: "result",
          result: {
            id: item.call_id ?? "",
            output: typeof item.output === "string" ? item.output : "",
            isError: false,
          },
        },
      ];
    default:
      return [];
  }
}

const createProvider: ProviderFactory<Item[]> = async (options) => {
  const { model, defaultEffort, acceptsNone } = modelSettings(
    options.model ?? "sol",
  );
  const efforts = acceptsNone ? EFFORTS : EFFORTS.slice(1);
  const requested = options.effort ?? defaultEffort;
  const effort = efforts.find((known) => known === requested);

  if (effort === undefined) {
    throw new Error(
      `effort "${options.effort}" is not one of: ${efforts.join(", ")}`,
    );
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim() || undefined;

  if (!apiKey && !signedIn()) {
    if (options.signIn === false) {
      throw new Error("not signed in: run bashmati --login openai");
    }
    process.stderr.write("OPENAI_API_KEY is not set.\n");
    await login();
  }

  const client = new OpenAI(
    apiKey ? { apiKey } : { apiKey: accessToken, baseURL: RESOURCE },
  );

  return {
    model,
    effort,
    efforts,
    contextWindow,
    logout: apiKey ? undefined : logout,

    history(messages) {
      return messages.flat().flatMap(historyItem);
    },

    userMessage(text) {
      return [{ role: "user", content: text }];
    },

    toolResults(results, notes) {
      return [
        ...results.map((result) => ({
          type: "function_call_output" as const,
          call_id: result.id,
          output: result.output,
        })),
        ...notes.map((text) => ({ role: "user" as const, content: text })),
      ];
    },

    async turn(history, { system, tool, cache, onText, onThinking, signal }) {
      const stream = await client.responses.create(
        {
          model,
          stream: true,
          store: false,
          include: ["reasoning.encrypted_content"],
          reasoning: { effort, summary: "auto" },
          ...(cache === false &&
            apiKey && {
              prompt_cache_options: { mode: "explicit" },
            }),
          input: [{ role: "developer", content: system }, ...history.flat()],
          tools: [
            {
              type: "function",
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
              strict: false,
            },
          ],
        },
        { signal },
      );

      let response: OpenAI.Responses.Response | undefined;
      for await (const event of stream) {
        switch (event.type) {
          case "response.output_text.delta":
            onText(event.delta);
            break;
          case "response.reasoning_summary_text.delta":
            onThinking(event.delta);
            break;
          case "response.reasoning_summary_part.added":
            if (event.summary_index > 0) onThinking("\n\n");
            break;
          case "response.completed":
          case "response.incomplete":
            response = event.response;
            break;
          case "response.failed":
            throw new Error(
              event.response.error?.message ?? "OpenAI response failed",
            );
          case "error":
            throw new Error(event.message);
        }
      }

      signal?.throwIfAborted();
      if (!response)
        throw new Error("OpenAI stream ended before a final response");

      const message = response.output.filter(
        (item) =>
          item.type === "message" ||
          item.type === "reasoning" ||
          item.type === "function_call",
      );
      const calls = message.flatMap((item) =>
        item.type === "function_call"
          ? [{ id: item.call_id, input: parseArguments(item.arguments) }]
          : [],
      );

      return {
        message,
        calls,
        stop: stopReason(response, calls.length),
        usage: tokenUsage(model, response.usage, apiKey !== undefined),
      };
    },
  };
};

export default createProvider;
