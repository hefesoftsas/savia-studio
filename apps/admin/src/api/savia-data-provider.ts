import type { DataProvider } from "ra-core";
import type { ApiClient } from "./api-client";
import type { IdentityUserDataProvider } from "./identity-user-data-provider";
import type { createAdministrationProviders } from "./administration-providers";
import { getSessionGeneration } from "../auth/session-generation";
import { getSessionReadsPaused } from "../auth/logout-progress";
import {
  resourceLocator,
  toSaviaRecord,
  type PublicDocument,
  type PublicDocumentPage,
  type SaviaRecord,
} from "./domain-types";

function collectionPath(resource: string): string {
  const { domain, collection } = resourceLocator(resource);
  return `/v1/${encodeURIComponent(domain)}/${encodeURIComponent(collection)}`;
}

function unsupported(operation: string): never {
  throw new Error(
    `${operation} is not available. Savia publishes business commands instead of generic CRUD mutations.`,
  );
}

export function createSaviaDataProvider(
  client: ApiClient,
): DataProvider &
  Pick<
    IdentityUserDataProvider,
    | "grantMembership"
    | "removeMembership"
    | "suspend"
    | "reactivate"
    | "revokeSessions"
    | "sendPasswordReset"
    | "startImpersonation"
  > {
  type Providers = ReturnType<typeof createAdministrationProviders>;
  let providers: Providers | undefined;
  async function administration<T>(run: (current: Providers) => Promise<T>) {
    if (getSessionReadsPaused())
      throw new DOMException("Session paused", "AbortError");
    if (!providers) {
      // An operation requested before a session or tenant switch must never
      // start under the new credentials after the module finishes loading.
      const generation = getSessionGeneration();
      let changed = false;
      const invalidate = () => {
        changed = true;
      };
      window.addEventListener("savia:active-tenant-changed", invalidate);
      try {
        const module = await import("./administration-providers");
        if (
          changed ||
          generation !== getSessionGeneration() ||
          getSessionReadsPaused()
        )
          throw new DOMException("Session changed", "AbortError");
        providers ??= module.createAdministrationProviders(client);
      } finally {
        window.removeEventListener("savia:active-tenant-changed", invalidate);
      }
    }
    return run(providers);
  }

  return {
    async getList(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.getList(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.getList(resource, params));
      }
      const page = params.pagination?.page ?? 1;
      const perPage = params.pagination?.perPage ?? 20;
      const offset = (page - 1) * perPage;
      const query = new URLSearchParams({
        limit: String(perPage),
        offset: String(offset),
      });
      const response = await client.get<PublicDocumentPage>(
        `${collectionPath(resource)}?${query.toString()}`,
        { signal: params.signal },
      );
      return {
        data: response.data.map(toSaviaRecord),
        pageInfo: {
          hasNextPage: response.data.length === perPage,
          hasPreviousPage: offset > 0,
        },
      };
    },

    async getOne(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.getOne(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.getOne(resource, params));
      }
      const response = await client.get<PublicDocument>(
        `${collectionPath(resource)}/${encodeURIComponent(String(params.id))}`,
        { signal: params.signal },
      );
      return { data: toSaviaRecord(response) };
    },

    async getMany(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.getMany(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.getMany(resource, params));
      }
      const records = await Promise.all(
        params.ids.map((id) =>
          client
            .get<PublicDocument>(
              `${collectionPath(resource)}/${encodeURIComponent(String(id))}`,
              { signal: params.signal },
            )
            .then(toSaviaRecord),
        ),
      );
      return { data: records };
    },

    async getManyReference(resource, params) {
      return unsupported("getManyReference");
    },

    async create(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.create(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.create(resource, params));
      }
      return unsupported("create");
    },

    async update(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.update(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.update(resource, params));
      }
      return unsupported("update");
    },

    async updateMany(resource, params) {
      return unsupported("updateMany");
    },

    async delete(resource, params) {
      if (resource === "tenants")
        return administration(({ tenants }) =>
          tenants.delete(resource, params),
        );
      if (resource === "users") {
        return administration(({ users }) => users.delete(resource, params));
      }
      return unsupported("delete");
    },

    async deleteMany(resource, params) {
      return unsupported("deleteMany");
    },
    grantMembership: (...args) =>
      administration(({ users }) => users.grantMembership(...args)),
    removeMembership: (...args) =>
      administration(({ users }) => users.removeMembership(...args)),
    suspend: (...args) => administration(({ users }) => users.suspend(...args)),
    reactivate: (...args) =>
      administration(({ users }) => users.reactivate(...args)),
    revokeSessions: (...args) =>
      administration(({ users }) => users.revokeSessions(...args)),
    sendPasswordReset: (...args) =>
      administration(({ users }) => users.sendPasswordReset(...args)),
    startImpersonation: (...args) =>
      administration(({ users }) => users.startImpersonation(...args)),
  } as DataProvider &
    Pick<
      IdentityUserDataProvider,
      | "grantMembership"
      | "removeMembership"
      | "suspend"
      | "reactivate"
      | "revokeSessions"
      | "sendPasswordReset"
      | "startImpersonation"
    >;
}

export type { SaviaRecord };
