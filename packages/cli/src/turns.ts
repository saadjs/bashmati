import {
  run,
  type Provider,
  type RunHooks,
  type Session,
} from "@bashmati/core";
import type { ChatDisplay } from "./history.ts";
import { describe } from "./output.ts";

const PAINT_MS = 32;

type TurnOptions<Message> = {
  provider: Provider<Message>;
  session: () => Session<Message>;
  display: ChatDisplay;
  notice: (text: string) => void;
  onStart: () => void;
  restore: (queued: string) => void;
  redraw: () => void;
  close: () => void;
};

export function createTurns<Message>(options: TurnOptions<Message>) {
  const { display } = options;
  let active: AbortController | undefined;
  let queued: string[] = [];
  let closing = false;
  let activity = "";
  let paintTimer: ReturnType<typeof setTimeout> | undefined;

  function repaint() {
    paintTimer ??= setTimeout(() => {
      paintTimer = undefined;
      options.redraw();
    }, PAINT_MS);
  }

  function takeQueued() {
    const all = queued.join("\n\n");
    queued = [];
    return all;
  }

  function streaming<Args extends unknown[]>(
    label: string,
    show: (...args: Args) => void,
  ) {
    return (...args: Args) => {
      activity = label;
      show(...args);
      repaint();
    };
  }

  const hooks: RunHooks = {
    onText: streaming("Writing", display.onText),
    onThinking: streaming("Thinking", display.onThinking),
    onCommand: streaming("Running bash", display.onCommand),
    onOutput: streaming("Waiting", display.onOutput),
    steer() {
      const note = takeQueued();
      if (!note) return [];
      display.onPrompt(note);
      repaint();
      return [note];
    },
    onNotice(text) {
      options.notice(text);
      repaint();
    },
    skipStopCheck: () => queued.length > 0,
    onCheck() {
      activity = "Checking";
      options.redraw();
    },
    onStopFeedback(message) {
      activity = "Waiting";
      display.onPrompt(message);
      repaint();
    },
  };

  async function start(prompt: string) {
    display.onPrompt(prompt);
    options.onStart();
    activity = "Waiting";
    const controller = new AbortController();
    active = controller;
    options.redraw();
    let failed = false;
    try {
      const session = options.session();
      const stop = await run(
        options.provider,
        session,
        prompt,
        hooks,
        controller.signal,
      );
      if (stop === "refused") options.notice("The model declined to continue.");
      if (stop === "truncated")
        options.notice("The reply hit the output limit and was dropped.");
    } catch (cause) {
      failed = true;
      if (!controller.signal.aborted) options.notice(describe(cause));
      else if (activity === "Checking")
        options.notice("Check cancelled. The reply was kept.");
      else options.notice("Turn cancelled.");
    } finally {
      active = undefined;
      clearTimeout(paintTimer);
      paintTimer = undefined;
      const rest = takeQueued();
      if (rest && failed) options.restore(rest);
      if (closing) options.close();
      else if (rest && !failed) void start(rest);
      else options.redraw();
    }
  }

  return {
    get busy() {
      return active !== undefined;
    },
    get activity() {
      return activity;
    },
    get queued(): readonly string[] {
      return queued;
    },
    submit(prompt: string) {
      if (active) queued.push(prompt);
      else void start(prompt);
    },
    unqueue: () => queued.pop(),
    cancel: () => active?.abort(),
    quit() {
      closing = true;
      if (active) active.abort();
      else options.close();
    },
  };
}
