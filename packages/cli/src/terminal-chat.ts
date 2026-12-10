import { basename } from "node:path";
import { newSession, type Provider, type Session } from "@bashmati/core";
import {
  center,
  createKeymap,
  defaultTheme,
  drawHelp,
  inset,
  runApp,
  split,
  text,
  Textarea,
  type AppOptions,
  type Frame,
  type Key,
  type KeyBinding,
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
import { describe, signedOut } from "./output.ts";
import type { Models } from "./provider.ts";
import { PromptHistory } from "./prompt-history.ts";
import { statusLine } from "./status.ts";
import { transcriptSearch } from "./transcript-search.ts";
import { TranscriptView } from "./transcript-view.ts";
import { createTurns } from "./turns.ts";
import { mutedLine, typed } from "./ui.ts";

const CHAT_COLUMNS = 100;
const BUSY = "Finish or cancel the current turn first";
const MODEL_HINT =
  "Starts a new session, so this context is not re-billed at full price";
const EFFORT_HINT = "Re-bills this context once at full price";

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
  firstProvider: Provider<Message>,
  first: Session<Message>,
  redraw: () => void,
  close: (message?: string) => void,
  models?: Models<Message>,
) {
  let provider = firstProvider;
  let session = first;
  let modelNames: string[] = [];
  void models?.list().then(
    (names) => {
      modelNames = names;
      redraw();
    },
    () => {},
  );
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
    provider: () => provider,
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

  function fresh(name = session.provider) {
    if (busy()) return;
    session = newSession<Message>(session.cwd, name);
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

  async function reload(model: string, effort?: string) {
    if (busy() || !models) return;
    try {
      const loaded = await models
        .load(model, effort ?? provider.effort)
        .catch(() => models.load(model, effort));
      if (!busy()) {
        provider = loaded.provider;
        if (!effort) fresh(loaded.name);
      }
    } catch (cause) {
      feedback = describe(cause);
    }
    redraw();
  }

  const menus = [
    {
      name: "/effort",
      about: "Switch effort",
      hint: () => (session.messages.length ? EFFORT_HINT : ""),
      list: () => provider.efforts ?? [],
      pick: (effort: string) =>
        reload(`${session.provider}/${provider.model}`, effort),
    },
    {
      name: "/model",
      about: "Switch model (starts a new session)",
      hint: () => MODEL_HINT,
      list: () => modelNames,
      pick: (model: string) => reload(model),
    },
  ];

  const menuFor = (value: string) =>
    menus.find(({ name }) => models && value.startsWith(`${name} `));

  const commands = (): Command[] =>
    [
      {
        name: "/compact",
        about: "Replace the context with a summary",
        run: () => busy() || turns.submit("/compact"),
      },
      { name: "/copy", about: "Copy the latest reply", run: copy },
      { name: "/exit", about: "Quit", run: turns.quit },
      { name: "/find", about: "Find in the transcript (Ctrl+F)", run: find },
      { name: "/logout", about: "Sign out and quit", run: logout },
      { name: "/new", about: "Start a new session", run: () => fresh() },
      {
        name: "/transcript",
        about: "Read the full transcript (Ctrl+O)",
        run: toggleReader,
      },
      ...menus.map(({ name, about }) => ({
        name,
        about,
        run() {
          mode = "chat";
          edit(`${name} `);
        },
      })),
    ]
      .filter(({ name }) => {
        const menu = menus.find((known) => known.name === name);
        return menu
          ? models && menu.list().length
          : name !== "/logout" || provider.logout;
      })
      .toSorted((a, b) => a.name.localeCompare(b.name));

  function matching(value: string): Command[] {
    const command = value.trim();
    const menu = menuFor(value);
    if (menu) {
      const wanted = value.slice(menu.name.length).trim();
      const known = menu.list().filter((name) => name.startsWith(wanted));
      return (known.length || !wanted ? known : [wanted]).map((name) => ({
        name,
        about: "",
        run: () => void menu.pick(name),
      }));
    }
    return /^\/\S*$/.test(command)
      ? commands().filter(({ name }) => name.startsWith(command))
      : [];
  }

  function send(value: string, frame: Frame) {
    const command = matching(value)[picked];
    const prompt = value.trim();
    if (!command && (!prompt || menuFor(value))) return;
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
      const title = `Transcript  ·  ${session.id}  ·  prompt ${transcript.promptPlace()}`;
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
      if (feedback) mutedLine(frame, hints, feedback);
      else drawHelp(frame, hints, keymap.help("reader"), { separator: "   " });
    } else {
      const place =
        feedback ||
        menuFor(draft)?.hint() ||
        basename(session.cwd) ||
        session.cwd;
      mutedLine(frame, hints, place, draft ? "" : "? for actions");
    }
    if (palette) {
      drawActions(
        frame,
        area,
        commands(),
        (command) => {
          palette = false;
          feedback = "";
          command.run(frame);
        },
        () => (palette = false),
      );
    }
  }

  function step(back: boolean) {
    const menu = matching(draft).length;
    if (menu) picked = (picked + (back ? menu - 1 : 1)) % menu;
    else edit((back && !draft && turns.unqueue()) || history.step(back, draft));
  }

  const jump = (key: Key) => (feedback = transcript.jump(key.text));
  const bindings: (Omit<KeyBinding, "action"> & {
    run: (key: Key, frame: Frame) => void;
  })[] = [
    { keys: "ctrl+c", run: turns.quit },
    { keys: "ctrl+o", scope: "app", run: toggleReader },
    { keys: "ctrl+f", scope: "app", run: (_, frame) => find(frame) },
    { keys: "f1", scope: "app", run: () => (palette = true) },
    {
      keys: "escape",
      scope: "chat",
      when: () => Boolean(turns.activity),
      run: turns.cancel,
    },
    { keys: "ctrl+d", scope: "chat", when: () => !draft, run: turns.quit },
    {
      keys: ["pageup", "pagedown"],
      scope: "chat",
      run: (key) => transcript.page(key),
    },
    { keys: ["up", "ctrl+p"], scope: "chat", run: () => step(true) },
    { keys: ["down", "ctrl+n"], scope: "chat", run: () => step(false) },
    { keys: ["{", "}"], scope: "reader", description: "prompts", run: jump },
    { keys: ["[", "]"], scope: "reader", description: "outputs", run: jump },
    {
      keys: "/",
      scope: "reader",
      description: "find",
      run: (_, frame) => find(frame),
    },
    {
      keys: ["n", "N"],
      scope: "reader",
      description: "next",
      run: (key) => (feedback = transcript.repeatSearch(key.text === "n")),
    },
    {
      keys: "v",
      scope: "reader",
      description: "source",
      run: () => transcript.toggleSource(),
    },
    {
      keys: "y",
      scope: "reader",
      description: "copy",
      run: (_, frame) => (feedback = transcript.copyEntry(frame)),
    },
    {
      keys: "?",
      scope: "reader",
      description: "actions",
      run: () => (palette = true),
    },
    { keys: "escape", scope: "reader", description: "chat", run: toggleReader },
    { keys: "q", scope: "reader", run: toggleReader },
  ];
  const keymap = createKeymap(
    bindings.map((binding, index) => ({ ...binding, action: String(index) })),
  );

  function keys(key: Key, frame: Frame) {
    const action = keymap.handle(key, search ? [] : [mode, "app"]);
    if (action === null && search) return search.keys(key);
    if (action === null && !(mode === "reader" && transcript.vimScroll(key)))
      return false;
    feedback = "";
    if (action !== null) bindings[Number(action)].run(key, frame);
    return true;
  }

  const options: AppOptions = {
    view,
    keys,
    mouse: { motion: false },
    surfaces: false,
    theme,
  };
  return { options, cancel: turns.cancel };
}

export async function terminalChat<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  models?: Models<Message>,
) {
  const done = Promise.withResolvers<string | undefined>();
  const screen = chatScreen(
    provider,
    session,
    () => app.redraw(),
    done.resolve,
    models,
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
