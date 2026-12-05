import { basename } from "node:path";
import { newSession, run, type Provider, type Session } from "@bashmati/core";
import {
  center,
  defaultTheme,
  Dialog,
  drawBox,
  drawLines,
  drawMeter,
  inset,
  Listbox,
  matchesShortcut,
  runApp,
  ScrollArea,
  split,
  text,
  Textarea,
  truncate,
  wrap,
  type AppOptions,
  type Frame,
  type Key,
  type Rect,
} from "tui";
import { replay } from "./history.ts";
import { describe } from "./output.ts";
import { statusLine } from "./status.ts";
import { Transcript, upperBound } from "./transcript.ts";
import { transcriptSearch } from "./transcript-search.ts";

type View = "chat" | "reader" | "find";

const actions = [
  { value: "reader", label: "Full transcript             Ctrl+O" },
  { value: "find", label: "Find in transcript          Ctrl+F" },
  { value: "copy", label: "Copy latest reply" },
  { value: "new", label: "New session                 /new" },
  { value: "exit", label: "Exit                        /exit" },
];

function readerColumns(body: Rect) {
  return body.columns >= 100 ? split(body, "columns", [-1, 27], 2) : [body];
}

export function chatScreen<Message>(
  provider: Provider<Message>,
  first: Session<Message>,
  redraw: () => void,
  close: () => void,
) {
  let session = first;
  let log = new Transcript();
  let mode: View = "chat";
  let findOrigin: "chat" | "reader" = "chat";
  let palette = false;
  let source = false;
  let search: ReturnType<typeof transcriptSearch> | undefined;
  let readerAnchor: ReturnType<Transcript["anchor"]> | undefined;
  let restoreReader = false;
  let readerWidth = 0;
  let offset = 0;
  let draft = "";
  let parkedDraft = "";
  let recall = 0;
  const history: string[] = [];
  let edit: ((value: string) => void) | undefined;
  let scroll: ((key: Key) => boolean) | undefined;
  let scrollTo: ((row: number) => boolean) | undefined;
  let active: AbortController | undefined;
  let closing = false;
  let activity = "";
  let feedback = "";
  let paintTimer: ReturnType<typeof setTimeout> | undefined;
  function repaint() {
    paintTimer ??= setTimeout(() => {
      paintTimer = undefined;
      redraw();
    }, 32);
  }
  function add(
    kind: Parameters<Transcript["add"]>[0],
    value: string,
    delta = false,
  ) {
    log.add(kind, value, delta);
    if (active) repaint();
  }
  const display = {
    onPrompt: (value: string) => {
      add("prompt", value);
      history.push(value);
      recall = history.length;
    },
    onText: (value: string) => {
      activity = "Writing";
      add("text", value, true);
    },
    onThinking: (value: string) => {
      activity = "Thinking";
      add("thinking", value, true);
    },
    onCommand: (value: string) => {
      activity = "Running bash";
      add("command", value);
    },
    onOutput: (value: string, isError: boolean) => {
      activity = "Waiting";
      add(isError ? "errorOutput" : "output", value);
    },
  };
  replay(provider, session, display);

  function quit() {
    closing = true;
    if (active) active.abort();
    else close();
  }
  function fresh() {
    if (active) {
      feedback = "Finish or cancel the current turn first";
      return;
    }
    session = newSession<Message>(session.cwd, session.provider);
    log = new Transcript();
    readerAnchor = undefined;
    history.length = 0;
    recall = 0;
    parkedDraft = "";
    draft = "";
    edit?.("");
    feedback = "";
    mode = "chat";
  }
  async function send(value: string) {
    const prompt = value.trim();
    if (!prompt) return;
    if (active) {
      feedback = "Draft kept · send when this turn finishes";
      return;
    }
    if (prompt === "/exit") {
      quit();
      return;
    }
    if (prompt === "/new") {
      fresh();
      return;
    }
    if (prompt === "/help") {
      edit?.("");
      palette = true;
      return;
    }
    edit?.("");
    parkedDraft = "";
    feedback = "";
    display.onPrompt(prompt);
    scrollTo?.(Number.MAX_SAFE_INTEGER);
    activity = "Waiting";
    const controller = new AbortController();
    active = controller;
    redraw();
    try {
      const stop = await run(
        provider,
        session,
        prompt,
        display,
        controller.signal,
      );
      if (stop === "refused") add("notice", "The model declined to continue.");
      if (stop === "truncated")
        add("notice", "The reply hit the output limit and was dropped.");
    } catch (cause) {
      add(
        "notice",
        controller.signal.aborted ? "Turn cancelled." : describe(cause),
      );
    } finally {
      active = undefined;
      clearTimeout(paintTimer);
      paintTimer = undefined;
      if (closing) close();
      else redraw();
    }
  }

  function reader() {
    if (mode === "reader") {
      readerAnchor = log.anchor(offset);
      mode = "chat";
      return;
    }
    mode = "reader";
    restoreReader = true;
  }
  function find() {
    findOrigin = mode === "reader" ? "reader" : "chat";
    if (mode === "reader") readerAnchor = log.anchor(offset);
    mode = "find";
    search = undefined;
  }
  function action(name: string, frame: Frame) {
    palette = false;
    feedback = "";
    if (name === "reader") reader();
    if (name === "find") find();
    if (name === "new") fresh();
    if (name === "exit") quit();
    if (name === "copy") {
      const last = log.entries.findLast((entry) => entry.kind === "text");
      if (last) frame.copy(last.body);
      feedback = last ? "Latest reply copied" : "No reply to copy";
    }
    frame.redraw();
  }
  function transcript(frame: Frame, rect: Rect) {
    const reading = mode === "reader";
    if (reading && !restoreReader && readerWidth !== rect.columns) {
      readerAnchor = log.anchor(offset);
      restoreReader = true;
    }
    if (reading) readerWidth = rect.columns;
    log.layout(frame, rect.columns - 1, reading, reading && source);
    const total = log.rows.length + (reading ? Math.max(0, rect.rows - 1) : 0);
    ScrollArea.Root(
      frame,
      {
        id: reading ? "reader" : "conversation",
        label: "Transcript",
        total,
        stickToEnd: !reading,
      },
      (root) => {
        scroll = root.api.scroll;
        scrollTo = root.api.scrollTo;
        ScrollArea.Viewport(root, rect, (part) => {
          if (reading && restoreReader) {
            root.api.scrollTo(
              readerAnchor
                ? log.position(readerAnchor)
                : Math.max(0, log.rows.length - rect.rows),
            );
            restoreReader = false;
          }
          offset = root.api.offset();
          drawLines(frame, part.rect, log.rows, offset);
        });
      },
    );
  }

  function view(frame: Frame) {
    const area = inset(frame.rect, [0, frame.rect.columns >= 55 ? 2 : 0]);
    if (mode === "find") {
      if (!search) {
        const [content] = readerColumns(area);
        log.layout(frame, content.columns - 1, true, source);
        search = transcriptSearch(
          log.rows,
          (row) => {
            mode = "reader";
            readerAnchor = log.anchor(row);
            restoreReader = true;
            search = undefined;
          },
          () => {
            mode = findOrigin;
            restoreReader = mode === "reader";
            search = undefined;
          },
        );
      }
      search.view(frame);
      return;
    }
    const reading = mode === "reader";
    const tall = area.rows >= 12;
    const [head, body, stats, composer, hints] = split(area, "rows", [
      1,
      -1,
      !reading && tall ? 1 : 0,
      reading
        ? 0
        : Math.min(
            area.rows <= 5 ? 1 : 6,
            Math.max(3, wrap(draft, Math.max(1, area.columns - 2)).length + 2),
          ),
      area.rows > 3 ? 1 : 0,
    ]);
    const brandEnd = text(
      frame,
      head.x,
      head.y,
      "▰ bashmati",
      frame.theme.primary,
    );
    text(
      frame,
      brandEnd + 2,
      head.y,
      truncate(
        reading
          ? `Transcript  /  ${session.id}`
          : `${basename(session.cwd) || session.cwd}  /  ${session.title || "New session"}`,
        Math.max(1, head.columns - 13),
      ),
      frame.theme.heading,
    );
    if (!reading) {
      const field =
        composer.rows >= 3
          ? drawBox(frame.cells, composer, {
              border: "rounded",
              title: active ? activity : "Message",
              style: frame.styles.style(
                active ? frame.theme.code : frame.theme.primary,
              ),
            })
          : composer;
      Textarea.Root(
        frame,
        {
          id: "message",
          label: "Message",
          value: draft,
          placeholder: active
            ? "Draft your next message…"
            : "Ask about this workspace…",
          onValueChange(value) {
            draft = value;
            feedback = "";
          },
          onSubmit(value) {
            void send(value);
          },
        },
        (root) => {
          edit = root.api.setValue;
          Textarea.Field(root, field);
        },
      );
      if (stats.rows) {
        const meter = provider.contextWindow && area.columns >= 94 ? 10 : 0;
        const [info, bar] = split(stats, "columns", [-1, meter], meter ? 1 : 0);
        text(
          frame,
          info.x,
          info.y,
          truncate(statusLine(provider, session), info.columns),
          frame.theme.muted,
        );
        if (meter)
          drawMeter(
            frame,
            bar,
            session.usage.contextTokens / provider.contextWindow!,
          );
      }
    }
    const [content, outline] = reading ? readerColumns(body) : [body];
    transcript(frame, content);
    if (outline && log.prompts.length) {
      const box = drawBox(frame.cells, outline, {
        title: "Prompts",
        border: "rounded",
        style: frame.styles.style(frame.theme.muted),
      });
      const selected = String(
        Math.max(0, upperBound(log.promptRows, offset) - 1),
      );
      const visit = (value: string) => {
        scrollTo?.(log.promptRows[Number(value)]);
        feedback = "";
      };
      Listbox.Root(
        frame,
        {
          id: "outline",
          label: "Prompts",
          items: log.prompts,
          value: selected,
          highlighted: selected,
          onHighlight: visit,
          onValueChange: visit,
        },
        (root) => Listbox.Content(root, box),
      );
    }
    if (!log.entries.length && body.rows >= 5) {
      const y = body.y + Math.floor(body.rows / 2) - 1;
      text(frame, body.x + 1, y, "Start a conversation", frame.theme.heading);
      text(
        frame,
        body.x + 1,
        y + 1,
        truncate(session.cwd, body.columns - 2),
        frame.theme.muted,
      );
    }
    if (hints.rows) {
      const pos = upperBound(log.promptRows, offset);
      const hint = reading
        ? `{ } prompts ${pos}/${log.promptRows.length}   [ ] outputs   / find   v ${source ? "render" : "source"}   y copy   Esc chat`
        : active
          ? "Esc cancel   Ctrl+O transcript   F1 actions"
          : "Enter send   Ctrl+J newline   Ctrl+O transcript   F1 actions";
      text(
        frame,
        hints.x,
        hints.y,
        truncate(feedback || hint, hints.columns),
        frame.theme.muted,
      );
    }
    if (palette) {
      Dialog.Root(
        frame,
        {
          id: "actions",
          title: "Actions",
          open: true,
          onOpenChange(open) {
            palette = open;
          },
        },
        (dialog) =>
          Dialog.Content(
            dialog,
            center(
              area,
              Math.min(48, area.columns),
              Math.min(actions.length + 2, area.rows),
            ),
            (panel) =>
              Listbox.Root(
                frame,
                {
                  id: "action",
                  label: "Action",
                  items: actions,
                  onValueChange(name) {
                    action(name, frame);
                  },
                },
                (list) => Listbox.Content(list, panel.rect),
              ),
          ),
      );
    }
  }

  function keys(key: Key, frame: Frame) {
    if (matchesShortcut(key, "ctrl+c")) {
      quit();
      return true;
    }
    if (mode === "find") return search?.keys(key) ?? false;
    if (matchesShortcut(key, "ctrl+o")) {
      feedback = "";
      reader();
      return true;
    }
    if (matchesShortcut(key, "ctrl+f")) {
      feedback = "";
      find();
      return true;
    }
    if (key.name === "f1") {
      palette = true;
      return true;
    }
    if (mode === "reader") {
      if (key.name === "escape" || key.text === "q") {
        feedback = "";
        reader();
        return true;
      }
      if (key.text === "v") {
        readerAnchor = log.anchor(offset);
        restoreReader = true;
        source = !source;
        feedback = "";
        return true;
      }
      if (key.text === "y") {
        const entry = log.entries[log.anchor(offset).entry];
        if (entry) {
          frame.copy(entry.body);
          feedback = "Entry copied";
        }
        return true;
      }
      if (key.text === "/") {
        find();
        return true;
      }
      if (key.name === "char" && !key.ctrl && "{}[]".includes(key.text)) {
        const prompts = key.text === "{" || key.text === "}";
        const rows = prompts ? log.promptRows : log.outputRows;
        const next = key.text === "}" || key.text === "]";
        const at = next
          ? upperBound(rows, offset)
          : upperBound(rows, offset - 1) - 1;
        if (rows[at] !== undefined) {
          scrollTo?.(rows[at]);
          feedback = "";
        } else
          feedback = `No ${next ? "later" : "earlier"} ${prompts ? "prompt" : "tool output"}`;
        return true;
      }
      return false;
    }
    if (key.name === "escape" && active) {
      active.abort();
      return true;
    }
    if (matchesShortcut(key, "ctrl+d") && !draft) {
      quit();
      return true;
    }
    if (key.name === "pageup" || key.name === "pagedown")
      return scroll?.(key) ?? false;
    if (
      key.name === "up" ||
      key.name === "down" ||
      matchesShortcut(key, "ctrl+p") ||
      matchesShortcut(key, "ctrl+n")
    ) {
      if (recall === history.length) parkedDraft = draft;
      recall = Math.max(
        0,
        Math.min(
          history.length,
          recall +
            (key.name === "up" || matchesShortcut(key, "ctrl+p") ? -1 : 1),
        ),
      );
      edit?.(history[recall] ?? parkedDraft);
      return true;
    }
    return false;
  }
  const options: AppOptions = {
    view,
    keys,
    mouse: true,
    theme: {
      ...defaultTheme,
      primary: { fg: 6, bold: true },
      border: { fg: 6 },
      code: { fg: 3 },
    },
  };
  return { options, cancel: () => active?.abort() };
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
  try {
    await done.promise;
  } finally {
    process.off("exit", screen.cancel);
    app.stop();
  }
}
