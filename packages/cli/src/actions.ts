import { center, Dialog, Listbox, type Frame, type Rect } from "tui";

const ACTIONS = [
  { value: "reader", label: "Full transcript             Ctrl+O" },
  { value: "find", label: "Find in transcript          Ctrl+F" },
  { value: "copy", label: "Copy latest reply" },
  { value: "new", label: "New session                 /new" },
  { value: "exit", label: "Exit                        /exit" },
];

export function drawActions(
  frame: Frame,
  area: Rect,
  pick: (action: string) => void,
  close: () => void,
) {
  const rect = center(
    area,
    Math.min(48, area.columns),
    Math.min(ACTIONS.length + 2, area.rows),
  );
  Dialog.Root(
    frame,
    {
      id: "actions",
      title: "Actions",
      open: true,
      onOpenChange(open) {
        if (!open) close();
      },
    },
    (dialog) =>
      Dialog.Content(dialog, rect, (panel) =>
        Listbox.Root(
          frame,
          {
            id: "action",
            label: "Action",
            items: ACTIONS,
            onValueChange: pick,
          },
          (list) => Listbox.Content(list, panel.rect),
        ),
      ),
  );
}
