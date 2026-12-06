import { z } from "zod";
import { bashInput, bashTool, runBash } from "./bash.ts";
import { runHooks } from "./hooks.ts";
import { recordUsage, saveSession, type Session } from "./session.ts";
import type { Provider, StopReason, ToolCall, ToolResult } from "./types.ts";

export type Hooks = {
  onText: (delta: string) => void;
  onThinking: (delta: string) => void;
  onCommand: (command: string) => void;
  onOutput: (output: string, isError: boolean) => void;
  steer?: () => string[];
  onNotice?: (text: string) => void;
  onCheck?: () => void;
  onCompact?: () => void;
  onPrompt?: (message: string) => void;
  skipStopCheck?: () => boolean;
};

type RunStop = Exclude<StopReason, "tools"> | "check-failed";

const STOP_RETRIES = 3;
const COMPACT = "/compact";
const COMPACT_AT = 400_000;
const SUMMARIZE =
  "Summarize this conversation so the work can continue from the summary alone: the goal, decisions made, the current state, files changed, and what to do next. Reply with only the summary and do not call tools.";

function full(session: Session<unknown>): boolean {
  const limit = Number(process.env.BASHMATI_COMPACT_AT) || COMPACT_AT;
  return session.usage.contextTokens > limit;
}

async function compact<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  system: string,
  hooks: Hooks,
  signal?: AbortSignal,
) {
  if (session.messages.length - session.start < 2) return;
  hooks.onCompact?.();
  const sentAt = Date.now();
  const turn = await provider.turn(
    [...session.messages.slice(session.start), provider.userMessage(SUMMARIZE)],
    {
      system,
      signal,
      tool: bashTool,
      cache: sentAt < (session.usage.cache?.expiresAt ?? 0),
      onText() {},
      onThinking() {},
    },
  );
  signal?.throwIfAborted();

  const summary = provider
    .history([turn.message])
    .flatMap((item) => (item.kind === "text" ? [item.text] : []))
    .join("\n");
  if (turn.stop !== "done" || !summary) {
    throw new Error("compaction produced no summary");
  }

  const message = `Summary of the conversation so far:\n${summary}`;
  recordUsage(session.usage, turn.usage, sentAt);
  session.usage.contextTokens = turn.usage.outputTokens;
  session.usage.cache = null;
  session.start = session.messages.length;
  session.messages.push(provider.userMessage(message));
  saveSession(session);
  hooks.onPrompt?.(message);
}

async function runCall(
  call: ToolCall,
  cwd: string,
  hooks: Hooks,
  signal?: AbortSignal,
): Promise<ToolResult> {
  const input = bashInput.safeParse(call.input);

  if (!input.success) {
    const output = `invalid input:\n${z.prettifyError(input.error)}`;
    hooks.onCommand("(invalid bash input)");
    hooks.onOutput(output, true);
    return { id: call.id, output, isError: true };
  }

  hooks.onCommand(input.data.command);

  const blocked = await runHooks("before-bash", [input.data.command], {
    cwd,
    signal,
    onProblem: hooks.onNotice,
  });

  const { output, isError } = blocked
    ? { output: `command blocked:\n${blocked}`, isError: true }
    : await runBash(input.data, cwd, signal);

  signal?.throwIfAborted();
  hooks.onOutput(output, isError);

  return { id: call.id, output, isError };
}

export async function run<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
  hooks: Hooks,
  signal?: AbortSignal,
): Promise<RunStop> {
  const system = `You are a coding agent with a bash tool. Working directory: ${session.cwd}`;

  session.model = provider.model;
  session.effort = provider.effort;
  if (prompt === COMPACT || full(session)) {
    await compact(provider, session, system, hooks, signal);
  }
  if (prompt === COMPACT) return "done";
  session.title ||= prompt.replace(/\s+/g, " ").slice(0, 70);
  session.messages.push(provider.userMessage(prompt));
  saveSession(session);
  let retries = 0;

  for (;;) {
    signal?.throwIfAborted();
    const sentAt = Date.now();
    const turn = await provider.turn(session.messages.slice(session.start), {
      system,
      signal,
      tool: bashTool,
      onText: hooks.onText,
      onThinking: hooks.onThinking,
    });

    signal?.throwIfAborted();
    recordUsage(session.usage, turn.usage, sentAt);

    if (turn.stop === "done") session.messages.push(turn.message);
    saveSession(session);

    if (turn.stop === "tools") {
      const results: ToolResult[] = [];
      for (const call of turn.calls) {
        results.push(await runCall(call, session.cwd, hooks, signal));
      }
      const notes = hooks.steer?.() ?? [];
      session.messages.push(turn.message, provider.toolResults(results, notes));
      saveSession(session);
      if (full(session))
        await compact(provider, session, system, hooks, signal);
      continue;
    }

    if (turn.stop !== "done" || hooks.skipStopCheck?.()) return turn.stop;
    const feedback = await runHooks("before-stop", [], {
      cwd: session.cwd,
      signal,
      onStart: hooks.onCheck,
      onProblem: hooks.onNotice,
    });
    if (feedback === undefined) return "done";
    if (retries === STOP_RETRIES) {
      hooks.onNotice?.(
        `before-stop hooks still failing after ${STOP_RETRIES} retries:\n${feedback}`,
      );
      return "check-failed";
    }

    retries++;
    const message = `before-stop hook failed:\n${feedback}`;
    hooks.onPrompt?.(message);
    session.messages.push(provider.userMessage(message));
    saveSession(session);
  }
}
