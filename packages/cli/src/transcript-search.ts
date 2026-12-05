import {
  createFilter,
  drawMatches,
  Input,
  text,
  type Frame,
  type Key,
  type Line,
  split,
} from "tui";

// A stable snapshot keeps results in place if a response arrives while the reader is searching.
export function transcriptSearch(
  rows: Line[],
  jump: (row: number) => void,
  close: () => void,
) {
  const lines = rows.map((row) => row.map((span) => span.text).join(""));
  const filter = createFilter();
  let query = "";
  let selected = 0;
  let page = 1;

  return {
    view(frame: Frame) {
      const [heading, field, results, hint] = split(
        frame.rect,
        "rows",
        [1, 1, -1, 1],
      );
      filter.update(lines, query, 3);
      if (!filter.done) frame.animate();
      text(
        frame,
        heading.x,
        heading.y,
        `Find in transcript   ·   ${filter.count} ${filter.count === 1 ? "match" : "matches"}`,
        frame.theme.primary,
      );
      Input.Root(
        frame,
        {
          id: "find",
          label: "Find in transcript",
          value: query,
          placeholder: "Search prompts, replies and tool output…",
          onValueChange(value) {
            query = value;
            selected = 0;
          },
          onSubmit() {
            if (filter.count) jump(filter.at(selected));
          },
        },
        (root) => Input.Field(root, field),
      );
      page = Math.max(1, results.rows);
      const first = Math.max(0, selected - page + 1);
      for (let i = first; i < Math.min(first + page, filter.count); i++) {
        const line = filter.at(i);
        const y = results.y + i - first;
        const x = text(
          frame,
          results.x,
          y,
          `${i === selected ? "›" : " "} ${line + 1}  `,
          frame.theme.muted,
        );
        drawMatches(
          frame,
          x,
          y,
          lines[line],
          query,
          i === selected ? frame.theme.selected : 0,
          results,
        );
      }
      text(
        frame,
        hint.x,
        hint.y,
        "↑ ↓ select   Enter jump   Esc back",
        frame.theme.muted,
      );
    },
    keys(key: Key) {
      if (key.name === "escape") {
        close();
        return true;
      }
      switch (key.name) {
        case "up":
          selected--;
          break;
        case "down":
          selected++;
          break;
        case "pageup":
          selected -= page;
          break;
        case "pagedown":
          selected += page;
          break;
        default:
          return false;
      }
      selected = Math.max(0, Math.min(filter.count - 1, selected));
      return true;
    },
  };
}
