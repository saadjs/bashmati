import {
  drawBox,
  Textarea,
  text,
  truncate,
  wrap,
  type Frame,
  type Rect,
  type TextareaProps,
} from "tui";
import { ignore } from "./ui.ts";

const BORDER = { fg: 173 };

export function composerRows(draft: string, area: Rect) {
  const lines = wrap(draft, Math.max(1, area.columns - 2)).length;
  return Math.min(area.rows <= 5 ? 1 : 6, Math.max(3, lines + 2));
}

type ComposerProps = {
  draft: string;
  title: string;
  placeholder: string;
  onValueChange: NonNullable<TextareaProps["onValueChange"]>;
  onSubmit: (value: string) => void;
};

export function drawComposer(
  frame: Frame,
  rect: Rect,
  props: ComposerProps,
): (value: string) => void {
  const field =
    rect.rows >= 3
      ? drawBox(frame.cells, rect, {
          border: "rounded",
          title: props.title,
          style: frame.styles.style(BORDER),
        })
      : rect;
  let setValue: (value: string) => void = ignore;
  Textarea.Root(
    frame,
    {
      id: "message",
      label: "Message",
      value: props.draft,
      placeholder: props.placeholder,
      onValueChange: props.onValueChange,
      onSubmit: props.onSubmit,
    },
    (root) => {
      setValue = root.api.setValue;
      Textarea.Field(root, field);
    },
  );
  return setValue;
}

export function drawQueued(
  frame: Frame,
  rect: Rect,
  queued: readonly string[],
) {
  const lines = queued.map((note) => `› ${note.replace(/\s+/g, " ")}`);
  if (lines.length > rect.rows) {
    const more = `  +${queued.length - rect.rows + 1} more`;
    lines.splice(rect.rows - 1, Infinity, more);
  }
  lines.slice(0, rect.rows).forEach((line, row) => {
    const shown = truncate(line, rect.columns);
    text(frame, rect.x, rect.y + row, shown, frame.theme.muted);
  });
}
