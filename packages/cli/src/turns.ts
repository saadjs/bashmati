import {
  run,
  type Provider,
  type RunHooks,
  type Session,
} from "@bashmati/core";
import type { ChatDisplay } from "./history.ts";
import { describe } from "./output.ts";

const PAINT_MS = 32;

type ActiveTurn = {
  controller: AbortController;
  activity: string;
  closing: boolean;
};

type TurnOptions<Message> = {
  provider: () => Provider<Message>;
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
  const queued: string[] = [];
  let active: ActiveTurn | undefined;
  let paintTimer: ReturnType<typeof setTimeout> | undefined;

  function repaint() {
    paintTimer ??= setTimeout(() => {
      paintTimer = undefined;
      options.redraw();
    }, PAINT_MS);
  }

  function takeQueued() {
    const all = queued.join("\n\n");
    queued.length = 0;
    return all;
  }

  function hooks(turn: ActiveTurn): RunHooks {
    function streaming<Args extends unknown[]>(
      label: string,
      show: (...args: Args) => void,
    ) {
      return (...args: Args) => {
        turn.activity = label;
        show(...args);
        repaint();
      };
    }

    return {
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
        turn.activity = "Checking";
        options.redraw();
      },
      onCompact() {
        turn.activity = "Compacting";
        options.redraw();
      },
      onPrompt: streaming("Waiting", display.onPrompt),
    };
  }

  async function start(prompt: string) {
    display.onPrompt(prompt);
    options.onStart();
    const controller = new AbortController();
    const turn: ActiveTurn = {
      controller,
      activity: "Waiting",
      closing: false,
    };
    active = turn;
    options.redraw();
    let failed = false;
    try {
      const session = options.session();
      const stop = await run(
        options.provider(),
        session,
        prompt,
        hooks(turn),
        controller.signal,
      );
      if (stop === "refused") options.notice("The model declined to continue.");
      if (stop === "truncated")
        options.notice("The reply hit the output limit and was dropped.");
    } catch (cause) {
      failed = true;
      if (!controller.signal.aborted) options.notice(describe(cause));
      else if (turn.activity === "Checking")
        options.notice("Check cancelled. The reply was kept.");
      else options.notice("Turn cancelled.");
    } finally {
      active = undefined;
      clearTimeout(paintTimer);
      paintTimer = undefined;
      const rest = takeQueued();
      if (rest && failed) options.restore(rest);
      if (turn.closing) options.close();
      else if (rest && !failed) void start(rest);
      else options.redraw();
    }
  }

  return {
    get activity() {
      return active?.activity;
    },
    get queued(): readonly string[] {
      return queued;
    },
    submit(prompt: string) {
      if (active) queued.push(prompt);
      else void start(prompt);
    },
    unqueue: () => queued.pop(),
    cancel: () => active?.controller.abort(),
    quit() {
      if (!active) return options.close();
      active.closing = true;
      active.controller.abort();
    },
  };
}
