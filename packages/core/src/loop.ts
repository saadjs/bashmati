import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { bashInput, bashTool, runBash } from "./bash.ts";
import { runHooks } from "./hooks.ts";
import { homeDirectory } from "./storage.ts";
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
const INSTRUCTIONS = "AGENTS.md";
const COMPACT = "/compact";
const COMPACT_AT = 400_000;
const SUMMARIZE =
  "Summarize this conversation so the work can continue from the summary alone: the goal, decisions made, the current state, files changed, and what to do next. Reply with only the summary and do not call tools.";

function repoDirectories(cwd: string): string[] {
  const directories = [cwd];
  while (!existsSync(join(directories[0], ".git"))) {
    const parent = dirname(directories[0]);
    if (parent === directories[0]) return [cwd];
    directories.unshift(parent);
  }
  return directories;
}

function instructions(cwd: string): string {
  return [
    ...new Set([
      homeDirectory(),
      join(homedir(), ".agents"),
      ...repoDirectories(cwd),
    ]),
  ]
    .map((directory) => join(directory, INSTRUCTIONS))
    .filter((file) => existsSync(file))
    .map((file) => `\n\n${file}:\n${readFileSync(file, "utf8")}`)
    .join("");
}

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

async function startCall(
  call: ToolCall,
  cwd: string,
  hooks: Hooks,
  signal?: AbortSignal,
) {
  const input = bashInput.safeParse(call.input);

  if (!input.success) {
    return {
      id: call.id,
      command: "(invalid bash input)",
      result: {
        output: `invalid input:\n${z.prettifyError(input.error)}`,
        isError: true,
      },
    };
  }

  const blocked = await runHooks("before-bash", [input.data.command], {
    cwd,
    signal,
    onProblem: hooks.onNotice,
  });

  return {
    id: call.id,
    command: input.data.command,
    result: blocked
      ? { output: `command blocked:\n${blocked}`, isError: true }
      : runBash(input.data, cwd, signal),
  };
}

async function runCalls(
  calls: ToolCall[],
  cwd: string,
  hooks: Hooks,
  signal?: AbortSignal,
): Promise<ToolResult[]> {
  const started = [];
  for (const call of calls) {
    started.push(await startCall(call, cwd, hooks, signal));
  }

  const results: ToolResult[] = [];
  for (const { id, command, result } of started) {
    hooks.onCommand(command);
    const { output, isError } = await result;
    hooks.onOutput(output, isError);
    results.push({ id, output, isError });
  }
  return results;
}

export async function run<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
  hooks: Hooks,
  signal?: AbortSignal,
): Promise<RunStop> {
  const system = `You are a coding agent with a bash tool. Working directory: ${session.cwd}${instructions(session.cwd)}`;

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
      const results = await runCalls(turn.calls, session.cwd, hooks, signal);
      const notes = signal?.aborted ? [] : (hooks.steer?.() ?? []);
      session.messages.push(turn.message, provider.toolResults(results, notes));
      saveSession(session);
      signal?.throwIfAborted();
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
