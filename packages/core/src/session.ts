import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, parse } from "node:path";
import { z } from "zod";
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

export type Session<Message> = {
  id: string;
  provider: string;
  model: string;
  effort: string;
  cwd: string;
  title: string;
  messages: Message[];
  usage: SessionUsage;
};

function sessionSchema<Message>() {
  return z.object({
    id: z.string(),
    provider: z.string(),
    model: z.string(),
    effort: z.string(),
    cwd: z.string(),
    title: z.string(),
    messages: z.array(z.custom<Message>()),
    usage: usageSchema,
  });
}

export function homeDirectory(): string {
  return process.env.BASHMATI_HOME ?? join(homedir(), ".bashmati");
}

function sessionDirectory(cwd: string): string {
  const name = cwd.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  return join(homeDirectory(), "sessions", name || "root");
}

function sessionFile(cwd: string, id: string): string {
  return join(sessionDirectory(cwd), `${id}.json`);
}

export function newSession<Message>(
  cwd: string,
  provider: string,
): Session<Message> {
  const digits = new Date().toISOString().replace(/\D/g, "");
  const date = digits.slice(0, 8);
  const time = digits.slice(8, 14);
  const suffix = randomBytes(2).toString("hex");

  return {
    id: `${date}-${time}-${suffix}`,
    provider,
    model: "",
    effort: "",
    cwd,
    title: "",
    messages: [],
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

export function saveSession<Message>(session: Session<Message>): void {
  const file = sessionFile(session.cwd, session.id);
  const temporary = `${file}.tmp`;

  mkdirSync(sessionDirectory(session.cwd), { recursive: true });
  writeFileSync(temporary, JSON.stringify(session, null, 2), { mode: 0o600 });
  renameSync(temporary, file);
}

export function loadSession<Message>(
  cwd: string,
  id: string,
): Session<Message> {
  const json = readFileSync(sessionFile(cwd, id), "utf8");

  return sessionSchema<Message>().parse(JSON.parse(json));
}

export function listSessions(cwd: string): string[] {
  const directory = sessionDirectory(cwd);

  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory)
    .flatMap((file) => {
      const { name, ext } = parse(file);

      return ext === ".json" ? [name] : [];
    })
    .toSorted();
}
