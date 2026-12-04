import type { Provider, ProviderFactory, Session } from "@bashmati/core";
import { describe, fail } from "./output.ts";

const DEFAULT_PROVIDER = "anthropic";

type ProviderChoice = {
  model?: string;
  effort?: string;
};

function parseModelSpec(spec: string) {
  const slash = spec.indexOf("/");

  if (slash === -1) {
    return { provider: "", model: spec };
  }

  return { provider: spec.slice(0, slash), model: spec.slice(slash + 1) };
}

async function importProvider<Message>(
  name: string,
): Promise<ProviderFactory<Message>> {
  try {
    const module: { default: ProviderFactory<Message> } = await import(
      `@bashmati/provider-${name}`
    );

    return module.default;
  } catch (cause) {
    fail(`could not load provider "${name}": ${describe(cause)}`);
  }
}

export async function loadProvider<Message>(
  choice: ProviderChoice,
  saved: Session<Message> | undefined,
): Promise<{ name: string; provider: Provider<Message> }> {
  const environment = saved ? {} : process.env;
  const spec = parseModelSpec(choice.model ?? environment.BASHMATI_MODEL ?? "");
  const name = spec.provider || saved?.provider || DEFAULT_PROVIDER;

  if (saved && saved.provider !== name) {
    fail(
      `session ${saved.id} belongs to provider "${saved.provider}", not "${name}"`,
    );
  }

  const createProvider = await importProvider<Message>(name);

  const provider = createProvider({
    model: spec.model || saved?.model,
    effort: choice.effort ?? saved?.effort ?? environment.BASHMATI_EFFORT,
  });

  return { name, provider };
}
