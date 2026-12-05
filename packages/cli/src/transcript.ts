import { createMarkdown, type Frame, type Line, wrap } from "tui";

type Kind =
  | "prompt"
  | "text"
  | "thinking"
  | "command"
  | "output"
  | "notice"
  | "errorOutput";
type Entry = { kind: Kind; body: string };
const labels = {
  prompt: "You",
  text: "Bashmati",
  thinking: "Thinking",
  command: "Bash",
  output: "Output",
  errorOutput: "Tool error",
  notice: "Notice",
};

export function upperBound(rows: number[], offset: number) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid] <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Transcript {
  entries: Entry[] = [];
  rows: Line[] = [];
  private offsets: number[] = [];
  prompts: { value: string; label: string }[] = [];

  anchor(row: number) {
    const entry = Math.max(0, upperBound(this.offsets, row) - 1);
    return { entry, line: Math.max(0, row - (this.offsets[entry] ?? 0)) };
  }

  position(anchor: { entry: number; line: number }) {
    return Math.max(
      0,
      Math.min(
        (this.offsets[anchor.entry + 1] ?? this.rows.length) - 1,
        (this.offsets[anchor.entry] ?? 0) + anchor.line,
      ),
    );
  }

  promptRows: number[] = [];
  outputRows: number[] = [];
  private dirty = 0;
  private width = 0;
  private expanded = false;
  private source = false;

  add(kind: Kind, body: string, delta = false) {
    const last = this.entries.at(-1);
    if (delta && last?.kind === kind) {
      last.body += body;
      this.dirty = Math.min(this.dirty, this.entries.length - 1);
    } else {
      this.entries.push({ kind, body });
      if (kind === "prompt")
        this.prompts.push({
          value: String(this.prompts.length),
          label: body.replace(/\s+/g, " ").trim(),
        });
    }
  }

  // Keep laid-out rows for completed entries. A streamed delta invalidates only its entry.
  layout(frame: Frame, width: number, expanded: boolean, source = false) {
    width = Math.max(1, width);
    if (
      width !== this.width ||
      expanded !== this.expanded ||
      source !== this.source
    ) {
      this.width = width;
      this.expanded = expanded;
      this.source = source;
      this.dirty = 0;
      this.promptRows = [];
      this.outputRows = [];
    }
    if (this.dirty === this.entries.length) return;
    this.rows.length = this.offsets[this.dirty] ?? this.rows.length;
    while (
      this.promptRows.length &&
      this.promptRows.at(-1)! >= this.rows.length
    )
      this.promptRows.pop();
    while (
      this.outputRows.length &&
      this.outputRows.at(-1)! >= this.rows.length
    )
      this.outputRows.pop();
    for (let i = this.dirty; i < this.entries.length; i++) {
      const { kind, body } = this.entries[i];
      this.offsets[i] = this.rows.length;
      if (kind === "thinking" && !expanded) continue;
      const output = kind === "output" || kind === "errorOutput";
      const command = this.entries[i - 1];
      const pairedOutput = output && command?.kind === "command";
      if (this.rows.length && (expanded || !pairedOutput)) this.rows.push([]);
      if (kind === "prompt") this.promptRows.push(this.rows.length);
      if (output) this.outputRows.push(this.rows.length);
      const theme = frame.theme;
      const style = frame.styles.style(
        {
          prompt: theme.primary,
          text: theme.heading,
          thinking: theme.muted,
          command: theme.code,
          output: theme.muted,
          errorOutput: theme.destructive,
          notice: theme.destructive,
        }[kind],
      );
      const gutter =
        !expanded && kind === "prompt" && width > 4
          ? [{ text: "▏ ", style }]
          : [];
      const title =
        expanded && pairedOutput
          ? `${labels[kind]}  ·  ${command.body.split("\n", 1)[0]}`
          : labels[kind];
      this.rows.push([...gutter, { text: title, style }]);
      if (kind === "text" && !source) {
        // The SDK caches by source. Give each message its own parser so streaming prefixes can be freed.
        const lines = createMarkdown(frame.styles, theme).lines(body, width);
        for (const row of lines) this.rows.push(row);
        continue;
      }
      const lines = body.split(/\r?\n/);
      const limit =
        output && !expanded ? Math.min(lines.length, 5) : lines.length;
      const bodyStyle = kind === "prompt" || kind === "text" ? 0 : style;
      for (let line = 0; line < limit; line++) {
        for (const part of wrap(lines[line], width - (gutter.length ? 2 : 0)))
          this.rows.push([...gutter, { text: part, style: bodyStyle }]);
      }
      if (limit < lines.length) {
        this.rows.push([
          {
            text: `… ${lines.length - limit} more lines  ·  Ctrl+O to expand`,
            style,
          },
        ]);
      }
    }
    this.dirty = this.entries.length;
  }
}
