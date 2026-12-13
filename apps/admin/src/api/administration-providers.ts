import type { ApiClient } from "./api-client";
import { IdentityClient } from "./identity-client";
import { createIdentityUserDataProvider } from "./identity-user-data-provider";
import { createTenantDataProvider } from "./tenant-data-provider";

export function createAdministrationProviders(client: ApiClient) {
  return {
    tenants: createTenantDataProvider(client),
    users: createIdentityUserDataProvider(new IdentityClient(client)),
  };
}
