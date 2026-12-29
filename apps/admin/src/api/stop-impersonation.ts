import type { ApiClient } from "./api-client";
import type { paths } from "./generated/openapi";

type ImpersonationExit =
  paths["/v1/identity/impersonation"]["delete"]["responses"][200]["content"]["application/json"];

// The session banner must be able to end impersonation without loading user
// management, including when a navigation chunk cannot be fetched.
export async function stopImpersonation(client: ApiClient) {
  const response = await client.request<ImpersonationExit>(
    "/v1/identity/impersonation",
    { method: "DELETE" },
  );
  return response.data;
}
