import type { Provider, ProviderFactory, Session } from "@bashmati/core";
import { describe, fail } from "./output.ts";

const DEFAULT_PROVIDER = "anthropic";

type ProviderChoice = {
  model?: string;
  effort?: string;
};

type ProviderModule<Message> = {
  default: ProviderFactory<Message>;
  auth?: { login: () => Promise<void>; logout: () => void };
};

async function importProvider<Message>(
  name: string,
): Promise<ProviderModule<Message>> {
  try {
    return await import(`@bashmati/provider-${name}`);
  } catch (cause) {
    fail(`could not load provider "${name}": ${describe(cause)}`);
  }
}

export async function providerAuth(name: string) {
  const { auth } = await importProvider(name);

  return auth ?? fail(`provider "${name}" has no login`);
}

export async function loadProvider<Message>(
  choice: ProviderChoice,
  saved: Session<Message> | undefined,
): Promise<{ name: string; provider: Provider<Message> }> {
  const environment = saved ? {} : process.env;
  const spec = choice.model ?? environment.BASHMATI_MODEL ?? "";
  const slash = spec.indexOf("/");
  const requested = slash < 0 ? undefined : spec.slice(0, slash);
  const name = requested || saved?.provider || DEFAULT_PROVIDER;

  if (saved && saved.provider !== name) {
    fail(
      `session ${saved.id} belongs to provider "${saved.provider}", not "${name}"`,
    );
  }

  const { default: createProvider } = await importProvider<Message>(name);

  const provider = await createProvider({
    model: spec.slice(slash + 1) || saved?.model,
    effort: choice.effort ?? saved?.effort ?? environment.BASHMATI_EFFORT,
  });

  return { name, provider };
}
