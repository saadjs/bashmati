import { spawnSync } from "node:child_process";

const PREVIEW_LINES = 5;

type Entry = {
  kind: "text" | "note" | "thinking" | "output";
  text: string;
};

export type Key = { ctrl?: boolean; name?: string };

const transcript: Entry[] = [];

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function dim(text: string): string {
  return process.stderr.isTTY ? `\x1b[2m${text}\x1b[0m` : text;
}

function render({ kind, text }: Entry, full = false): string {
  if (kind === "thinking") {
    return dim(full ? text : "Thinking...");
  }

  if (kind === "output") {
    const lines = text.split(/\r?\n/);
    const shown = full ? lines : lines.slice(0, PREVIEW_LINES);
    const hidden = lines.length - shown.length;

    if (hidden > 0) {
      shown.push(`… ${hidden} more ${hidden === 1 ? "line" : "lines"}`);
    }

    return dim(shown.map((line) => `  ${line}\n`).join(""));
  }

  return text;
}

export function print(kind: Entry["kind"], text: string) {
  const last = transcript.at(-1);

  if (kind === "thinking" && last?.kind === "thinking") {
    last.text += text;

    return;
  }

  const entry = { kind, text: last?.kind === "thinking" ? `\n${text}` : text };

  transcript.push(entry);
  (kind === "text" ? process.stdout : process.stderr).write(render(entry));
}

export function record(line: string) {
  transcript.push({ kind: "note", text: `> ${line}\n` });
}

export function clearTranscript() {
  transcript.length = 0;
}

export function openPager() {
  spawnSync("less", ["-R", "+G"], {
    input: transcript.map((entry) => render(entry, true)).join(""),
    stdio: ["pipe", "inherit", "inherit"],
  });
}

export const display = {
  onText: (text: string) => print("text", text),
  onThinking: (text: string) => print("thinking", text),
  onCommand: (command: string) => print("note", dim(`\n$ ${command}\n`)),
  onOutput: (output: string) => print("output", output),
};
