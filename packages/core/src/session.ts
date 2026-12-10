import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, join, parse } from "node:path";
import { z } from "zod";
import { homeDirectory } from "./storage.ts";
import type { TokenUsage } from "./types.ts";

const usageSchema = z.object({
  inputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number().nullable(),
  contextTokens: z.number(),
  cache: z
    .object({ expiresAt: z.number(), rewarmUsd: z.number().optional() })
    .nullable(),
});

type SessionUsage = z.infer<typeof usageSchema>;

export function recordUsage(
  total: SessionUsage,
  turn: TokenUsage,
  sentAt: number,
) {
  if (turn.cacheTtlMs && turn.cacheReadTokens + turn.cacheWriteTokens) {
    total.cache = {
      expiresAt: sentAt + turn.cacheTtlMs,
      rewarmUsd: turn.cacheRewarmUsd,
    };
  }

  total.contextTokens = turn.inputTokens + turn.outputTokens;
  total.inputTokens += turn.inputTokens;
  total.cacheReadTokens += turn.cacheReadTokens;
  total.cacheWriteTokens += turn.cacheWriteTokens;
  total.outputTokens += turn.outputTokens;
  total.costUsd =
    total.costUsd === null || turn.costUsd === null
      ? null
      : total.costUsd + turn.costUsd;
}

function sessionSchema<Message>() {
  return z.object({
    id: z.string(),
    provider: z.string(),
    model: z.string(),
    effort: z.string(),
    cwd: z.string(),
    title: z.string(),
    messages: z.array(z.custom<Message>()),
    start: z.number(),
    usage: usageSchema,
  });
}

export type Session<Message> = z.infer<
  ReturnType<typeof sessionSchema<Message>>
>;

function sessionDirectory(cwd: string): string {
  const name = cwd.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  return join(homeDirectory(), "sessions", name || "root");
}

function sessionFile(cwd: string, id: string): string {
  return join(sessionDirectory(cwd), `${id}.jsonl`);
}

export function newSession<Message>(
  cwd: string,
  provider: string,
): Session<Message> {
  const digits = new Date().toISOString().replace(/\D/g, "");

  return {
    id: `${digits.slice(0, 8)}-${digits.slice(8, 14)}-${randomBytes(2).toString("hex")}`,
    provider,
    model: "",
    effort: "",
    cwd,
    title: "",
    messages: [],
    start: 0,
    usage: {
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      contextTokens: 0,
      cache: null,
    },
  };
}

const saved = new WeakMap<object, number>();

export function saveSession<Message>(session: Session<Message>): void {
  const file = sessionFile(session.cwd, session.id);
  const messages = session.messages.slice(saved.get(session) ?? 0);

  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify({ ...session, messages })}\n`, {
    mode: 0o600,
  });
  saved.set(session, session.messages.length);
}

export function loadSession<Message>(
  cwd: string,
  id: string,
): Session<Message> {
  const session = readFileSync(sessionFile(cwd, id), "utf8")
    .trim()
    .split("\n")
    .map((line) => sessionSchema<Message>().parse(JSON.parse(line)))
    .reduce((all, line) => ({
      ...line,
      messages: all.messages.concat(line.messages),
    }));

  saved.set(session, session.messages.length);
  return session;
}

export function sessionTitle(cwd: string, id: string): string {
  const [first] = readFileSync(sessionFile(cwd, id), "utf8").split("\n", 1);

  return sessionSchema().parse(JSON.parse(first)).title;
}

export function listSessions(cwd: string): string[] {
  const directory = sessionDirectory(cwd);

  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory)
    .flatMap((file) => {
      const { name, ext } = parse(file);

      return ext === ".jsonl"
        ? [{ name, usedAt: statSync(join(directory, file)).mtimeMs }]
        : [];
    })
    .toSorted((a, b) => a.usedAt - b.usedAt)
    .map((session) => session.name);
}
