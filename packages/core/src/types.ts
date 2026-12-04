import type { z } from "zod";

export type ToolSpec = {
  name: string;
  description: string;
  parameters: z.core.JSONSchema.BaseSchema;
};

export type ToolCall = {
  id: string;
  input: unknown;
};

export type ToolResult = {
  id: string;
  output: string;
  isError: boolean;
};

export type StopReason = "done" | "tools" | "refused" | "truncated";

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
};

export type Turn<Message> = {
  message: Message;
  calls: ToolCall[];
  stop: StopReason;
  usage: TokenUsage;
};

export type TurnRequest = {
  system: string;
  tool: ToolSpec;
  onText: (delta: string) => void;
  onThinking: (delta: string) => void;
};

export type Provider<Message> = {
  model: string;
  effort: string;
  contextWindow?: number;
  userMessage: (text: string) => Message;
  toolResults: (results: ToolResult[]) => Message;
  turn: (history: Message[], request: TurnRequest) => Promise<Turn<Message>>;
};

export type ProviderOptions = {
  model?: string;
  effort?: string;
};

export type ProviderFactory<Message> = (
  options: ProviderOptions,
) => Provider<Message>;
