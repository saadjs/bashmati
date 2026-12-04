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

| Key      |                                         |
| -------- | --------------------------------------- |
| `ctrl+o` | whole chat in `less`, nothing collapsed |
| `/new`   | new session, same model and effort      |
| `/exit`  | quit                                    |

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
