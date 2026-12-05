import { existsSync } from "node:fs";
import { join } from "node:path";
import { runBash } from "./bash.ts";
import { homeDirectory } from "./session.ts";

const TIMEOUT_S = 600;
const BLOCK = 2;

type HookOptions = {
  cwd: string;
  signal?: AbortSignal;
  onStart?: () => void;
  onProblem?: (text: string) => void;
};

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export async function runHooks(
  name: string,
  args: string[],
  { cwd, signal, onStart, onProblem }: HookOptions,
): Promise<string | undefined> {
  const directories = new Set([
    join(homeDirectory(), "hooks"),
    join(cwd, ".bashmati", "hooks"),
  ]);
  const files = [...directories]
    .map((directory) => join(directory, name))
    .filter((file) => existsSync(file));
  if (!files.length) return undefined;

  onStart?.();
  const results = await Promise.all(
    files.map((file) =>
      runBash(
        { command: [file, ...args].map(quote).join(" "), timeout_s: TIMEOUT_S },
        cwd,
        signal,
      ),
    ),
  );
  signal?.throwIfAborted();

  results.forEach(({ output, code }, i) => {
    if (code !== 0 && code !== BLOCK)
      onProblem?.(`${name} hook ${files[i]} failed:\n${output}`);
  });
  const blocked = results.filter(({ code }) => code === BLOCK);
  return blocked.map(({ output }) => output).join("\n\n") || undefined;
}
