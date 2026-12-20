# bashmati

A minimal agent harness: one loop, one `bash` tool, sessions as JSONL. **No sandbox, no approval prompt.**

## Run

Node 24+.

```bash
pnpm install
export ANTHROPIC_API_KEY=sk-ant-...   # for anthropic
export OPENAI_API_KEY=sk-...          # for openai, or sign in with ChatGPT on first use

node packages/cli/src/main.ts                         # chat
node packages/cli/src/main.ts "fix the failing test"  # one prompt, then exit
node packages/cli/src/main.ts -c "now add a test"     # continue the last used session
node packages/cli/src/main.ts -m haiku -e low         # pick model and effort
node packages/cli/src/main.ts -m sol                  # OpenAI
```

| Flag                     |                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-c`, `--continue`       | continue the last used session                                                                                                                           |
| `-r`, `--resume [id]`    | continue a session by any unique part of its id, or pick one (ctrl+p/ctrl+n)                                                                             |
| `-l`, `--list`           | list sessions                                                                                                                                            |
| `-m`, `--model <spec>`   | `opus`, `fable`, `sonnet`, `haiku`, `astra`, `sol`, `terra`, `luna`, a known model id, or `provider/model` for any other id (`$BASHMATI_MODEL`, `astra`) |
| `-e`, `--effort <level>` | `low`, `medium`, `high`, `xhigh`, `max` (`$BASHMATI_EFFORT`; Anthropic defaults to `medium`)                                                             |
| `--login <provider>`     | sign in (`openai`: Sign in with ChatGPT)                                                                                                                 |
| `--logout <provider>`    | sign out                                                                                                                                                 |

### Config

Defaults go in `${BASHMATI_HOME:-~/.bashmati}/config`, as environment variables. Variables already set
in the environment win over the file. New sessions use `astra` (`gpt-6.3-astra`)
when no model is configured. Use `-m opus` to select Claude Opus.

```bash
BASHMATI_MODEL=astra
BASHMATI_EFFORT=high
BASHMATI_COMPACT_AT=200000
```

### OpenAI

`astra`, `sol`, `terra`, `luna`, or `-m openai/<model id>` (`openai/` alone picks `sol`). Astra defaults to `medium` effort; all other OpenAI models default to `high`. Terra and Luna also accept `none`.

`OPENAI_API_KEY` wins if set. Otherwise the first run signs in with ChatGPT: a browser opens, or paste the URL
it redirects to. Tokens go in `${BASHMATI_HOME:-~/.bashmati}/auth.json` and refresh on their own; usage counts
against your ChatGPT plan, so cost shows `$—`.

## Chat

| In chat          | Action                                                          |
| ---------------- | --------------------------------------------------------------- |
| Enter / Ctrl+J   | Send / insert a newline                                         |
| ↑ / ↓            | Edit multiline input, then recall prompts at its edges          |
| Esc              | Cancel the active model request or bash command                 |
| Ctrl+O           | Open the full transcript with thinking and tool output expanded |
| Ctrl+F           | Find in the full transcript                                     |
| `/`              | List commands: Ctrl+P / Ctrl+N or ↑ / ↓ to pick, Enter to run   |
| ?                | The same commands as a dialog (when the message is empty)       |
| `/new` / `/exit` | Start a new session with the current model and effort / quit    |
| `/compact`       | Replace the context with a summary                              |
| `/model`         | Pick a model from the list; starts a new session                |
| `/effort`        | Pick an effort the current model supports; keeps the session    |
| `/logout`        | Sign out of ChatGPT and quit                                    |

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

model · effort · ↑in ↓out · R cache read · W cache write · CH hit rate · cost · context · cache TTL
(or re-warm cost once cold)

## Instructions

Every `AGENTS.md` found in these places goes into the system prompt, in this order:

1. `${BASHMATI_HOME:-~/.bashmati}/AGENTS.md`
2. `~/.agents/AGENTS.md`
3. each directory from the repo root (the nearest parent with `.git`) down to the working directory; outside a repo, the working directory alone

## Bash

The only tool. Commands the model sends in one turn run concurrently; their `before-bash` hooks run one after another, in order.

## Hooks

Executables named `before-bash` or `before-stop`, in either of these directories:

| Directory                              | Runs             |
| -------------------------------------- | ---------------- |
| `${BASHMATI_HOME:-~/.bashmati}/hooks/` | in every project |
| `.bashmati/hooks/`                     | in this project  |

If both have one, both run in parallel, in the project directory.

| Hook          | Runs                                 | Exit 2                                                          | Exit 0   |
| ------------- | ------------------------------------ | --------------------------------------------------------------- | -------- |
| `before-bash` | before each command, with it as `$1` | blocks the command, output to the model                         | runs it  |
| `before-stop` | when the model is done               | output to the model, it continues; 4th time: run fails (exit 1) | it stops |

Other exits, non-executable, or >10 min: reported to you, ignored.

`.bashmati/hooks/before-stop`:

```bash
#!/bin/bash
out=$(npm test 2>&1) || { echo "$out" | tail -50; exit 2; }
```

## Sessions

```
${BASHMATI_HOME:-~/.bashmati}/sessions/<cwd>/<timestamp>-<random>.jsonl
```

Saved only at complete history; interrupted runs can be continued. Cancelling while commands run saves the turn: finished commands keep their output and killed ones end with `[cancelled]`.

## Compaction

Past 400K context tokens (`$BASHMATI_COMPACT_AT`), or on `/compact`, the model summarizes the conversation and
continues from the summary. The session file and the transcript keep everything.

## Layout

| Package                        |                                                                |
| ------------------------------ | -------------------------------------------------------------- |
| `packages/core`                | loop, bash tool, sessions, `Provider` type                     |
| `packages/providers/anthropic` | Claude, through `@anthropic-ai/sdk`                            |
| `packages/providers/openai`    | OpenAI Responses API, API key or Sign in with ChatGPT          |
| `packages/cli`                 | flags, session picker, chat, status line, loading the provider |

## Development

```bash
pnpm format   # oxfmt
pnpm check    # oxfmt, oxlint, tsc
pnpm test     # offline terminal interaction tests
```

No code comments (`lint/no-comments.ts`), `#!` excepted.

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
| `logout`      | optional; enable `/logout` for this chat                                  |

Providers that support sign-in can also export `auth` with `login` and `logout` for the CLI flags.

Template: `packages/providers/anthropic`. Add to CLI dependencies.
