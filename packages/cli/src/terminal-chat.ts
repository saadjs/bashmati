import { basename } from "node:path";
import { newSession, type Provider, type Session } from "@bashmati/core";
import {
  center,
  defaultTheme,
  inset,
  matchesShortcut,
  runApp,
  split,
  text,
  type AppOptions,
  type Frame,
  type Key,
  type Rect,
} from "tui";
import { drawActions } from "./actions.ts";
import { composerRows, drawComposer, drawQueued } from "./composer.ts";
import { replay, type ChatDisplay } from "./history.ts";
import { PromptHistory } from "./prompt-history.ts";
import { statusLine } from "./status.ts";
import { transcriptSearch } from "./transcript-search.ts";
import { TranscriptView } from "./transcript-view.ts";
import { createTurns } from "./turns.ts";
import { ignore, mutedLine, typed } from "./ui.ts";

type Mode = "chat" | "reader" | "find";

const CHAT_COLUMNS = 100;

const theme = {
  ...defaultTheme,
  primary: { fg: 6, bold: true },
  border: { fg: 6 },
  code: { fg: 3 },
};

function chatArea(screen: Rect) {
  const padded = inset(screen, [0, screen.columns >= 55 ? 2 : 0]);
  return center(padded, CHAT_COLUMNS, padded.rows);
}

