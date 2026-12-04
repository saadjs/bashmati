#!/usr/bin/env node
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  listSessions,
  loadSession,
  newSession,
  run,
  type Provider,
  type ProviderFactory,
  type Session,
} from "@bashmati/core";

const DEFAULT_PROVIDER = "anthropic";
const PREVIEW_LINES = 5;

const USAGE = `usage: bashmati [options] [prompt]

With a prompt, runs it and exits. Without one, starts an interactive chat.

  -c, --continue        continue the latest session in this directory
  -r, --resume <id>     continue a specific session (any unique part of its id)
  -l, --list            list this directory's sessions
  -m, --model <spec>    provider/model, or just a model id
                        (default: $BASHMATI_MODEL, else anthropic's default)
  -e, --effort <level>  thinking level, passed to the provider
                        (default: $BASHMATI_EFFORT, else the provider's)
  -h, --help

A continued session keeps its model and effort unless a flag changes them.`;

type SessionChoice = {
  continue?: boolean;
  resume?: string;
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function dim(text: string): string {
  return process.stderr.isTTY ? `\x1b[2m${text}\x1b[0m` : text;
}

function parseModelSpec(spec: string) {
  const slash = spec.indexOf("/");

  if (slash === -1) {
    return { provider: "", model: spec };
  }

  return { provider: spec.slice(0, slash), model: spec.slice(slash + 1) };
}

async function importProvider<Message>(
  name: string,
): Promise<ProviderFactory<Message>> {
  try {
    const module: { default: ProviderFactory<Message> } = await import(
      `@bashmati/provider-${name}`
    );

    return module.default;
  } catch (cause) {
    fail(`could not load provider "${name}": ${describe(cause)}`);
  }
}

function findSessionId(cwd: string, choice: SessionChoice): string | undefined {
  const ids = listSessions(cwd);
  const { resume } = choice;

  if (resume !== undefined) {
    const matches = ids.filter((id) => id.includes(resume));
    const [match] = matches;

    if (match === undefined || matches.length > 1) {
      fail(
        `${matches.length} sessions match "${resume}" in this directory; see --list`,
      );
    }

    return match;
  }

  if (choice.continue) {
    return ids.at(-1) ?? fail("no session to continue in this directory");
  }

  return undefined;
}

function printSessions(cwd: string) {
  for (const id of listSessions(cwd)) {
    console.log(`${id}  ${loadSession(cwd, id).title}`);
  }
}

function printOutput(output: string) {
  const lines = output.split(/\r?\n/);
  const hidden = lines.length - PREVIEW_LINES;

  for (const line of lines.slice(0, PREVIEW_LINES)) {
    console.error(dim(`  ${line}`));
  }

  if (hidden > 0) {
    console.error(dim(`  … ${hidden} more ${hidden === 1 ? "line" : "lines"}`));
  }
}

const tokens = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function statusLine<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
) {
  const { usage } = session;
  const window = provider.contextWindow;

  const percent = window
    ? `${Number(((100 * usage.contextTokens) / window).toFixed(1))}%`
    : "—%";

  const limit = window ? tokens.format(window) : "—";

  const cost =
    usage.costUsd === null ? "cost —" : `$${usage.costUsd.toFixed(4)}`;

  return `${provider.model} ${provider.effort} · ${percent} ${tokens.format(usage.contextTokens)}/${limit} · in ${tokens.format(usage.inputTokens)} · out ${tokens.format(usage.outputTokens)} · ${cost}`;
}

async function runPrompt<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  prompt: string,
): Promise<boolean> {
  try {
    const stop = await run(provider, session, prompt, {
      onText: (delta) => process.stdout.write(delta),
      onCommand: (command) => console.error(dim(`\n$ ${command}`)),
      onOutput: printOutput,
    });

    process.stdout.write("\n");

    if (stop === "refused") {
      console.error("[the model declined to continue]");
    }

    if (stop === "truncated") {
      console.error("[the reply hit the output limit and was dropped]");
    }

    return stop === "done";
  } catch (cause) {
    console.error(`\n[error] ${describe(cause)}`);

    return false;
  }
}

async function chat<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
) {
  console.error(
    dim(
      `${session.provider}/${provider.model} · ${provider.effort} · session ${session.id}`,
    ),
  );

  const lines = createInterface({
    input: process.stdin,
    output: process.stderr,
    prompt: "> ",
  });

  let open = true;

  lines.on("close", () => {
    open = false;
  });

  const ask = () => {
    console.error(dim(`\n${statusLine(provider, session)}`));
    lines.prompt();
  };

  ask();

  for await (const line of lines) {
    const prompt = line.trim();

    if (prompt) {
      await runPrompt(provider, session, prompt);
    }

    if (open) {
      ask();
    }
  }
}

async function main<Message>() {
  const { values: flags, positionals } = parseArgs({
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

  const cwd = process.cwd();

  if (flags.help) {
    console.log(USAGE);

    return;
  }

  if (flags.list) {
    printSessions(cwd);

    return;
  }

  const savedId = findSessionId(cwd, flags);
  const saved =
    savedId === undefined ? undefined : loadSession<Message>(cwd, savedId);

  const environment = saved ? {} : process.env;
  const spec = parseModelSpec(flags.model ?? environment.BASHMATI_MODEL ?? "");
  const providerName = spec.provider || saved?.provider || DEFAULT_PROVIDER;

  if (saved && saved.provider !== providerName) {
    fail(
      `session ${saved.id} belongs to provider "${saved.provider}", not "${providerName}"`,
    );
  }

  const createProvider = await importProvider<Message>(providerName);

  const provider = createProvider({
    model: spec.model || saved?.model,
    effort: flags.effort ?? saved?.effort ?? environment.BASHMATI_EFFORT,
  });

  const session = saved ?? newSession<Message>(cwd, providerName);

  session.model = provider.model;
  session.effort = provider.effort;

  const prompt = positionals.join(" ").trim();

  if (prompt) {
    const finished = await runPrompt(provider, session, prompt);

    process.exitCode = finished ? 0 : 1;

    return;
  }

  await chat(provider, session);
}

try {
  await main();
} catch (cause) {
  fail(describe(cause));
}
