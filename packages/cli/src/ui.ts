import { text, truncate, type Frame, type Key, type Rect } from "tui";

export function ignore() {}

export function typed(key: Key, ...chars: string[]) {
  return (
    key.name === "char" && !key.ctrl && !key.alt && chars.includes(key.text)
  );
}

export function mutedLine(frame: Frame, rect: Rect, left: string, right = "") {
  if (!rect.rows) return;
  const room = rect.columns - (right ? right.length + 3 : 0);
  text(frame, rect.x, rect.y, truncate(left, room), frame.theme.muted);
  if (right) {
    const x = rect.x + rect.columns - right.length;
    text(frame, x, rect.y, right, frame.theme.muted);
  }
}
