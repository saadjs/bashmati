import { parseArgs } from "node:util";

export const USAGE = `usage: bashmati [options] [prompt]

  -c, --continue        continue the last used session in this directory
  -r, --resume [id]     continue a session by unique id part, or pick one
  -l, --list            list this directory's sessions
  -m, --model <spec>    opus|fable|sonnet|haiku|astra|sol|terra|luna, a known model id,
                        or provider/model for any other id ($BASHMATI_MODEL, astra)
  -e, --effort <level>  low|medium|high|xhigh|max, or none (OpenAI terra and luna)
                        $BASHMATI_EFFORT; default: medium, or high for OpenAI except astra
                        defaults can also live in ~/.bashmati/config
      --login <name>    sign in to a provider (openai: Sign in with ChatGPT)
      --logout <name>   sign out of a provider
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
      login: { type: "string" },
      logout: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });

  return { flags, prompt: positionals.join(" ").trim() };
}
