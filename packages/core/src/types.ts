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
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number | null;
  cacheTtlMs?: number;
  cacheRewarmUsd?: number;
};

export type Turn<Message> = {
  message: Message;
  calls: ToolCall[];
  stop: StopReason;
  usage: TokenUsage;
};

export type HistoryItem =
  | { kind: "prompt"; text: string }
  | { kind: "text"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "call"; call: ToolCall }
  | { kind: "result"; result: ToolResult };

export type TurnRequest = {
  signal?: AbortSignal;
  system: string;
  tool: ToolSpec;
  cache?: boolean;
  onText: (delta: string) => void;
  onThinking: (delta: string) => void;
};

export type Provider<Message> = {
  model: string;
  effort: string;
  efforts?: readonly string[];
  contextWindow?: number;
  userMessage: (text: string) => Message;
  toolResults: (results: ToolResult[], notes: string[]) => Message;
  turn: (history: Message[], request: TurnRequest) => Promise<Turn<Message>>;
  history: (messages: Message[]) => HistoryItem[];
  logout?: () => void;
};

export type ProviderOptions = {
  model?: string;
  effort?: string;
  signIn?: boolean;
};

export type ProviderFactory<Message> = (
  options: ProviderOptions,
) => Provider<Message> | Promise<Provider<Message>>;
