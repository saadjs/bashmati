import { drawBox, text, truncate, wrap, type Frame, type Rect } from "tui";

const BORDER = { fg: 173 };

export function composerRows(draft: string, area: Rect) {
  const lines = wrap(draft, Math.max(1, area.columns - 2)).length;
  return Math.min(area.rows <= 5 ? 1 : 6, Math.max(3, lines + 2));
}

export function composerField(frame: Frame, rect: Rect, title: string) {
  return rect.rows >= 3
    ? drawBox(frame.cells, rect, {
        border: "rounded",
        title,
        style: frame.styles.style(BORDER),
      })
    : rect;
}

export function drawQueued(
  frame: Frame,
  rect: Rect,
  queued: readonly string[],
) {
  const rows = Math.min(rect.rows, queued.length);
  for (let row = 0; row < rows; row++) {
    const line =
      row === rows - 1 && queued.length > rows
        ? `  +${queued.length - row} more`
        : `› ${queued[row].replace(/\s+/g, " ")}`;
    text(
      frame,
      rect.x,
      rect.y + row,
      truncate(line, rect.columns),
      frame.theme.muted,
    );
  }
}
