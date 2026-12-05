# bashmati

A minimal agent harness: one loop, one `bash` tool, sessions as JSON. **No sandbox, no approval prompt.**

## Run

Node 24+.

```bash
pnpm install
export ANTHROPIC_API_KEY=sk-ant-...

node packages/cli/src/main.ts                         # chat
node packages/cli/src/main.ts "fix the failing test"  # one prompt, then exit
node packages/cli/src/main.ts -c "now add a test"     # continue the latest session
node packages/cli/src/main.ts -m haiku -e low         # pick model and effort
```

| Flag                     |                                                                              |
| ------------------------ | ---------------------------------------------------------------------------- |
| `-c`, `--continue`       | continue the latest session                                                  |
| `-r`, `--resume [id]`    | continue a session by any unique part of its id, or pick one (ctrl+p/ctrl+n) |
| `-l`, `--list`           | list sessions                                                                |
| `-m`, `--model <spec>`   | `provider/model`, a model id, or `opus`, `fable`, `sonnet`, `haiku` (`opus`) |
| `-e`, `--effort <level>` | `low`, `medium`, `high`, `xhigh`, `max` (`medium`)                           |

`$BASHMATI_MODEL` and `$BASHMATI_EFFORT` set the defaults. A continued session keeps its model and effort
unless a flag changes them, and keeps its provider.

## Chat

Bashmati opens a full-screen chat in a terminal. The conversation grows upward from the composer,
and replies render as Markdown as they arrive.
The composer accepts multiline pastes and keeps your next draft available while a turn runs.
A positional prompt runs once, and piped input reads one prompt per line. The interactive
interface uses the [TUI SDK](https://tui-sdk.dev/docs).

| In chat          | Action                                                          |
| ---------------- | --------------------------------------------------------------- |
| Enter / Ctrl+J   | Send / insert a newline                                         |
| ↑ / ↓            | Edit multiline input, then recall prompts at its edges          |
| Esc              | Cancel the active model request or bash command                 |
| Ctrl+O           | Open the full transcript with thinking and tool output expanded |
| Ctrl+F           | Find in the full transcript                                     |
| F1 or `/help`    | Open actions, including copying the latest reply                |
| `/new` / `/exit` | Start a new session with the current model and effort / quit    |

### Full transcript

| In the reader           | Action                                                                        |
| ----------------------- | ----------------------------------------------------------------------------- |
| `{` / `}`               | Jump to the previous / next user prompt                                       |
| `[` / `]`               | Jump to the previous / next tool output, with its command in the heading      |
| `/` or Ctrl+F           | Search the expanded transcript. Use ↑ / ↓ to select a match and Enter to jump |
| `v` / `y`               | Toggle Markdown source / copy the entry at the top of the reader              |
| PgUp / PgDn, Home / End | Scroll by page or jump to either end                                          |
| Esc, `q`, or Ctrl+O     | Return to the composer with your draft intact                                 |

Wide terminals show a prompt outline. Click a prompt to jump to it, or Tab into the outline and use the arrows.
The reader remembers your place when you switch back to chat.

```
claude-haiku-5-5 low ↑47K ↓8 R47K W0 CH100% $0.0005 2.4%/1M
```

Model, effort, input, output, cache read, cache write, cache hit rate, cost, context used.

## Sessions

```
~/.bashmati/sessions/<working directory, separators as dashes>/<utc timestamp>-<random>.json
```

Saved only when the history is complete, so an interrupted run can be continued. `$BASHMATI_HOME` moves
the folder.

## Layout

| Package                        |                                                                |
| ------------------------------ | -------------------------------------------------------------- |
| `packages/core`                | loop, bash tool, sessions, `Provider` type                     |
| `packages/providers/anthropic` | Claude, through `@anthropic-ai/sdk`                            |
| `packages/cli`                 | flags, session picker, chat, status line, loading the provider |

## Development

```bash
pnpm format   # oxfmt
pnpm check    # oxfmt, oxlint, tsc
node --test   # offline terminal interaction tests
```

## Adding a provider

A package `@bashmati/provider-<name>` (used by `-m <name>/<model>`) whose default export is a
`ProviderFactory<Message>` (`packages/core/src/types.ts`), with `Message` the provider's own API message
type. It implements:

| Function      |                                                                           |
| ------------- | ------------------------------------------------------------------------- |
| `userMessage` | build a user message                                                      |
| `toolResults` | build a tool-results message                                              |
| `turn`        | run one model turn; stream text and thinking; report token usage and cost |
| `history`     | turn saved messages into prompts, text, thinking, tool calls and results  |

Copy `packages/providers/anthropic` and add it to the CLI's dependencies.
