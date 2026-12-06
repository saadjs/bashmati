import { center, Dialog, Listbox, type Frame, type Rect } from "tui";
import { commandLabel, type Command } from "./composer.ts";

export function drawActions(
  frame: Frame,
  area: Rect,
  commands: Command[],
  pick: (command: Command) => void,
  close: () => void,
) {
  const rect = center(
    area,
    Math.min(52, area.columns),
    Math.min(commands.length + 2, area.rows),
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
            items: commands.map((command) => ({
              value: command.name,
              label: commandLabel(command),
            })),
            onValueChange(name) {
              const command = commands.find((known) => known.name === name);
              if (command) pick(command);
            },
          },
          (list) => Listbox.Content(list, panel.rect),
        ),
      ),
  );
}
