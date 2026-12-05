import { parseArgs } from "node:util";

export const USAGE = `usage: bashmati [options] [prompt]

  -c, --continue        continue the latest session in this directory
  -r, --resume [id]     continue a session by unique id part, or pick one
  -l, --list            list this directory's sessions
  -m, --model <spec>    provider/model, model id, or opus|fable|sonnet|haiku
                        ($BASHMATI_MODEL, opus)
  -e, --effort <level>  low|medium|high|xhigh|max ($BASHMATI_EFFORT, medium)
  -h, --help`;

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
