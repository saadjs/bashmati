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
  Textarea,
  type AppOptions,
  type Frame,
  type Key,
  type Rect,
} from "tui";
import { drawActions } from "./actions.ts";
import {
  composerField,
  composerRows,
  drawCommands,
  drawQueued,
  type Command,
} from "./composer.ts";
import { replay, type ChatDisplay } from "./history.ts";
import { signedOut } from "./output.ts";
import { PromptHistory } from "./prompt-history.ts";
import { statusLine } from "./status.ts";
import { transcriptSearch } from "./transcript-search.ts";
import { TranscriptView } from "./transcript-view.ts";
import { createTurns } from "./turns.ts";
import { mutedLine, typed } from "./ui.ts";

const CHAT_COLUMNS = 100;
const BUSY = "Finish or cancel the current turn first";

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
  close: (message?: string) => void,
) {
  let session = first;
  let mode: "chat" | "reader" = "chat";
  let palette = false;
  let search: ReturnType<typeof transcriptSearch> | undefined;
  let draft = "";
  let feedback = "";
  let picked = 0;
  let setComposerValue: ((value: string) => void) | undefined;
  const transcript = new TranscriptView();
  let history = new PromptHistory();

  const display: ChatDisplay = {
    onPrompt(value) {
      transcript.log.add("prompt", value);
      history.add(value);
    },
    onText: (value) => transcript.log.add("text", value),
    onThinking: (value) => transcript.log.add("thinking", value),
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

  function edit(value: string) {
    if (mode === "chat" && !search && setComposerValue) {
      setComposerValue(value);
    } else {
      draft = value;
      feedback = "";
      picked = 0;
    }
  }

  function find(frame: Frame) {
    search = transcriptSearch(
      transcript.searchRows(frame, chatArea(frame.rect).columns - 1),
      (row, query) => {
        transcript.jumpTo(row, query);
        mode = "reader";
        search = undefined;
      },
      () => (search = undefined),
    );
  }

  function busy() {
    if (turns.activity) feedback = BUSY;
    return Boolean(turns.activity);
  }

  function fresh() {
    if (busy()) return;
    session = newSession<Message>(session.cwd, session.provider);
    transcript.reset();
    history = new PromptHistory();
    edit("");
    mode = "chat";
  }

  function logout() {
    if (busy()) return;
    provider.logout?.();
    close(signedOut(session.provider));
  }

  function copy(frame: Frame) {
    const last = transcript.log.entries.findLast(
      (entry) => entry.kind === "text",
    );
    if (last) frame.copy(last.body);
    feedback = last ? "Latest reply copied" : "No reply to copy";
  }

  const commands: Command[] = [
    {
      name: "/compact",
      about: "Replace the context with a summary",
      run: () => busy() || turns.submit("/compact"),
    },
    { name: "/copy", about: "Copy the latest reply", run: copy },
    { name: "/exit", about: "Quit", run: turns.quit },
    { name: "/find", about: "Find in the transcript (Ctrl+F)", run: find },
    { name: "/logout", about: "Sign out and quit", run: logout },
    { name: "/new", about: "Start a new session", run: fresh },
    {
      name: "/transcript",
      about: "Read the full transcript (Ctrl+O)",
      run: toggleReader,
    },
  ].filter(({ name }) => name !== "/logout" || provider.logout);

  const matching = (value: string) =>
    /^\/\S*$/.test(value.trim())
      ? commands.filter(({ name }) => name.startsWith(value.trim()))
      : [];

  function send(value: string, frame: Frame) {
    const command = matching(value)[picked];
    const prompt = value.trim();
    if (!command && !prompt) return;
    edit("");
    if (command) return command.run(frame);
    history.unpark();
    turns.submit(prompt);
  }

  function status() {
    const { inputTokens, outputTokens } = session.usage;
    return inputTokens || outputTokens
      ? statusLine(provider, session)
      : `${provider.model} ${provider.effort}`;
  }

  function view(frame: Frame) {
    const area = chatArea(frame.rect);
    if (search) return search.view(frame);
    const reading = mode === "reader";
    const [head, body, , pending, stats, composer, hints] = split(
      area,
      "rows",
      [
        reading ? 1 : 0,
        -1,
        !reading && area.rows >= 12 ? 1 : 0,
        reading
          ? 0
          : matching(draft).length || Math.min(turns.queued.length, 3),
        !reading && area.rows >= 7 ? 1 : 0,
        reading ? 0 : composerRows(draft, area),
        area.rows > 3 ? 1 : 0,
      ],
    );
    if (reading) {
      const title = `Transcript  ·  ${session.id}`;
      text(frame, head.x, head.y, title, frame.theme.heading, head);
    } else {
      const field = composerField(frame, composer, turns.activity ?? "Message");
      Textarea.Root(
        frame,
        {
          id: "message",
          label: "Message",
          value: draft,
          placeholder: turns.activity
            ? "Steer the agent…"
            : "Ask about this workspace…",
          onValueChange(value, { key, cancel }) {
            if (!draft && key && typed(key, "?")) {
              cancel();
              palette = true;
              return;
            }
            draft = value;
            feedback = "";
            picked = 0;
          },
          onSubmit: (value) => send(value, frame),
        },
        (root) => {
          setComposerValue = root.api.setValue;
          Textarea.Field(root, field);
        },
      );
      const menu = matching(draft);
      if (menu.length) drawCommands(frame, pending, menu, picked);
      else drawQueued(frame, pending, turns.queued);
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
        commands,
        (command) => {
          palette = false;
          feedback = "";
          command.run(frame);
        },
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
      find(frame);
      return true;
    }
    const said = transcript.readerKey(key, frame);
    if (said === undefined) return false;
    feedback = said;
    return true;
  }

  function chatKeys(key: Key) {
    if (key.name === "escape" && turns.activity) {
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
    const menu = matching(draft).length;
    if (menu && (back || forward)) {
      picked = (picked + (back ? menu - 1 : 1)) % menu;
      return true;
    }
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
    if (search) return search.keys(key);
    if (matchesShortcut(key, "ctrl+o")) {
      feedback = "";
      toggleReader();
      return true;
    }
    if (matchesShortcut(key, "ctrl+f")) {
      feedback = "";
      find(frame);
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
  const done = Promise.withResolvers<string | undefined>();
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
  const message = await done.promise.finally(() => {
    clearInterval(tick);
    process.off("exit", screen.cancel);
    app.stop();
  });
  if (message) process.stderr.write(message);
}