export function chatScreen<Message>(
  provider: Provider<Message>,
  first: Session<Message>,
  redraw: () => void,
  close: () => void,
) {
  let session = first;
  let mode: Mode = "chat";
  let findOrigin: Mode = "chat";
  let palette = false;
  let search: ReturnType<typeof transcriptSearch> | undefined;
  let draft = "";
  let feedback = "";
  let edit: (value: string) => void = ignore;
  const transcript = new TranscriptView();
  const history = new PromptHistory();

  const display: ChatDisplay = {
    onPrompt(value) {
      transcript.log.add("prompt", value);
      history.add(value);
    },
    onText: (value) => transcript.log.add("text", value, true),
    onThinking: (value) => transcript.log.add("thinking", value, true),
    onCommand: (value) => transcript.log.add("command", value),
    onOutput: (value, isError) =>
      transcript.log.add(isError ? "errorOutput" : "output", value),
  };
  replay(provider, session, display);

  const turns = createTurns({
    provider,
    session: () => session,
    display,
    notice: (value) => transcript.log.add("notice", value),
    onStart: () => transcript.scrollToEnd(),
    restore: (queued) => edit(draft ? `${queued}\n\n${draft}` : queued),
    redraw,
    close,
  });

  function toggleReader() {
    mode = mode === "reader" ? "chat" : "reader";
  }

  function find() {
    findOrigin = mode;
    mode = "find";
  }

  function fresh() {
    if (turns.busy) {
      feedback = "Finish or cancel the current turn first";
      return;
    }
    session = newSession<Message>(session.cwd, session.provider);
    transcript.reset();
    history.clear();
    edit("");
    feedback = "";
    mode = "chat";
  }

  function send(value: string) {
    const prompt = value.trim();
    if (!prompt) return;
    if (prompt === "/exit") return turns.quit();
    if (prompt === "/new") return fresh();
    edit("");
    if (prompt === "/help") {
      palette = true;
      return;
    }
    history.unpark();
    feedback = "";
    turns.submit(prompt);
  }

  function action(name: string, frame: Frame) {
    palette = false;
    feedback = "";
    if (name === "reader") toggleReader();
    if (name === "find") find();
    if (name === "new") fresh();
    if (name === "exit") turns.quit();
    if (name === "copy") {
      const entries = transcript.log.entries;
      const last = entries.findLast((entry) => entry.kind === "text");
      if (last) frame.copy(last.body);
      feedback = last ? "Latest reply copied" : "No reply to copy";
    }
  }

  function openSearch(frame: Frame, columns: number) {
    return transcriptSearch(
      transcript.searchRows(frame, columns),
      (row, query) => {
        transcript.jumpTo(row, query);
        mode = "reader";
        search = undefined;
      },
      () => {
        mode = findOrigin;
        search = undefined;
      },
    );
  }

  function status() {
    const { inputTokens, outputTokens } = session.usage;
    return inputTokens || outputTokens
      ? statusLine(provider, session)
      : `${provider.model} ${provider.effort}`;
  }

  function view(frame: Frame) {
    const area = chatArea(frame.rect);
    if (mode === "find") {
      search ??= openSearch(frame, area.columns - 1);
      search.view(frame);
      return;
    }
    const reading = mode === "reader";
    const [head, body, , pending, stats, composer, hints] = split(
      area,
      "rows",
      [
        reading ? 1 : 0,
        -1,
        !reading && area.rows >= 12 ? 1 : 0,
        reading ? 0 : Math.min(turns.queued.length, 3),
        !reading && area.rows >= 7 ? 1 : 0,
        reading ? 0 : composerRows(draft, area),
        area.rows > 3 ? 1 : 0,
      ],
    );
    if (reading) {
      const title = `Transcript  ·  ${session.id}`;
      text(frame, head.x, head.y, title, frame.theme.heading, head);
    } else {
      edit = drawComposer(frame, composer, {
        draft,
        title: turns.busy ? turns.activity : "Message",
        placeholder: turns.busy
          ? "Steer the agent…"
          : "Ask about this workspace…",
        onValueChange(value, details) {
          if (!draft && details.key && typed(details.key, "?")) {
            details.cancel();
            palette = true;
            return;
          }
          draft = value;
          feedback = "";
        },
        onSubmit: send,
      });
      drawQueued(frame, pending, turns.queued);
      mutedLine(frame, stats, status());
    }
    transcript.draw(frame, body, reading);
    if (reading) {
      mutedLine(frame, hints, feedback || transcript.hint());
    } else {
      const place = feedback || basename(session.cwd) || session.cwd;
      mutedLine(frame, hints, place, draft ? "" : "? for actions");
    }
    if (palette) {
      drawActions(
        frame,
        area,
        (name) => action(name, frame),
        () => (palette = false),
      );
    }
  }

  function readerKeys(key: Key, frame: Frame) {
    if (key.name === "escape" || typed(key, "q")) {
      feedback = "";
      toggleReader();
      return true;
    }
    if (typed(key, "/")) {
      find();
      return true;
    }
    const said = transcript.readerKey(key, frame);
    if (said === undefined) return false;
    feedback = said;
    return true;
  }

  function chatKeys(key: Key) {
    if (key.name === "escape" && turns.busy) {
      turns.cancel();
      return true;
    }
    if (matchesShortcut(key, "ctrl+d") && !draft) {
      turns.quit();
      return true;
    }
    if (key.name === "pageup" || key.name === "pagedown") {
      return transcript.page(key);
    }
    const back = key.name === "up" || matchesShortcut(key, "ctrl+p");
    const forward = key.name === "down" || matchesShortcut(key, "ctrl+n");
    const queued = back && !draft ? turns.unqueue() : undefined;
    if (queued !== undefined) {
      edit(queued);
      return true;
    }
    if (back || forward) {
      edit(history.step(back, draft));
      return true;
    }
    return false;
  }

  function keys(key: Key, frame: Frame) {
    if (matchesShortcut(key, "ctrl+c")) {
      turns.quit();
      return true;
    }
    if (mode === "find") return search?.keys(key) ?? false;
    if (matchesShortcut(key, "ctrl+o")) {
      feedback = "";
      toggleReader();
      return true;
    }
    if (matchesShortcut(key, "ctrl+f")) {
      feedback = "";
      find();
      return true;
    }
    if (key.name === "f1" || (mode === "reader" && typed(key, "?"))) {
      palette = true;
      return true;
    }
    return mode === "reader" ? readerKeys(key, frame) : chatKeys(key);
  }

  const options: AppOptions = { view, keys, mouse: true, theme };
  return { options, cancel: turns.cancel };
}

export async function terminalChat<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
) {
  const done = Promise.withResolvers<void>();
  const screen = chatScreen(
    provider,
    session,
    () => app.redraw(),
    done.resolve,
  );
  const app = runApp({
    ...screen.options,
    input: process.stdin,
    output: process.stderr,
  });
  process.once("exit", screen.cancel);
  const tick = setInterval(() => app.redraw(), 1000);
  try {
    await done.promise;
  } finally {
    clearInterval(tick);
    process.off("exit", screen.cancel);
    app.stop();
  }
}
