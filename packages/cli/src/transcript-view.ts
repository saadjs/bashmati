import {
  drawLines,
  findMatch,
  ScrollArea,
  type Frame,
  type Key,
  type Line,
  type Rect,
} from "tui";
import { Transcript, upperBound } from "./transcript.ts";
import { typed } from "./ui.ts";

type Scroller = Parameters<Parameters<typeof ScrollArea.Root>[2]>[0]["api"];

export class TranscriptView {
  log = new Transcript();
  private source = false;
  private place: ReturnType<Transcript["anchor"]> | undefined;
  private readerColumns: number | undefined;
  private viewRows = 1;
  private lastQuery = "";
  private scroller: Scroller | undefined;

  reset() {
    this.log = new Transcript();
    this.place = undefined;
    this.readerColumns = undefined;
  }

  draw(frame: Frame, rect: Rect, reading: boolean) {
    const log = this.log;
    log.layout(frame, rect.columns - 1, reading ? this.readerLayout : "chat");
    const total = log.rows.length + (reading ? Math.max(0, rect.rows - 1) : 0);
    ScrollArea.Root(
      frame,
      {
        id: reading ? "reader" : "conversation",
        label: "Transcript",
        total,
        stickToEnd: !reading,
      },
      (root) => {
        this.scroller = root.api;
        ScrollArea.Viewport(root, rect, (part) => {
          if (reading && rect.columns !== this.readerColumns) {
            const end = Math.max(0, log.rows.length - rect.rows);
            root.api.scrollTo(this.place ? log.position(this.place) : end);
          }
          const offset = root.api.offset();
          if (reading) this.place = log.anchor(offset);
          this.readerColumns = reading ? rect.columns : undefined;
          this.viewRows = part.rect.rows;
          const top = reading
            ? 0
            : Math.max(0, part.rect.rows - log.rows.length);
          const lines = {
            ...part.rect,
            y: part.rect.y + top,
            rows: part.rect.rows - top,
          };
          drawLines(frame, lines, log.rows, offset);
        });
      },
    );
  }

  searchRows(frame: Frame, columns: number): Line[] {
    this.readerColumns = undefined;
    this.log.layout(frame, columns, this.readerLayout);
    return this.log.rows;
  }

  jumpTo(row: number, query: string) {
    this.lastQuery = query;
    this.place = this.log.anchor(row);
  }

  scrollToEnd() {
    this.scroller?.scrollToEnd();
  }

  page(key: Key) {
    return this.scroller?.scroll(key) ?? false;
  }

  hint() {
    const prompts = this.log.promptRows;
    const at = upperBound(prompts, this.offset);
    const view = this.source ? "render" : "source";
    return `{ } prompts ${at}/${prompts.length}   [ ] outputs   / n N find   v ${view}   y copy   ? actions   Esc chat`;
  }

  readerKey(key: Key, frame: Frame): string | undefined {
    if (this.vimScroll(key)) return "";
    if (typed(key, "v")) {
      this.source = !this.source;
      this.readerColumns = undefined;
      return "";
    }
    if (typed(key, "y")) {
      const entry = this.log.entries[this.log.anchor(this.offset).entry];
      if (!entry) return "Nothing to copy";
      frame.copy(entry.body);
      return "Entry copied";
    }
    if (typed(key, "n", "N")) return this.repeatSearch(key.text === "n");
    if (typed(key, "{", "}", "[", "]")) return this.jump(key.text);
    return undefined;
  }

  private get offset() {
    return this.scroller?.offset() ?? 0;
  }

  private get readerLayout() {
    return this.source ? "source" : "reader";
  }

  private scrollTo(row: number) {
    this.scroller?.scrollTo(row);
  }

  private vimScroll(key: Key) {
    if (key.name !== "char" || key.alt) return false;
    const { offset, viewRows } = this;
    const half = Math.max(1, Math.floor(viewRows / 2));
    const to = {
      j: offset + 1,
      k: offset - 1,
      g: 0,
      G: this.log.rows.length - viewRows,
      "ctrl+e": offset + 1,
      "ctrl+y": offset - 1,
      "ctrl+d": offset + half,
      "ctrl+u": offset - half,
      "ctrl+b": offset - viewRows,
    }[key.ctrl ? `ctrl+${key.text}` : key.text];
    if (to === undefined) return false;
    this.scrollTo(to);
    return true;
  }

  private repeatSearch(forward: boolean): string {
    const query = this.lastQuery;
    if (!query) return "No previous search";
    const rows = this.log.rows;
    const count = rows.length;
    for (let step = 1; step <= count; step++) {
      const row = (this.offset + (forward ? step : -step) + count) % count;
      const line = rows[row].map((span) => span.text).join("");
      if (findMatch(line, query) < 0) continue;
      const wrapped = forward ? row <= this.offset : row >= this.offset;
      this.scrollTo(row);
      if (!wrapped) return "";
      return forward
        ? "Search hit BOTTOM, continuing at TOP"
        : "Search hit TOP, continuing at BOTTOM";
    }
    return `Pattern not found: ${query}`;
  }

  private jump(bracket: string): string {
    const prompts = bracket === "{" || bracket === "}";
    const next = bracket === "}" || bracket === "]";
    const rows = prompts ? this.log.promptRows : this.log.outputRows;
    const at = next
      ? upperBound(rows, this.offset)
      : upperBound(rows, this.offset - 1) - 1;
    if (rows[at] === undefined)
      return `No ${next ? "later" : "earlier"} ${prompts ? "prompt" : "tool output"}`;
    this.scrollTo(rows[at]);
    return "";
  }
}
