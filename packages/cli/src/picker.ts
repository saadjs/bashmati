import { emitKeypressEvents } from "node:readline";
import { dim, type Key } from "./output.ts";

const ROWS = 10;

export async function pick(lines: string[]): Promise<number | undefined> {
  const height = Math.min(lines.length, ROWS);
  const width = (process.stderr.columns || 80) - 2;
  let index = lines.length - 1;
  let top = lines.length - height;

  const draw = () => {
    top = Math.min(Math.max(top, index - height + 1), index);

    const rows = lines.slice(top, top + height).map((line, row) => {
      const text = line.slice(0, width);

      return top + row === index ? `> \x1b[7m${text}\x1b[0m` : `  ${text}`;
    });

    process.stderr.write(rows.map((row) => `\r\x1b[2K${row}\n`).join(""));
  };

  console.error(dim("ctrl+p/ctrl+n to move, enter to pick, esc to cancel"));
  draw();
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  return new Promise((resolve) => {
    const onKey = (_: unknown, key: Key) => {
      const up = key.name === "up" || (key.ctrl && key.name === "p");
      const down = key.name === "down" || (key.ctrl && key.name === "n");
      const cancel = key.name === "escape" || (key.ctrl && key.name === "c");

      if (key.name === "return" || cancel) {
        process.stdin.off("keypress", onKey);
        process.stderr.write(`\x1b[${height + 1}A\r\x1b[J`);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        resolve(cancel ? undefined : index);

        return;
      }

      if (up || down) {
        index = Math.min(Math.max(index + (up ? -1 : 1), 0), lines.length - 1);
        process.stderr.write(`\x1b[${height}A`);
        draw();
      }
    };

    process.stdin.on("keypress", onKey);
  });
}
