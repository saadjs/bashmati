import { z } from "zod";
import { bashInput, bashTool, runBash } from "./bash.ts";
import { recordUsage, saveSession, type Session } from "./session.ts";
import type { Provider, StopReason, ToolCall, ToolResult } from "./types.ts";

type Hooks = {
  onText: (delta: string) => void;
  onThinking: (delta: string) => void;
  onCommand: (command: string) => void;
  onOutput: (output: string) => void;
};

async function runCall(
  call: ToolCall,
  cwd: string,
  hooks: Hooks,
): Promise<ToolResult> {
  const input = bashInput.safeParse(call.input);

  if (!input.success) {
    return {
      id: call.id,
      output: `invalid input:\n${z.prettifyError(input.error)}`,
      isError: true,
    };
  }

  hooks.onCommand(input.data.command);

  const { output, isError } = await runBash(input.data, cwd);

  hooks.onOutput(output);

  return { id: call.id, output, isError };
}

export async function run<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
  hooks: Hooks,
): Promise<StopReason> {
  const system = `You are a coding agent with a bash tool. Working directory: ${session.cwd}`;

  session.model = provider.model;
  session.effort = provider.effort;
  session.title ||= prompt.replace(/\s+/g, " ").slice(0, 70);
  session.messages.push(provider.userMessage(prompt));
  saveSession(session);

  for (;;) {
    const turn = await provider.turn(session.messages, {
      system,
      tool: bashTool,
      onText: hooks.onText,
      onThinking: hooks.onThinking,
    });

    recordUsage(session.usage, turn.usage);

    if (turn.stop === "done") {
      session.messages.push(turn.message);
    }

    saveSession(session);

    if (turn.stop !== "tools") {
      return turn.stop;
    }

    const results: ToolResult[] = [];

    for (const call of turn.calls) {
      results.push(await runCall(call, session.cwd, hooks));
    }

    session.messages.push(turn.message, provider.toolResults(results));
    saveSession(session);
  }
}
