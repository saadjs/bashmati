# bashmati

A minimal agent harness: one loop, one `bash` tool, sessions stored as JSON.

**There is no sandbox and no approval prompt.**

## Run

Needs Node 24+ to run the TypeScript directly

```bash
pnpm install
export ANTHROPIC_API_KEY=sk-ant-...

node packages/cli/src/main.ts                         # interactive chat in this directory
node packages/cli/src/main.ts "fix the failing test"  # run one prompt and exit
node packages/cli/src/main.ts -c "now add a test"     # continue the latest session here
```

| Flag                     |                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| `-c`, `--continue`       | continue the latest session in this directory                                                    |
| `-r`, `--resume <id>`    | continue a specific session (any unique part of its id)                                          |
| `-l`, `--list`           | list this directory's sessions                                                                   |
| `-m`, `--model <spec>`   | `provider/model`, or just a model id (default `anthropic/claude-opus-5-5`, or `$BASHMATI_MODEL`) |
| `-e`, `--effort <level>` | thinking level, passed to the provider (default `high` for Anthropic, or `$BASHMATI_EFFORT`)     |

A continued session keeps its model and effort unless a flag changes them:

```bash
node packages/cli/src/main.ts -m anthropic/claude-haiku-5-5 -e low "quick question"
node packages/cli/src/main.ts -c -e xhigh "now think harder about it"
```

No changing provider within the session; start a new one for that.

Text the model writes goes to stdout; the commands it runs are echoed to stderr.

## Sessions

Each run without `-c` or `-r` starts a new session, saved at

```
~/.bashmati/sessions/<working directory, separators as dashes>/<utc timestamp>-<random>.json
```

A session holds the provider, model, effort, working directory and the full message history. It is only ever
appended to, and only saved at points where the history is complete, so an interrupted run can be
continued. Delete a file to forget a session. `$BASHMATI_HOME` moves the whole folder.

## Layout

| Package                        |                                                                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`                | the loop, the bash tool, session storage, the `Provider` type. No SDK dependency; zod parses tool input and session files. |
| `packages/providers/anthropic` | Claude, through `@anthropic-ai/sdk`                                                                                        |
| `packages/cli`                 | flags, the interactive prompt, loading the provider                                                                        |

## Development

```bash
pnpm format   # oxfmt, 80 columns
pnpm check    # formatting, oxlint and the type check
```

## Adding a provider

A provider is a package whose default export is a `ProviderFactory<Message>` (see `packages/core/src/types.ts`).
It is given the model and effort the user asked for, supplies its own defaults for both, and implements
three functions:
1. build a user message
2. build a tool-results message
3. run one model turn.

The core never looks inside messages. `Message` is the provider's own API message type: it creates them
in that format and gets the same objects back as history, so nothing is lost in translation. The cost is that a session belongs to the provider that started it.

`-m foo/some-model` imports the package `@bashmati/provider-foo`. To add one to this repo, copy
`packages/providers/anthropic` to a new folder beside it and add it to the CLI's dependencies.
