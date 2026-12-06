import type { Provider, ProviderFactory, Session } from "@bashmati/core";
import { describe, fail } from "./output.ts";

const PROVIDERS = ["anthropic", "openai"];

type ProviderChoice = {
  model?: string;
  effort?: string;
  signIn?: boolean;
};

export type Models<Message> = {
  list: () => Promise<string[]>;
  load: (model: string, effort?: string) => Promise<Loaded<Message>>;
};

type Loaded<Message> = { name: string; provider: Provider<Message> };

type ProviderModule<Message> = {
  default: ProviderFactory<Message>;
  models?: string[];
  knows?: (model: string) => boolean;
  auth?: { login: () => Promise<void>; logout: () => void };
};

async function importProvider<Message>(
  name: string,
): Promise<ProviderModule<Message>> {
  try {
    return await import(`@bashmati/provider-${name}`);
  } catch (cause) {
    throw new Error(`could not load provider "${name}": ${describe(cause)}`, {
      cause,
    });
  }
}

export async function providerAuth(name: string) {
  const { auth } = await importProvider(name);

  return auth ?? fail(`provider "${name}" has no login`);
}

export async function modelNames(): Promise<string[]> {
  const modules = await Promise.all(PROVIDERS.map(importProvider));
  return modules.flatMap((module) => module.models ?? []);
}

async function providerOf(model: string): Promise<string | undefined> {
  for (const name of PROVIDERS) {
    if ((await importProvider(name)).knows?.(model)) return name;
  }
}

export async function loadProvider<Message>(
  choice: ProviderChoice,
  saved: Session<Message> | undefined,
): Promise<Loaded<Message>> {
  const environment = saved ? {} : process.env;
  const spec = choice.model ?? environment.BASHMATI_MODEL ?? "";
  const slash = spec.indexOf("/");
  const requested = slash < 0 ? undefined : spec.slice(0, slash);
  const name =
    requested ||
    (spec && (await providerOf(spec))) ||
    saved?.provider ||
    (spec ? undefined : PROVIDERS[0]);

  if (!name) {
    throw new Error(
      `unknown model "${spec}": use ${(await modelNames()).join(", ")} or provider/model`,
    );
  }

  if (saved && saved.provider !== name) {
    fail(
      `session ${saved.id} belongs to provider "${saved.provider}", not "${name}"`,
    );
  }

  const { default: createProvider } = await importProvider<Message>(name);

  const provider = await createProvider({
    model: spec.slice(slash + 1) || saved?.model,
    effort: choice.effort ?? saved?.effort ?? environment.BASHMATI_EFFORT,
    signIn: choice.signIn,
  });

  return { name, provider };
}
