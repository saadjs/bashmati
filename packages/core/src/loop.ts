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
  onStopFeedback?: (message: string) => void;
  skipStopCheck?: () => boolean;
};

type RunStop = Exclude<StopReason, "tools"> | "check-failed";

const STOP_RETRIES = 3;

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
  session.title ||= prompt.replace(/\s+/g, " ").slice(0, 70);
  session.messages.push(provider.userMessage(prompt));
  saveSession(session);
  let retries = 0;

  for (;;) {
    signal?.throwIfAborted();
    const sentAt = Date.now();
    const turn = await provider.turn(session.messages, {
      system,
      signal,
      tool: bashTool,
      onText: hooks.onText,
      onThinking: hooks.onThinking,
    });

    signal?.throwIfAborted();
    recordUsage(session.usage, turn.usage, sentAt);

    if (turn.stop === "done") {
      session.messages.push(turn.message);
    }

    saveSession(session);

    if (turn.stop === "done" && !hooks.skipStopCheck?.()) {
      const feedback = await runHooks("before-stop", [], {
        cwd: session.cwd,
        signal,
        onStart: hooks.onCheck,
        onProblem: hooks.onNotice,
      });

      if (feedback && retries === STOP_RETRIES) {
        hooks.onNotice?.(
          `before-stop hooks still failing after ${STOP_RETRIES} retries:\n${feedback}`,
        );
        return "check-failed";
      }

      if (feedback) {
        retries += 1;
        const message = `before-stop hook failed:\n${feedback}`;
        hooks.onStopFeedback?.(message);
        session.messages.push(provider.userMessage(message));
        saveSession(session);
        continue;
      }
    }

    if (turn.stop !== "tools") {
      return turn.stop;
    }

    const results: ToolResult[] = [];

    for (const call of turn.calls) {
      results.push(await runCall(call, session.cwd, hooks, signal));
    }

    const notes = hooks.steer?.() ?? [];
    session.messages.push(turn.message, provider.toolResults(results, notes));
    saveSession(session);
  }
}
