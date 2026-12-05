import { parseArgs } from "node:util";

export const USAGE = `usage: bashmati [options] [prompt]

With a prompt, runs it and exits. Without one, starts an interactive chat.

  -c, --continue        continue the latest session in this directory
  -r, --resume [id]     continue a specific session (any unique part of its id),
                        or pick one with ctrl+p/ctrl+n when no id is given
  -l, --list            list this directory's sessions
  -m, --model <spec>    provider/model, or just a model id or alias
                        (anthropic: opus, fable, sonnet, haiku)
                        (default: $BASHMATI_MODEL, else anthropic's default)
  -e, --effort <level>  thinking level, passed to the provider
                        (default: $BASHMATI_EFFORT, else the provider's)
  -h, --help

A continued session keeps its model and effort unless a flag changes them,
and in chat shows its history first.
In chat, Ctrl+O opens the full transcript. Use { and } to jump between
prompts, [ and ] for tool outputs, / to find, and Esc to return to your draft.
F1 shows actions, /new starts a session with the same model, and /exit quits.`;

function allowBareResume(args: string[]): string[] {
  const resume = args.findIndex((arg) => arg === "-r" || arg === "--resume");

  if (resume === -1 || !(args[resume + 1] ?? "-").startsWith("-")) {
    return args;
  }

  return args.toSpliced(resume + 1, 0, "");
}

export function parseArguments(argv: string[]) {
  const { values: flags, positionals } = parseArgs({
    args: allowBareResume(argv),
    allowPositionals: true,
    options: {
      continue: { type: "boolean", short: "c" },
      resume: { type: "string", short: "r" },
      list: { type: "boolean", short: "l" },
      model: { type: "string", short: "m" },
      effort: { type: "string", short: "e" },
      help: { type: "boolean", short: "h" },
    },
  });

  return { flags, prompt: positionals.join(" ").trim() };
}
