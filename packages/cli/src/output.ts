const PREVIEW_LINES = 5;

type Entry = {
  kind: "text" | "note" | "thinking" | "output";
  text: string;
};

let previous: Entry["kind"] | undefined;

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

function render({ kind, text }: Entry): string {
  if (kind === "thinking") {
    return dim("Thinking...");
  }

  if (kind === "output") {
    const lines = text.split(/\r?\n/);
    const shown = lines.slice(0, PREVIEW_LINES);
    const hidden = lines.length - shown.length;

    if (hidden > 0) {
      shown.push(`… ${hidden} more ${hidden === 1 ? "line" : "lines"}`);
    }

    return dim(shown.map((line) => `  ${line}\n`).join(""));
  }

  return text;
}

export function print(kind: Entry["kind"], text: string) {
  if (kind === "thinking" && previous === "thinking") return;
  const entry = { kind, text: previous === "thinking" ? `\n${text}` : text };
  previous = kind;
  (kind === "text" ? process.stdout : process.stderr).write(render(entry));
}

export const display = {
  onText: (text: string) => print("text", text),
  onThinking: (text: string) => print("thinking", text),
  onCommand: (command: string) => print("note", dim(`\n$ ${command}\n`)),
  onOutput: (output: string) => print("output", output),
};
