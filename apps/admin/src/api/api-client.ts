import { getSessionGeneration } from "../auth/session-generation";
import { getSessionReadsPaused } from "../auth/logout-progress";
import {
  REQUEST_TIMEOUT_MS,
  RequestTimeoutError,
  withRequestTimeout,
} from "./request-timeout";
import {
  isJsonMediaType,
  problemMessage,
  responseMediaType,
} from "./response-media-type";
import { retryDeadline } from "./retry-after";

export type AccessTokenSource = {
  getAccessToken(): Promise<string | null>;
};

export type ApiClientOptions = {
  baseUrl: string;
  tokenSource: AccessTokenSource;
  fetcher?: typeof fetch;
  onWorkspaceMismatch?: (details: unknown) => void;
};

type ApiErrorEnvelope = {
  error?: string | { code?: string; message?: string };
};

type ApiResponseOptions = { expectedSuccessStatus?: number };

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly retryAt?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

function requestUrl(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl.replace(/\/$/, "")}/`).toString();
}

async function responseBody(
  response: Response,
  mediaType: string,
  signal: AbortSignal,
  expectedSuccessStatus: number | undefined,
): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  if (response.ok && response.body && mediaType === "text/html") {
    void response.body.cancel().catch(() => undefined);
    throw new ApiClientError(
      response.status,
      "UNEXPECTED_HTML_RESPONSE",
      "The API returned a web page instead of data.",
    );
  }
  if (!isJsonMediaType(mediaType)) return null;
  try {
    return await response.json();
  } catch (error) {
    if (
      response.ok &&
      expectedSuccessStatus !== undefined &&
      !signal.aborted &&
      (error instanceof SyntaxError || error instanceof TypeError)
    ) {
      throw new ApiClientError(
        response.status,
        "UNEXPECTED_SUCCESS_RESPONSE",
        "The API returned invalid success data.",
      );
    }
    if (response.ok || signal.aborted) throw error;
    return null;
  }
}

function jsonHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  if (!result.has("Content-Type"))
    result.set("Content-Type", "application/json");
  return result;
}

function catalogReadsPaused() {
  return getSessionReadsPaused() || globalThis.navigator?.onLine === false;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly tokenSource: AccessTokenSource;
  private readonly fetcher: typeof fetch;
  private readonly onWorkspaceMismatch?: ApiClientOptions["onWorkspaceMismatch"];

  constructor({
    baseUrl,
    tokenSource,
    fetcher,
    onWorkspaceMismatch,
  }: ApiClientOptions) {
    this.onWorkspaceMismatch = onWorkspaceMismatch;
    this.baseUrl = baseUrl;
    this.tokenSource = tokenSource;
    this.fetcher = fetcher ?? ((input, init) => globalThis.fetch(input, init));
  }

  withHeader(name: string, value: string): ApiClient {
    return new ApiClient({
      baseUrl: this.baseUrl,
      tokenSource: this.tokenSource,
      onWorkspaceMismatch: this.onWorkspaceMismatch,
      fetcher: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set(name, value);
        return this.fetcher(input, { ...init, headers });
      },
    });
  }

  async get<T>(path: string, init?: RequestInit): Promise<T> {
    return this.request<T>(path, { ...init, method: "GET" });
  }

  async post<T>(
    path: string,
    body?: unknown,
    init?: RequestInit,
    options?: ApiResponseOptions,
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        ...init,
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: jsonHeaders(init?.headers),
      },
      undefined,
      options,
    );
  }

  async postForm<T>(
    path: string,
    body: FormData,
    init?: RequestInit,
  ): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.delete("Content-Type");
    return this.request<T>(path, {
      ...init,
      method: "POST",
      body,
      headers,
    });
  }

  async patch<T>(path: string, body?: unknown, init?: RequestInit): Promise<T> {
    return this.request<T>(path, {
      ...init,
      method: "PATCH",
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: jsonHeaders(init?.headers),
    });
  }

  async put<T>(
    path: string,
    body?: unknown,
    init?: RequestInit,
    options?: ApiResponseOptions,
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        ...init,
        method: "PUT",
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: jsonHeaders(init?.headers),
      },
      undefined,
      options,
    );
  }

  async delete(path: string, init?: RequestInit): Promise<void> {
    await this.request<undefined>(path, { ...init, method: "DELETE" });
  }

  async requestResponse(
    path: string,
    init: RequestInit = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    const { response } = await this.requestResponseWithBody(
      path,
      init,
      async (result) => result,
      timeoutMs,
    );
    return response;
  }

  /** Keeps the request timeout active while consuming the response body. */
  async requestResponseWithBody<T>(
    path: string,
    init: RequestInit,
    consume: (response: Response) => Promise<T>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<{ response: Response; body: T }> {
    const generation = getSessionGeneration();
    const token = await this.getAccessToken(init.signal);
    return withRequestTimeout(
      async (signal) => {
        const response = await this.fetchResponse(path, init, signal, token);
        // Downloads and embedded modules also receive JSON denials. Inspect
        // only the denial and leave the original response for the consumer.
        if (
          this.onWorkspaceMismatch &&
          token &&
          response.status === 403 &&
          isJsonMediaType(responseMediaType(response))
        ) {
          const details = await response
            .clone()
            .json()
            .catch(() => null);
          this.checkWorkspaceMismatch(path, details, signal, generation);
        }
        const body = await consume(response);
        return { response, body };
      },
      timeoutMs,
      init.signal,
    );
  }

  async request<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
    { expectedSuccessStatus }: ApiResponseOptions = {},
  ): Promise<T> {
    const generation = getSessionGeneration();
    let rejectedResponse:
      { status: number; statusText: string; retryAt?: number } | undefined;
    try {
      const token = await this.getAccessToken(init.signal);
      return await withRequestTimeout(
        async (signal) => {
          const response = await this.fetchResponse(path, init, signal, token);
          if (
            response.ok &&
            expectedSuccessStatus !== undefined &&
            response.status !== expectedSuccessStatus
          ) {
            void response.body?.cancel().catch(() => undefined);
            throw new ApiClientError(
              response.status,
              "UNEXPECTED_SUCCESS_RESPONSE",
              "The API returned an unexpected success response.",
            );
          }
          const mediaType = responseMediaType(response);
          const retryAt = retryDeadline(response, {
            includeServiceUnavailable: true,
          });
          if (!response.ok)
            rejectedResponse = {
              status: response.status,
              statusText: response.statusText,
              retryAt,
            };
          const body = await responseBody(
            response,
            mediaType,
            signal,
            expectedSuccessStatus,
          );
          if (!response.ok) {
            const envelope = body as ApiErrorEnvelope | null;
            const serverError = envelope?.error;
            if (response.status === 403 && token)
              this.checkWorkspaceMismatch(path, body, signal, generation);
            throw new ApiClientError(
              response.status,
              serverError && typeof serverError === "object"
                ? (serverError.code ?? `HTTP_${response.status}`)
                : `HTTP_${response.status}`,
              typeof serverError === "string"
                ? serverError
                : (serverError?.message ??
                    (mediaType === "application/problem+json"
                      ? problemMessage(body)
                      : undefined) ??
                    (response.statusText || "Request failed")),
              body,
              retryAt,
            );
          }
          return body as T;
        },
        timeoutMs,
        init.signal,
      );
    } catch (error) {
      if (error instanceof RequestTimeoutError) {
        if (rejectedResponse) {
          const { status, statusText, retryAt } = rejectedResponse;
          throw new ApiClientError(
            status,
            `HTTP_${status}`,
            statusText || "Request failed",
            null,
            retryAt,
          );
        }
        throw new ApiClientError(0, "REQUEST_TIMEOUT", error.message, {
          timeoutMs: error.timeoutMs,
        });
      }
      throw error;
    }
  }

  private checkWorkspaceMismatch(
    path: string,
    details: unknown,
    signal: AbortSignal,
    generation: number,
  ) {
    const error = (details as ApiErrorEnvelope | null)?.error;
    if (
      this.onWorkspaceMismatch &&
      typeof error === "object" &&
      error?.code === "TENANT_HOST_MISMATCH" &&
      !signal.aborted &&
      !getSessionReadsPaused() &&
      generation === getSessionGeneration() &&
      new URL(requestUrl(this.baseUrl, path)).origin ===
        new URL(this.baseUrl).origin
    )
      this.onWorkspaceMismatch(details);
  }

  private async fetchResponse(
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    token: string | null,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);

    const send = (requestSignal: AbortSignal) =>
      this.fetcher(requestUrl(this.baseUrl, path), {
        ...init,
        signal: requestSignal,
        credentials: init.credentials ?? "include",
        headers,
      });
    if (
      (init.method ?? "GET").toUpperCase() !== "GET" ||
      init.cache === "no-store" ||
      !/^\/v1\/studio\/\d+\/api\/objects$/.test(path) ||
      typeof AbortSignal.any !== "function" ||
      catalogReadsPaused()
    )
      return send(signal);

    // Cold Studio and its sidebar can stall before receiving any headers.
    // Keep the original deadline, token and tenant for both attempts. Once
    // headers arrive, the outer signal still controls body consumption.
    const generation = getSessionGeneration();
    let firstAttempt: AbortSignal | undefined;
    try {
      return await withRequestTimeout(
        (attempt) => {
          firstAttempt = attempt;
          return send(AbortSignal.any([signal, attempt]));
        },
        5_000,
        signal,
      );
    } catch (error) {
      if (
        !(error instanceof RequestTimeoutError) ||
        firstAttempt?.reason !== error ||
        signal.aborted ||
        generation !== getSessionGeneration() ||
        catalogReadsPaused()
      )
        throw error;
      return send(signal);
    }
  }

  private getAccessToken(signal?: AbortSignal | null): Promise<string | null> {
    return withRequestTimeout(
      () => this.tokenSource.getAccessToken(),
      REQUEST_TIMEOUT_MS,
      signal,
    );
  }
}
