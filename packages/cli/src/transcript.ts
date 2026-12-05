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

const markers: Partial<Record<Kind, string>> = {
  prompt: "›",
  command: "$",
  notice: "!",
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
    }
  }

  layout(frame: Frame, width: number, expanded: boolean, source: boolean) {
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
    const theme = frame.theme;
    const styles = {
      prompt: frame.styles.style(theme.primary),
      text: frame.styles.style(theme.heading),
      thinking: frame.styles.style(theme.muted),
      command: frame.styles.style(theme.code),
      output: frame.styles.style(theme.muted),
      errorOutput: frame.styles.style(theme.destructive),
      notice: frame.styles.style(theme.destructive),
    };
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
      const style = styles[kind];
      const chat = !expanded && width > 4;
      const indent = chat ? 2 : 0;
      const markerStyle =
        kind === "prompt" ? frame.styles.style(theme.muted) : style;
      const bodyStyle = kind === "prompt" || kind === "text" ? 0 : style;
      const lineStyle =
        chat && kind === "prompt"
          ? frame.styles.style({ bold: true })
          : bodyStyle;
      const push = (row: Line, first: boolean) =>
        this.rows.push(
          chat
            ? [
                {
                  text: ((first && markers[kind]) || "").padEnd(indent),
                  style: markerStyle,
                },
                ...row,
              ]
            : row,
        );
      if (!chat) {
        const title =
          expanded && pairedOutput
            ? `${labels[kind]}  ·  ${command.body.split("\n", 1)[0]}`
            : labels[kind];
        this.rows.push([{ text: title, style }]);
      }
      if (kind === "text" && !source) {
        const lines = createMarkdown(frame.styles, theme).lines(
          body,
          width - indent,
        );
        lines.forEach((row, n) => push(row, n === 0));
        continue;
      }
      const lines = body.split(/\r?\n/);
      if (!expanded)
        while (lines.length > 1 && !lines.at(-1)!.trim()) lines.pop();
      const bodyRows: Line[] = [];
      for (const line of lines)
        for (const part of wrap(line, width - indent))
          bodyRows.push([{ text: part, style: lineStyle }]);
      const preview = kind === "command" ? 3 : 5;
      const folded = (output || kind === "command") && !expanded;
      const limit =
        folded && bodyRows.length > preview + 1 ? preview : bodyRows.length;
      for (let row = 0; row < limit; row++) push(bodyRows[row], row === 0);
      if (limit < bodyRows.length) {
        push(
          [
            {
              text: `… ${bodyRows.length - limit} more lines`,
              style: frame.styles.style(theme.muted),
            },
          ],
          false,
        );
      }
    }
    this.dirty = this.entries.length;
  }
}
