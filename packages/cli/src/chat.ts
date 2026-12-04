import { createInterface } from "node:readline";
import { newSession, run, type Provider, type Session } from "@bashmati/core";
import { showHistory } from "./history.ts";
import {
  clearTranscript,
  describe,
  dim,
  display,
  openPager,
  print,
  record,
  type Key,
} from "./output.ts";
import { statusLine } from "./status.ts";

export async function runPrompt<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
): Promise<boolean> {
  try {
    const stop = await run(provider, session, prompt, display);

    print("text", "\n");

    if (stop === "refused") {
      print("note", "[the model declined to continue]\n");
    }

    if (stop === "truncated") {
      print("note", "[the reply hit the output limit and was dropped]\n");
    }

    return stop === "done";
  } catch (cause) {
    print("note", `\n[error] ${describe(cause)}\n`);

    return false;
  }
}

export async function chat<Message>(
  provider: Provider<Message>,
  first: Session<Message>,
) {
  let session = first;

  const header = () =>
    print(
      "note",
      dim(
        `${session.provider}/${provider.model} · ${provider.effort} · session ${session.id}\n`,
      ),
    );

  header();
  showHistory(provider, session);

  const lines = createInterface({
    input: process.stdin,
    output: process.stderr,
    prompt: "> ",
  });

  let open = true;

  lines.on("close", () => {
    open = false;
  });

  process.stdin.on("keypress", (_, key: Key) => {
    if (key.ctrl && key.name === "o") {
      openPager();
      lines.prompt(true);
    }
  });

  const ask = () => {
    print("note", dim(`\n${statusLine(provider, session)}\n`));
    lines.prompt();
  };

  ask();

  for await (const line of lines) {
    const prompt = line.trim();

    record(line);

    if (prompt === "/exit") {
      lines.close();
      break;
    }

    if (prompt === "/new") {
      session = newSession<Message>(session.cwd, session.provider);
      clearTranscript();
      header();
    } else if (prompt) {
      lines.pause();
      await runPrompt(provider, session, prompt);
      lines.resume();
    }

    if (open) {
      ask();
    }
  }
}
