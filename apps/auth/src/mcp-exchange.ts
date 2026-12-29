import { parseMcpAddress } from "@savia/tenant-host/mcp-address";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import {
  SAVIA_ACCESS_TOKEN_SESSION_CREATED_AT_CLAIM,
  type OAuthRuntime,
} from "./oauth";

type JwtService = {
  api: {
    getJwks(): Promise<JSONWebKeySet>;
    signJWT(input: {
      body: { payload: Record<string, unknown> };
    }): Promise<{ token: string }>;
  };
};
const prefix = "https://savia.hefesoft.com/";

/** Private service-binding endpoint. The external bearer never reaches the API. */
export async function exchangeMcpToken(
  request: Request,
  runtime: OAuthRuntime,
  auth: JwtService,
): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ") || request.headers.has("dpop"))
    return Response.json({ error: "invalid_token" }, { status: 401, headers });
  const id = request.headers.get("x-savia-mcp-server");
  if (id !== null && !parseMcpAddress(id))
    return Response.json({ error: "invalid_token" }, { status: 401, headers });
  const audience = runtime.apiResource + "/mcp" + (id ? "/" + id : "");
  let claims;
  try {
    claims = (
      await jwtVerify(
        authorization.slice(7),
        createLocalJWKSet(await auth.api.getJwks()),
        {
          issuer: runtime.issuer,
          audience,
          requiredClaims: ["sub", "exp", "scope"],
        },
      )
    ).payload;
    // This endpoint is bearer-only; never remove proof-of-possession binding.
    if (
      (Array.isArray(claims.aud) &&
        claims.aud.some(
          (value) =>
            value !== audience && value !== runtime.issuer + "/oauth2/userinfo",
        )) ||
      claims.cnf !== undefined
    )
      throw new Error("Bound tokens are not supported");
    for (const name of ["email", "name"])
      if (typeof claims[prefix + name] !== "string" || !claims[prefix + name])
        throw new Error("Invalid identity");
    const roles = claims[prefix + "roles"];
    if (
      !claims.sub ||
      !Array.isArray(roles) ||
      roles.some((role) => typeof role !== "string") ||
      typeof claims[prefix + "two-factor-enabled"] !== "boolean" ||
      typeof claims.scope !== "string"
    )
      throw new Error("Invalid identity");
  } catch {
    return Response.json({ error: "invalid_token" }, { status: 401, headers });
  }
  const granted = (claims.scope as string).split(" ");
  // A tenant server can narrow a previously issued token. This hint only
  // removes privilege and never adds a scope to the verified bearer.
  const readOnly =
    id !== null && request.headers.get("x-savia-mcp-read-only") === "1";
  if (!granted.includes("savia.api.read"))
    return Response.json(
      { error: "insufficient_scope" },
      { status: 403, headers },
    );
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(claims.exp!, now + 120);
  const sessionCreatedAt = claims[SAVIA_ACCESS_TOKEN_SESSION_CREATED_AT_CLAIM];
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        iss: runtime.issuer,
        aud: runtime.apiResource,
        sub: claims.sub,
        iat: now,
        exp,
        jti: crypto.randomUUID(),
        scope: ["savia.api.read", "savia.api.write"]
          .filter(
            (scope) =>
              granted.includes(scope) &&
              !(readOnly && scope === "savia.api.write"),
          )
          .join(" "),
        ...Object.fromEntries(
          ["email", "name", "roles", "two-factor-enabled"].map((name) => [
            prefix + name,
            claims[prefix + name],
          ]),
        ),
        ...(sessionCreatedAt === undefined
          ? {}
          : {
              [SAVIA_ACCESS_TOKEN_SESSION_CREATED_AT_CLAIM]: sessionCreatedAt,
            }),
      },
    },
  });
  return Response.json(
    { access_token: token, token_type: "Bearer", expires_in: exp - now },
    { headers },
  );
}
