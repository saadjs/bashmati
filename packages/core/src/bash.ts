import { spawn, type ChildProcess } from "node:child_process";
import { z } from "zod";
import type { ToolSpec } from "./types.ts";

const KEPT_CHARACTERS = 20_000;

export const bashInput = z.object({
  command: z.string().min(1),
  timeout_s: z.number().positive(),
});

type BashInput = z.infer<typeof bashInput>;

type BashOutput = {
  output: string;
  isError: boolean;
  code: number | null;
};

export const bashTool: ToolSpec = {
  name: "bash",
  description:
    "Run a command with `bash -c`. Calls made in the same turn run concurrently.",
  parameters: z.toJSONSchema(bashInput),
};

function createCapture() {
  let head = "";
  let tail = "";
  let length = 0;

  return {
    add(chunk: string) {
      const room = KEPT_CHARACTERS - head.length;

      length += chunk.length;
      head += chunk.slice(0, room);
      tail = (tail + chunk.slice(room)).slice(-KEPT_CHARACTERS);
    },

    text() {
      const dropped = length - head.length - tail.length;

      if (dropped === 0) {
        return head + tail;
      }

      return `${head}\n…[${dropped} characters truncated]…\n${tail}`;
    },
  };
}

function killProcessGroup(child: ChildProcess) {
  if (child.pid === undefined) {
    return;
  }

  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function runBash(
  { command, timeout_s }: BashInput,
  cwd: string,
  abort?: AbortSignal,
): Promise<BashOutput> {
  abort?.throwIfAborted();
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", command], {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      killProcessGroup(child);
    };
    abort?.addEventListener("abort", cancel, { once: true });
    const capture = createCapture();
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child);
    }, timeout_s * 1000);

    child.stdout.setEncoding("utf8").on("data", capture.add);
    child.stderr.setEncoding("utf8").on("data", capture.add);

    child.on("error", (cause) => {
      abort?.removeEventListener("abort", cancel);
      clearTimeout(timer);
      resolve({
        output: `could not start bash: ${cause.message}`,
        isError: true,
        code: null,
      });
    });

    child.on("close", (code, signal) => {
      abort?.removeEventListener("abort", cancel);
      clearTimeout(timer);

      let note = "";

      if (timedOut) {
        note = `\n[killed after ${timeout_s}s timeout]`;
      } else if (cancelled) {
        note = "\n[cancelled]";
      } else if (code !== 0) {
        note = `\n[exit code ${code ?? signal}]`;
      }

      resolve({
        output: `${capture.text()}${note}`.trim() || "(no output)",
        isError: timedOut || code !== 0,
        code,
      });
    });
  });
}
