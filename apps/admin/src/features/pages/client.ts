import { pagesReadCache } from "@/api/pages-read-cache";
import { publishPageChange } from "./page-events";
import type { ApiClient } from "@/api/api-client";
import { readResponseBodyWithInactivityTimeout } from "@/api/response-body-timeout";
import type { Value } from "platejs";
import type {
  PageSummary,
  PageShare,
  PageRevision,
  PageFile,
  PageBinding,
  PagesArchive,
  PagesImportResult,
} from "@savia/studio-shared/pages";
export type {
  PageSummary,
  PageShare,
  PageRevision,
  PageFile,
  PagesArchive,
  PagesImportResult,
} from "@savia/studio-shared/pages";
export type RecordBinding = PageBinding;
export type PageDocument = PageSummary & { content: Value };
export type PagePublicLink = {
  shortUrl?: string | null;
  id: string;
  path: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
};
export type CaptureLinkInput = {
  captureId: string;
  title: string;
  url: string;
  note?: string;
  parentId?: string;
  folderTitle?: string;
};
export class PagesClient {
  constructor(readonly api: ApiClient) {}
  private path(id = "") {
    return `/v1/pages${id ? `/${encodeURIComponent(id)}` : ""}`;
  }
  private async requestInSession<T>(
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
    return pagesReadCache(this.api).read(
      `list:${q}`,
      async (signal) =>
        (
          await this.api.get<{ data: PageSummary[] }>(
            `${this.path()}?q=${encodeURIComponent(q)}`,
            { signal },
          )
        ).data,
      force,
    );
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
  async readForSaveRecovery(id: string) {
    const cache = pagesReadCache(this.api);
    const page = await cache.readCurrent(
      async (signal) =>
        (
          await this.api.get<{ data: PageDocument }>(this.path(id), {
            signal,
            cache: "no-store",
          })
        ).data,
    );
    return { page, confirm: () => this.confirmSave(cache, page) };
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
  async save(
    id: string,
    input: { title: string; content: Value; version: number },
  ) {
    const cache = pagesReadCache(this.api);
    const { data: page } = await this.requestInSession(
      (signal) =>
        this.api.put<{ data: PageDocument }>(this.path(id), input, { signal }),
      cache,
    );
    this.confirmSave(cache, page);
    return page;
  }
  private confirmSave(
    cache: ReturnType<typeof pagesReadCache>,
    page: PageDocument,
  ) {
    cache.changed(page);
    publishPageChange({ api: this.api, page });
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
  async revisions(id: string) {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{ data: PageRevision[] }>(`${this.path(id)}/revisions`, {
        signal,
      }),
    );
    return data;
  }
  async clearHistory(id: string, version: number) {
    await this.requestInSession((signal) =>
      this.api.delete(`${this.path(id)}/revisions?version=${version}`, {
        signal,
      }),
    );
  }
  async revision(id: string, version: number) {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{ data: { title: string; content: Value } }>(
        `${this.path(id)}/revisions/${version}`,
        { signal },
      ),
    );
    return data;
  }
  async restore(id: string, revision: number, version: number) {
    const cache = pagesReadCache(this.api);
    const { data: page } = await this.requestInSession(
      (signal) =>
        this.api.post<{ data: PageDocument }>(
          `${this.path(id)}/restore`,
          { revision, version },
          { signal },
        ),
      cache,
    );
    cache.changed(page);
    publishPageChange({ api: this.api, page });
    return page;
  }
  async members() {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{
        data: Array<{
          principalId: string;
          displayName: string;
          email: string;
        }>;
      }>(`${this.path()}/members`, { signal }),
    );
    return data;
  }
  async shares(id: string) {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{
        data: { rootId: string; version: number; shares: PageShare[] };
      }>(`${this.path(id)}/shares`, { signal }),
    );
    return data;
  }
  async share(id: string, shares: PageShare[], version: number) {
    const cache = pagesReadCache(this.api);
    const result = await this.requestInSession(
      (signal) =>
        this.api.put(
          `${this.path(id)}/shares`,
          { shares, version },
          { signal },
        ),
      cache,
    );
    cache.invalidate();
    publishPageChange({ api: this.api });
    return result;
  }
  async publicLinks(id: string) {
    const { data } = await this.requestInSession((signal) =>
      this.api.get<{ data: PagePublicLink[] }>(
        `${this.path(id)}/public-links`,
        { signal },
      ),
    );
    return data;
  }
  async shortenPublicLink(id: string, linkId: string) {
    const { data } = await this.requestInSession((signal) =>
      this.api.post<{ data: { shortUrl: string } }>(
        `${this.path(id)}/public-links/${encodeURIComponent(linkId)}/short-url`,
        {},
        { signal },
      ),
    );
    return data;
  }
  async createPublicLink(id: string, expiresAt?: string | null) {
    const { data } = await this.requestInSession((signal) =>
      this.api.post<{ data: PagePublicLink }>(
        `${this.path(id)}/public-links`,
        { ...(expiresAt ? { expiresAt } : {}) },
        { signal },
      ),
    );
    return data;
  }
  async revokePublicLink(id: string, linkId: string) {
    return this.requestInSession((signal) =>
      this.api.request(
        `${this.path(id)}/public-links/${encodeURIComponent(linkId)}`,
        { method: "DELETE", signal },
      ),
    );
  }
  async upload(id: string, file: File, signal?: AbortSignal) {
    const sessionSignal = pagesReadCache(this.api).signal;
    const requestSignal = signal
      ? AbortSignal.any([sessionSignal, signal])
      : sessionSignal;
    const body = new FormData();
    body.append("file", file);
    const { data } = await this.api.request<{ data: PageFile }>(
      `${this.path(id)}/files`,
      { method: "POST", body, signal: requestSignal },
      300_000,
    );
    requestSignal.throwIfAborted();
    return data;
  }
  async file(id: string, fileId: string, signal?: AbortSignal): Promise<Blob> {
    const sessionSignal = pagesReadCache(this.api).signal;
    const requestSignal = signal
      ? AbortSignal.any([sessionSignal, signal])
      : sessionSignal;
    const response = await this.api.requestResponse(
      `${this.path(id)}/files/${encodeURIComponent(fileId)}`,
      { signal: requestSignal },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("File unavailable");
    }
    const blob = await readResponseBodyWithInactivityTimeout(
      response,
      (input) => input.blob(),
      requestSignal,
    );
    requestSignal.throwIfAborted();
    return blob;
  }
}
