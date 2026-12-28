import type { ApiClient } from "@/api/api-client";
import type { PageSummary } from "@savia/studio-shared/pages";
import { pagesReadCache } from "@/api/pages-read-cache";

// The authenticated shell can warm the list before the editor, sharing and
// file clients load. Both reads use the same session and denial handling.
export async function readPagesList(api: ApiClient, q = "", force = false) {
  return pagesReadCache(api).read(
    `list:${q}`,
    async (signal) =>
      (
        await api.get<{ data: PageSummary[] }>(
          `/v1/pages?q=${encodeURIComponent(q)}`,
          { signal },
        )
      ).data,
    force,
  );
}
