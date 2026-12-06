import { createInterface } from "node:readline";
import { newSession, run, type Provider, type Session } from "@bashmati/core";
import { replay } from "./history.ts";
import { describe, dim, display, print, signedOut } from "./output.ts";
import type { Models } from "./provider.ts";
import { statusLine } from "./status.ts";

const quoted = (text: string) =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

export async function runPrompt<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
): Promise<boolean> {
  try {
    const stop = await run(provider, session, prompt, {
      ...display,
      onNotice: (text) => print("note", `\n[hook] ${text}\n`),
      onCheck: () => print("note", dim("\nRunning before-stop hooks…\n")),
      onCompact: () => print("note", dim("\nCompacting…\n")),
      onPrompt: (message) => print("note", `\n${quoted(message)}\n`),
    });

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
  models?: Models<Message>,
) {
  if (
    process.stdin.isTTY &&
    process.stdout.isTTY &&
    process.stderr.isTTY &&
    process.env.TERM?.toLowerCase() !== "dumb"
  ) {
    const { terminalChat } = await import("./terminal-chat.ts");
    return terminalChat(provider, first, models);
  }

  let session = first;

  const header = () =>
    print(
      "note",
      dim(
        `${session.provider}/${provider.model} · ${provider.effort} · session ${session.id}\n`,
      ),
    );

  header();
  let firstPrompt = true;
  replay(provider, session, {
    ...display,
    onPrompt(text) {
      if (!firstPrompt) print("text", "\n\n");
      print("note", `${quoted(text)}\n`);
      firstPrompt = false;
    },
  });
  if (session.messages.length) print("text", "\n");

  const ask = () =>
    print("note", dim(`\n${statusLine(provider, session)}\n> `));
  const lines = createInterface({ input: process.stdin, terminal: false });
  ask();
  for await (const line of lines) {
    const prompt = line.trim();

    if (prompt === "/exit") {
      break;
    }

    if (prompt === "/logout" && provider.logout) {
      provider.logout();
      print("note", signedOut(session.provider));
      break;
    }

    if (prompt === "/new") {
      session = newSession<Message>(session.cwd, session.provider);
      header();
    } else if (prompt) {
      await runPrompt(provider, session, prompt);
    }
    ask();
  }
}
