import { getSessionGeneration } from "@/auth/session-generation";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { ApiClientError, type ApiClient } from "./api-client";
import type { paths } from "./generated/openapi";

type CurrentIdentityResponse =
  paths["/v1/identity/me"]["get"]["responses"][200]["content"]["application/json"];
type IdentityUsersResponse =
  paths["/v1/identity/users"]["get"]["responses"][200]["content"]["application/json"];
type IdentityUser = IdentityUsersResponse["data"][number];

export type AgencyAccessRole =
  "tenant_admin" | "agency_admin" | "operator" | "viewer";
export type SaviaIdentity = CurrentIdentityResponse["data"];
export type ManagedIdentityUser = Omit<IdentityUser, "relationships"> & {
  relationships: {
    memberships: Array<
      Omit<IdentityUser["relationships"]["memberships"][number], "role"> & {
        role: AgencyAccessRole;
        relationships: { agency: { id: string }; tenant?: { id: string } };
      }
    >;
  };
};
export type UserProvisionInput = Omit<
  paths["/v1/identity/users"]["post"]["requestBody"]["content"]["application/json"],
  "membership"
> & {
  membership?: { tenantId?: number; agencyId?: number; role: AgencyAccessRole };
};
export type UserUpdateInput =
  paths["/v1/identity/users/{principalId}"]["patch"]["requestBody"]["content"]["application/json"];

// A single removal can include multiple remote connection revocations.
const USER_DELETION_TIMEOUT_MS = 60_000;

export class IdentityClient {
  private listPromise: Promise<ManagedIdentityUser[]> | null = null;
  private listCache: { data: ManagedIdentityUser[]; timestamp: number } | null =
    null;
  private mePromise: Promise<CurrentIdentityResponse["data"]> | null = null;
  private meCache: {
    data: CurrentIdentityResponse["data"];
    timestamp: number;
  } | null = null;

  constructor(private readonly client: ApiClient) {}

  invalidateList(): void {
    this.listCache = null;
    this.listPromise = null;
  }

  invalidateMe(): void {
    this.meCache = null;
    this.mePromise = null;
  }

  async me(): Promise<CurrentIdentityResponse["data"]> {
    // El HAR muestra /v1/identity/me x2 en el mismo ms (doble montaje en
    // StrictMode): comparte el vuelo y cachea 30s como en list().
    if (this.meCache && Date.now() - this.meCache.timestamp < 30_000) {
      return this.meCache.data;
    }
    if (this.mePromise) {
      return this.mePromise;
    }
    this.mePromise = this.client
      .get<CurrentIdentityResponse>("/v1/identity/me")
      .then((res) => {
        this.meCache = { data: res.data, timestamp: Date.now() };
        this.mePromise = null;
        return res.data;
      })
      .catch((err) => {
        this.mePromise = null;
        throw err;
      });
    return this.mePromise;
  }

  async list(refresh = false): Promise<ManagedIdentityUser[]> {
    if (
      !refresh &&
      this.listCache &&
      Date.now() - this.listCache.timestamp < 30_000
    ) {
      return this.listCache.data;
    }
    if (this.listPromise) {
      return this.listPromise;
    }
    const request: Promise<ManagedIdentityUser[]> = this.client
      .get<IdentityUsersResponse>("/v1/identity/users")
      .then((res) => {
        // An initial query may still be waiting on this request after a write.
        if (this.listPromise !== request) return this.list();
        this.listCache = { data: res.data, timestamp: Date.now() };
        return res.data;
      })
      .finally(() => {
        if (this.listPromise === request) this.listPromise = null;
      });
    this.listPromise = request;
    return request;
  }

  async get(
    principalId: string,
    signal?: AbortSignal,
  ): Promise<ManagedIdentityUser> {
    return (
      await this.client.get<{ data: ManagedIdentityUser }>(
        `/v1/identity/users/${encodeURIComponent(principalId)}`,
        { signal },
      )
    ).data;
  }

