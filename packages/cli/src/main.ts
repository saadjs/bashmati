#!/usr/bin/env node
import { newSession } from "@bashmati/core";
import { parseArguments, USAGE } from "./args.ts";
import { chat, runPrompt } from "./chat.ts";
import { describe, fail } from "./output.ts";
import { loadProvider } from "./provider.ts";
import { chooseSession, printSessions } from "./sessions.ts";

async function main<Message>() {
  const { flags, prompt } = parseArguments(process.argv.slice(2));
  const cwd = process.cwd();

  if (flags.help) {
    console.log(USAGE);

    return;
  }

  if (flags.list) {
    printSessions(cwd);

    return;
  }

  const saved = await chooseSession<Message>(cwd, flags);
  const { name, provider } = await loadProvider<Message>(flags, saved);
  const session = saved ?? newSession<Message>(cwd, name);

  if (prompt) {
    process.exitCode = (await runPrompt(provider, session, prompt)) ? 0 : 1;

    return;
  }

  await chat(provider, session);
}

try {
  await main();
} catch (cause) {
  fail(describe(cause));
}
