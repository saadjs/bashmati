#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homeDirectory, newSession } from "@bashmati/core";
import { parseArguments, USAGE } from "./args.ts";
import { chat, runPrompt } from "./chat.ts";
import { describe, fail, signedOut } from "./output.ts";
import { loadProvider, modelNames, providerAuth } from "./provider.ts";
import { chooseSession, printSessions } from "./sessions.ts";

async function main() {
  const { flags, prompt } = parseArguments(process.argv.slice(2));
  const cwd = process.cwd();

  if (flags.help) return console.log(USAGE);

  const config = join(homeDirectory(), "config");
  if (existsSync(config)) process.loadEnvFile(config);

  const authName = flags.login || flags.logout;
  if (authName) {
    const auth = await providerAuth(authName);
    if (flags.login) await auth.login();
    else {
      auth.logout();
      process.stderr.write(signedOut(authName));
    }
    return;
  }

  if (flags.list) return printSessions(cwd);

  const saved = await chooseSession(cwd, flags);
  const { name, provider } = await loadProvider(flags, saved);
  const session = saved ?? newSession(cwd, name);

  if (!prompt) {
    return chat(provider, session, {
      list: modelNames,
      load: (model, effort) =>
        loadProvider({ model, effort, signIn: false }, undefined),
    });
  }
  process.exitCode = (await runPrompt(provider, session, prompt)) ? 0 : 1;
}

try {
  await main();
} catch (cause) {
  fail(describe(cause));
}
