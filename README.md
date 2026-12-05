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

| Flag                     |                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `-c`, `--continue`       | continue the latest session                                                                     |
| `-r`, `--resume [id]`    | continue a session by any unique part of its id, or pick one (ctrl+p/ctrl+n)                    |
| `-l`, `--list`           | list sessions                                                                                   |
| `-m`, `--model <spec>`   | `provider/model`, a model id, or `opus`, `fable`, `sonnet`, `haiku` (`$BASHMATI_MODEL`, `opus`) |
| `-e`, `--effort <level>` | `low`, `medium`, `high`, `xhigh`, `max` (`$BASHMATI_EFFORT`, `medium`)                          |

## Chat

| In chat          | Action                                                           |
| ---------------- | ---------------------------------------------------------------- |
| Enter / Ctrl+J   | Send / insert a newline                                          |
| ↑ / ↓            | Edit multiline input, then recall prompts at its edges           |
| Esc              | Cancel the active model request or bash command                  |
| Ctrl+O           | Open the full transcript with thinking and tool output expanded  |
| Ctrl+F           | Find in the full transcript                                      |
| ? or `/help`     | Open actions (when the message is empty), e.g. copy latest reply |
| `/new` / `/exit` | Start a new session with the current model and effort / quit     |

### Full transcript

| In the reader              | Action                                                                        |
| -------------------------- | ----------------------------------------------------------------------------- |
| `{` / `}`                  | Jump to the previous / next user prompt                                       |
| `[` / `]`                  | Jump to the previous / next tool output, with its command in the heading      |
| `/` or Ctrl+F              | Search the expanded transcript. Use ↑ / ↓ to select a match and Enter to jump |
| `n` / `N`                  | Jump to the next / previous match of the last search, wrapping at the ends    |
| `v` / `y`                  | Toggle Markdown source / copy the entry at the top of the reader              |
| PgUp / PgDn, Home / End    | Scroll by page or jump to either end                                          |
| `j` / `k`, Ctrl+E / Ctrl+Y | Scroll down / up a line                                                       |
| Ctrl+D / Ctrl+U            | Scroll down / up half a page                                                  |
| Space / Ctrl+B             | Scroll down / up a page                                                       |
| `g` / `G`                  | Jump to the top / bottom                                                      |
| Esc, `q`, or Ctrl+O        | Return to the composer with your draft intact                                 |

```
claude-haiku-5-5 low ↑47K ↓8 R47K W0 CH100% $0.0005 2.4%/1M cache 4:08
```

Model, effort, input, output, cache read, cache write, cache hit rate, cost, context used, and time
left on the prompt cache (or what re-warming it will cost once it has gone cold).

## Sessions

```
${BASHMATI_HOME:-~/.bashmati}/sessions/<cwd>/<timestamp>-<random>.json
```

Saved only when the history is complete, so an interrupted run can be continued.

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
pnpm test     # offline terminal interaction tests
```

Code comments are a lint error (`lint/no-comments.ts`); a `#!` line is allowed.

## Adding a provider

```
@bashmati/provider-<name>   default export: ProviderFactory<Message>   (-m <name>/<model>)
```

| Function      |                                                                           |
| ------------- | ------------------------------------------------------------------------- |
| `userMessage` | build a user message                                                      |
| `toolResults` | build a tool-results message                                              |
| `turn`        | run one model turn; stream text and thinking; report token usage and cost |
| `history`     | turn saved messages into prompts, text, thinking, tool calls and results  |

Copy `packages/providers/anthropic` and add it to the CLI's dependencies.
