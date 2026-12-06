import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { homeDirectory, writeJson } from "@bashmati/core";

const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
export const RESOURCE = "https://api.openai.com/v1";
const PORT = 1455;
const CALLBACK = "/auth/callback";
const REDIRECT_URI = `http://127.0.0.1:${PORT}${CALLBACK}`;
const DIRECT_SCOPE = "chatgpt.tokens.use.direct";
const SCOPE = `openid profile email offline_access resource.invoke ${DIRECT_SCOPE}`;
const EXPIRY_MARGIN_MS = 3 * 60_000;
const LOGIN_HINT = "run bashmati --login openai";

type Credential = {
  access: string;
  refresh: string;
  expires: number;
  clientId: string;
};

type AuthFile = { deviceId?: string; openai?: Credential };

const authFile = () => join(homeDirectory(), "auth.json");

function readAuth(): AuthFile {
  try {
    return JSON.parse(readFileSync(authFile(), "utf8"));
  } catch {
    return {};
  }
}

const writeAuth = (auth: AuthFile) => writeJson(authFile(), auth);

const random = () => randomBytes(32).toString("base64url");

export function signedIn(): boolean {
  return readAuth().openai !== undefined;
}

async function requestToken(
  clientId: string,
  fields: Record<string, string>,
  previous?: Credential,
): Promise<Credential> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...fields,
      client_id: clientId,
      resource: RESOURCE,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `ChatGPT sign-in failed (${response.status}): ${await response.text()}`,
    );
  }

  const token = await response.json();

  if (
    typeof token.access_token !== "string" ||
    typeof token.expires_in !== "number" ||
    !String(token.scope).split(" ").includes(DIRECT_SCOPE)
  ) {
    throw new Error("ChatGPT sign-in returned an unusable token");
  }

  return {
    access: token.access_token,
    refresh: token.refresh_token ?? previous?.refresh,
    expires: Date.now() + token.expires_in * 1000 - EXPIRY_MARGIN_MS,
    clientId,
  };
}

export async function accessToken(): Promise<string> {
  const auth = readAuth();
  const credential = auth.openai;

  if (!credential) {
    throw new Error(`not signed in to ChatGPT: ${LOGIN_HINT}`);
  }

  if (Date.now() < credential.expires) {
    return credential.access;
  }

  try {
    auth.openai = await requestToken(
      credential.clientId,
      { grant_type: "refresh_token", refresh_token: credential.refresh },
      credential,
    );
  } catch (cause) {
    throw new Error(`ChatGPT session expired: ${LOGIN_HINT}`, {
      cause,
    });
  }

  writeAuth(auth);

  return auth.openai.access;
}

function openBrowser(url: string) {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  spawn(command, [url], { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

async function listen(handle: (url: URL) => void) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", REDIRECT_URI);

    if (url.pathname !== CALLBACK) {
      response.writeHead(404).end();
      return;
    }

    response
      .writeHead(200, { "content-type": "text/plain" })
      .end("You can close this tab and return to bashmati.");
    handle(url);
  });
  const ready = Promise.withResolvers<void>();
  server.once("error", ready.reject).listen(PORT, "127.0.0.1", ready.resolve);

  try {
    await ready.promise;
  } catch (cause) {
    throw new Error(
      `port ${PORT} is busy; finish or cancel the other sign-in first`,
      { cause },
    );
  }

  return server;
}

export async function login() {
  const auth = readAuth();
  auth.deviceId ??= randomUUID();
  const verifier = random();
  const state = random();
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    agent_name_hint: "bashmati",
    ext_agent_host_id: `urn:uuid:${auth.deviceId}`,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    resource: RESOURCE,
    scope: SCOPE,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    nonce: random(),
  }).toString();

  const redirect = Promise.withResolvers<URL>();
  const server = await listen(redirect.resolve);
  const input = process.stdin.isTTY
    ? createInterface({
        input: process.stdin,
        output: process.stderr,
        terminal: false,
      })
    : undefined;

  try {
    process.stderr.write(`Sign in with ChatGPT in your browser:\n\n${url}\n\n`);
    openBrowser(url.toString());

    const callback = input
      ? await Promise.race([
          redirect.promise,
          input
            .question("Or paste the URL you were redirected to: ")
            .then((value) => new URL(value.trim())),
        ])
      : await redirect.promise;
    const { searchParams } = callback;
    const error = searchParams.get("error");
    const code = searchParams.get("code");
    const clientId = searchParams.get("client_id");

    if (error) throw new Error(`ChatGPT sign-in failed: ${error}`);

    if (searchParams.get("state") !== state || !code || !clientId) {
      throw new Error("ChatGPT sign-in failed: unexpected redirect URL");
    }

    auth.openai = await requestToken(clientId, {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    });
    writeAuth(auth);
    process.stderr.write("\nSigned in with ChatGPT.\n");
  } finally {
    input?.close();
    server.close();
    server.closeAllConnections();
  }
}

export function logout() {
  const auth = readAuth();
  delete auth.openai;
  writeAuth(auth);
}
