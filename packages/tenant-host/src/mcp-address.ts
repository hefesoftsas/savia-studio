/** A handle is descriptive only. The random, non-reusable ID binds the audience. */
export const mcpHandlePattern = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const mcpIdPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function parseMcpAddress(address: string) {
  const parts = address.split("/");
  const handle = parts.length === 2 ? parts[0] : "";
  const id = parts.at(-1)!;
  if (
    parts.length > 2 ||
    (parts.length === 2 && !mcpHandlePattern.test(handle)) ||
    !mcpIdPattern.test(id)
  )
    return;
  return { handle, id };
}

export function mcpAddress(id: string, handle: string) {
  return handle ? handle + "/" + id : id;
}
