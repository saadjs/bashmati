import { listSessions, loadSession, type Session } from "@bashmati/core";
import { fail } from "./output.ts";
import { select } from "tui/prompt";

type SessionChoice = {
  continue?: boolean;
  resume?: string;
};

function describeSession(cwd: string, id: string): string {
  return `${id}  ${loadSession(cwd, id).title}`;
}

async function pickSession(cwd: string, ids: string[]): Promise<string> {
  if (ids.length === 0) {
    fail("no session to resume in this directory");
  }

  if (!process.stdin.isTTY) {
    fail("pick a session in a terminal, or pass -r <id>");
  }

  const selected = await select({
    message:
      "Resume session (ctrl+p/ctrl+n to move, enter to pick, esc to cancel)",
    items: ids.map((id) => ({ value: id, label: describeSession(cwd, id) })),
    defaultValue: ids.at(-1),
    visible: 10,
    input: process.stdin,
    output: process.stderr,
  });

  if (selected === null) {
    fail("no session picked");
  }

  return selected;
}

function matchSession(ids: string[], part: string): string {
  const matches = ids.filter((id) => id.includes(part));
  const [match] = matches;

  if (match === undefined || matches.length > 1) {
    fail(
      `${matches.length} sessions match "${part}" in this directory; see --list`,
    );
  }

  return match;
}

async function chooseSessionId(
  cwd: string,
  choice: SessionChoice,
): Promise<string | undefined> {
  const ids = listSessions(cwd);

  if (choice.resume === "") {
    return pickSession(cwd, ids);
  }

  if (choice.resume !== undefined) {
    return matchSession(ids, choice.resume);
  }

  if (choice.continue) {
    return ids.at(-1) ?? fail("no session to continue in this directory");
  }

  return undefined;
}

export async function chooseSession<Message>(
  cwd: string,
  choice: SessionChoice,
): Promise<Session<Message> | undefined> {
  const id = await chooseSessionId(cwd, choice);

  return id === undefined ? undefined : loadSession<Message>(cwd, id);
}

export function printSessions(cwd: string) {
  for (const id of listSessions(cwd)) {
    console.log(describeSession(cwd, id));
  }
}
