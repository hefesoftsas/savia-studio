import type { Env } from "./env";
import type { Step, Variable } from "./types";
import { privateRecord } from "./private-record";
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (value: string) =>
  encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
type Tokens = { access: string; refresh?: string; expires: number };
export async function pkce(
  env: Env,
  scope: string,
  actor: string,
  started: number,
  flowId: string,
  step: Step,
  vars: Variable[],
  environment?: string,
) {
  const oauth = step.oauth;
  const client = vars.find(
    (v) => v.key === oauth?.clientIdKey && !v.secret,
  )?.value;
  if (
    !client ||
    !oauth?.authorizationUrl ||
    !oauth.redirectUri ||
    !actor ||
    step.url.includes("{{") ||
    !step.url.startsWith("https://")
  )
    throw new Error(
      "Proveedor OAuth requiere URL HTTPS fija, cliente público y sesión.",
    );
  const { authorizationUrl, redirectUri, tokenUrl } = oauth;
  const id = await hash(
    JSON.stringify([flowId, step.id, step.url, client, oauth, environment]),
  );
  const record = (key: string) =>
    privateRecord(env, scope, actor, key, started);
  const tokens = record("tokens:" + id);
  async function exchange(
    params: URLSearchParams,
    previous?: string,
    signal?: AbortSignal,
  ) {
    params.set("client_id", client!);
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch(
      new Request(tokenUrl, {
        method: "POST",
        body: params,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }),
    );
    if (!response.ok)
      throw new Error("Proveedor OAuth rechazó el intercambio.");
    const data = (await response.json()) as Record<string, unknown>;
    if (
      typeof data.access_token !== "string" ||
      !data.access_token ||
      String(data.token_type).toLowerCase() !== "bearer"
    )
      throw new Error("Proveedor OAuth sin token válido.");
    const ttl = Number(data.expires_in ?? 300);
    if (!Number.isFinite(ttl) || ttl <= 0)
      throw new Error("Proveedor OAuth sin vigencia válida.");
    await tokens.write({
      access: data.access_token,
      refresh:
        typeof data.refresh_token === "string" ? data.refresh_token : previous,
      expires: Date.now() + ttl * 1000,
    });
    return data.access_token;
  }
  return {
    async begin() {
      const state = random(),
        verifier = random();
      await record("pending:" + id).write({
        state,
        verifier,
        expires: Date.now() + 600000,
      });
      const url = new URL(authorizationUrl);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: client,
        redirect_uri: redirectUri,
        state,
        code_challenge: await hash(verifier),
        code_challenge_method: "S256",
        ...(oauth.scope ? { scope: oauth.scope } : {}),
      }).toString();
      return url.href;
    },
    async finish(callback: string) {
      const url = new URL(callback),
        code = url.searchParams.get("code");
      const pending = record("pending:" + id);
      const entry = await pending.read<{
        state: string;
        verifier: string;
        expires: number;
      }>();
      if (
        !entry ||
        entry.expires <= Date.now() ||
        !code ||
        url.searchParams.get("state") !== entry.state ||
        url.origin + url.pathname !== new URL(redirectUri).href ||
        url.username ||
        url.password ||
        url.hash ||
        !(await pending.remove())
      )
        throw new Error("Respuesta OAuth inválida o expirada.");
      await exchange(
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          code_verifier: entry.verifier,
        }),
      );
    },
    async token(signal?: AbortSignal) {
      const current = await tokens.read<Tokens>();
      if (current && current.expires > Date.now() + 30000)
        return current.access;
      if (!current?.refresh)
        throw new Error("Proveedor OAuth requiere autorización.");
      return exchange(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: current.refresh,
        }),
        current.refresh,
        signal,
      );
    },
    async disconnect() {
      await tokens.remove();
      await record("pending:" + id).remove();
    },
  };
}
