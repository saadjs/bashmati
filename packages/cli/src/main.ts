#!/usr/bin/env node
import { spawnSync } from "node:child_process";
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

A continued session keeps its model and effort unless a flag changes them.
In chat, ctrl+o opens the whole chat, nothing collapsed, in less.`;

type Entry = {
  kind: "text" | "note" | "thinking" | "output";
  text: string;
};

const transcript: Entry[] = [];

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

function render({ kind, text }: Entry, full = false): string {
  if (kind === "thinking") {
    return dim(full ? text : "Thinking...");
  }

  if (kind === "output") {
    const lines = text.split(/\r?\n/);
    const shown = full ? lines : lines.slice(0, PREVIEW_LINES);
    const hidden = lines.length - shown.length;

    if (hidden > 0) {
      shown.push(`… ${hidden} more ${hidden === 1 ? "line" : "lines"}`);
    }

    return dim(shown.map((line) => `  ${line}\n`).join(""));
  }

  return text;
}

function print(kind: Entry["kind"], text: string) {
  const last = transcript.at(-1);

  if (kind === "thinking" && last?.kind === "thinking") {
    last.text += text;

    return;
  }

  const entry = { kind, text: last?.kind === "thinking" ? `\n${text}` : text };

  transcript.push(entry);
  (kind === "text" ? process.stdout : process.stderr).write(render(entry));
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
      onText: (delta) => print("text", delta),
      onThinking: (delta) => print("thinking", delta),
      onCommand: (command) => print("note", dim(`\n$ ${command}\n`)),
      onOutput: (output) => print("output", output),
    });

    print("text", "\n");

    if (stop === "refused") {
      print("note", "[the model declined to continue]\n");
    }

    if (stop === "truncated") {
      print("note", "[the reply hit the output limit and was dropped]\n");
    }

    return stop === "done";
  } catch (cause) {
    print("note", `\n[error] ${describe(cause)}\n`);

    return false;
  }
}

async function chat<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
) {
  print(
    "note",
    dim(
      `${session.provider}/${provider.model} · ${provider.effort} · session ${session.id}\n`,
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

  process.stdin.on("keypress", (_, key: { ctrl?: boolean; name?: string }) => {
    if (key.ctrl && key.name === "o") {
      spawnSync("less", ["-R", "+G"], {
        input: transcript.map((entry) => render(entry, true)).join(""),
        stdio: ["pipe", "inherit", "inherit"],
      });
      lines.prompt(true);
    }
  });

  const ask = () => {
    print("note", dim(`\n${statusLine(provider, session)}\n`));
    lines.prompt();
  };

  ask();

  for await (const line of lines) {
    const prompt = line.trim();

    transcript.push({ kind: "note", text: `> ${line}\n` });

    if (prompt) {
      lines.pause();
      await runPrompt(provider, session, prompt);
      lines.resume();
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
