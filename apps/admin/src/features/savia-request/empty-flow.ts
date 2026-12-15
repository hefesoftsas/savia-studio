import type { RequestFlow } from "./types";

export function emptyFlow(): RequestFlow {
  const id = `request-${crypto.randomUUID()}`;
  return {
    id,
    name: "Nuevo flow",
    folderPath: "Mis requests",
    provider: "Personalizado",
    kind: "request",
    description: "",
    input: {},
    variables: [],
    versions: [],
    steps: [
      {
        id: crypto.randomUUID(),
        name: "Nuevo request",
        url: "https://",
        method: "GET",
        headers: { accept: "application/json" },
        body: "",
        bodyType: "none",
        pre: "",
        post: "",
      },
    ],
  };
}
