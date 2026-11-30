import { ApiReferenceReact } from "@scalar/api-reference-react";
import { useSaviaRequestWorkspace } from "./savia-request-provider";

const openApiRoot = "/v1/savia-request/api/openapi.json";

export function SaviaRequestDocs() {
  const { scope } = useSaviaRequestWorkspace();
  if (!scope) return null;
  const url = `${openApiRoot}?tenant=${encodeURIComponent(scope)}`;
  return (
    <section className="mx-auto min-h-0 w-full max-w-screen-2xl py-2">
      <ApiReferenceReact
        key={url}
        configuration={{
          url,
          hideClientButton: true,
          hideTestRequestButton: true,
          theme: "purple",
        }}
      />
    </section>
  );
}
