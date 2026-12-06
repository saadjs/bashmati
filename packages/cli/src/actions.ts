import { center, Dialog, Listbox, type Frame, type Rect } from "tui";

const actions = [
  { value: "reader", label: "Full transcript             Ctrl+O" },
  { value: "find", label: "Find in transcript          Ctrl+F" },
  { value: "copy", label: "Copy latest reply" },
  { value: "new", label: "New session                 /new" },
  { value: "compact", label: "Compact context             /compact" },
  { value: "exit", label: "Exit                        /exit" },
];

export function drawActions(
  frame: Frame,
  area: Rect,
  canLogout: boolean,
  pick: (action: string) => void,
  close: () => void,
) {
  const items = canLogout
    ? [
        ...actions,
        { value: "logout", label: "Sign out                    /logout" },
      ]
    : actions;
  const rect = center(
    area,
    Math.min(48, area.columns),
    Math.min(items.length + 2, area.rows),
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
            items,
            onValueChange: pick,
          },
          (list) => Listbox.Content(list, panel.rect),
        ),
      ),
  );
}
