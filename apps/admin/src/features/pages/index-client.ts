import { pagesReadCache } from "@/api/pages-read-cache";
import { readPagesList } from "./list-pages";
import { publishPageChange } from "./page-events";
import type { ApiClient } from "@/api/api-client";
import type {
  PageDocument,
  CaptureLinkInput,
  RecordBinding,
  PageSummary,
  PagesArchive,
  PagesImportResult,
} from "./client";

export class PageIndexClient {
  constructor(readonly api: ApiClient) {}
  protected path(id = "") {
    return `/v1/pages${id ? `/${encodeURIComponent(id)}` : ""}`;
  }
  protected async requestInSession<T>(
    request: (signal: AbortSignal) => Promise<T>,
    cache = pagesReadCache(this.api),
  ): Promise<T> {
    try {
      return await request(cache.signal);
    } finally {
      // Retire both successful responses and errors when access changes.
      cache.assertCurrentSession();
    }
  }
  cachedList(q = "") {
    return pagesReadCache(this.api).peek<PageSummary[]>(`list:${q}`);
  }
  cachedDocument(id: string) {
    return pagesReadCache(this.api).peek<PageDocument>(`document:${id}`);
  }
  async list(q = "", force = false) {
    return readPagesList(this.api, q, force);
  }
  async exportAll() {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{ data: PagesArchive }>(`${this.path()}/export`, { signal }),
    );
    return data;
  }
  async importArchive(archive: PagesArchive) {
    const cache = pagesReadCache(this.api);
    const { data } = await this.requestInSession(
      (signal) =>
        this.api.post<{ data: PagesImportResult }>(
          `${this.path()}/import`,
          archive,
          { signal },
        ),
      cache,
    );
    cache.invalidate();
    return data;
  }
  async get(id: string, force = false) {
    return pagesReadCache(this.api).read(
      `document:${id}`,
      async (signal) =>
        (await this.api.get<{ data: PageDocument }>(this.path(id), { signal }))
          .data,
      force,
    );
  }
  async create(input: {
    title: string;
    parentId?: string;
    kind?: "page" | "folder";
    binding?: RecordBinding;
  }) {
    const cache = pagesReadCache(this.api);
    const { data: page } = await this.requestInSession(
      (signal) =>
        this.api.post<{ data: PageDocument }>(this.path(), input, { signal }),
      cache,
    );
    cache.changed(page);
    publishPageChange({ api: this.api, page });
    return page;
  }
  async resolveBinding(input: { title: string; binding: RecordBinding }) {
    return this.create(input);
  }
  async capture(input: CaptureLinkInput) {
    const cache = pagesReadCache(this.api);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const { data: page } = await this.requestInSession(
        (signal) =>
          this.api.post<{ data: PageDocument }>(
            `${this.path()}/capture`,
            input,
            {
              signal: AbortSignal.any([signal, controller.signal]),
            },
          ),
        cache,
      );
      // The capture may also have created the private destination folder.
      cache.invalidate();
      cache.changed(page);
      publishPageChange({ api: this.api });
      return page;
    } finally {
      clearTimeout(timeout);
    }
  }
  async remove(id: string, version: number) {
    const cache = pagesReadCache(this.api);
    await this.requestInSession(
      (signal) =>
        this.api.delete(`${this.path(id)}?version=${version}`, { signal }),
      cache,
    );
    cache.changed(undefined, id);
    publishPageChange({ api: this.api, removedId: id });
  }
}