  private async writeUser<T>(write: () => Promise<T>): Promise<T> {
    this.invalidateList();
    try {
      return await write();
    } finally {
      // A list read started during the write may have observed the old user.
      this.invalidateList();
    }
  }

  async provision(input: UserProvisionInput): Promise<ManagedIdentityUser> {
    return (
      await this.writeUser(() =>
        this.client.post<{ data: ManagedIdentityUser }>(
          "/v1/identity/users",
          input,
        ),
      )
    ).data;
  }

  async update(
    principalId: string,
    input: UserUpdateInput,
  ): Promise<ManagedIdentityUser> {
    return (
      await this.writeUser(() =>
        this.client.patch<{ data: ManagedIdentityUser }>(
          `/v1/identity/users/${encodeURIComponent(principalId)}`,
          input,
        ),
      )
    ).data;
  }

  async grantMembership(
    principalId: string,
    input: { tenantId?: number; agencyId?: number; role: AgencyAccessRole },
  ): Promise<ManagedIdentityUser> {
    // Load the validator before sending the mutation. A missing chunk must
    // never turn a committed grant into an ambiguous client-side failure.
    const owner = getSessionGeneration();
    const { membershipGrantReceiptSchema } =
      await import("./membership-grant-receipt");
    if (owner !== getSessionGeneration() || getSessionReadsPaused())
      throw new DOMException("Session changed", "AbortError");
    const response = await this.writeUser(() =>
      this.client.post<{ data: ManagedIdentityUser }>(
        `/v1/identity/users/${encodeURIComponent(principalId)}/memberships`,
        input,
        undefined,
        { expectedSuccessStatus: 201 },
      ),
    );
    if (!membershipGrantReceiptSchema.safeParse(response).success) {
      throw new ApiClientError(
        201,
        "UNEXPECTED_SUCCESS_RESPONSE",
        "The API returned an incomplete assignment.",
      );
    }
    return response.data;
  }

  removeMembership(principalId: string, agencyId: number): Promise<void> {
    return this.writeUser(() =>
      this.client.delete(
        `/v1/identity/users/${encodeURIComponent(principalId)}/memberships/${agencyId}`,
      ),
    );
  }

  suspend(principalId: string): Promise<void> {
    return this.writeUser(() =>
      this.client.post(
        `/v1/identity/users/${encodeURIComponent(principalId)}/suspension`,
      ),
    );
  }

  reactivate(principalId: string): Promise<void> {
    return this.writeUser(() =>
      this.client.delete(
        `/v1/identity/users/${encodeURIComponent(principalId)}/suspension`,
      ),
    );
  }

  revokeSessions(principalId: string): Promise<void> {
    return this.client.post(
      `/v1/identity/users/${encodeURIComponent(principalId)}/sessions/revoke`,
    );
  }

  sendPasswordReset(principalId: string): Promise<void> {
    return this.client.post(
      `/v1/identity/users/${encodeURIComponent(principalId)}/password-reset`,
    );
  }

  async startImpersonation(input: {
    targetPrincipalId: string;
    tenantId: number;
    reason?: string;
  }): Promise<CurrentIdentityResponse["data"]> {
    this.invalidateMe();
    this.invalidateList();
    const res = await this.client.post<CurrentIdentityResponse>(
      "/v1/identity/impersonation",
      input,
    );
    return res.data;
  }

  async stopImpersonation(): Promise<CurrentIdentityResponse["data"]> {
    this.invalidateMe();
    this.invalidateList();
    const res = await this.client.request<CurrentIdentityResponse>(
      "/v1/identity/impersonation",
      { method: "DELETE" },
    );
    return res.data;
  }

  remove(principalId: string): Promise<void> {
    return this.writeUser(() =>
      this.client.request<void>(
        `/v1/identity/users/${encodeURIComponent(principalId)}`,
        { method: "DELETE" },
        USER_DELETION_TIMEOUT_MS,
        { expectedSuccessStatus: 204 },
      ),
    );
  }
}
