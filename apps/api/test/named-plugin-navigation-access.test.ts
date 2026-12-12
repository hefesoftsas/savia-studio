import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createAccessFixture } from "./access-control-fixtures";

const pluginId = "example.namedroutes";
const version = "1.0.0";
let fixture: Awaited<ReturnType<typeof createAccessFixture>>;

beforeAll(async () => {
  fixture = await createAccessFixture();
  const manifest = {
    format: "savia.extension",
    formatVersion: 1,
    id: pluginId,
    version,
    label: "Named route fixture",
    description: "",
    requires: [],
    apiVersion: 1,
  };
  const store = {
    format: "savia.store",
    formatVersion: 1,
    actions: [],
    connectors: [],
    collections: [],
    monitors: [],
    bundles: [],
    widgets: [],
    screens: [
      {
        id: "route_one",
        path: "routes/route-one",
        label: "Route one",
        object: "acl_contacts",
        hidden: false,
      },
    ],
  };
  await env.DB.prepare(
    `INSERT OR REPLACE INTO plugin_store_artifacts
       (tenant_id,id,version,manifest,entry_js,sha256,size_bytes,store_json)
     VALUES ('tenant:101',?,?,?,'export default {}','test-sha',1,?)`,
  )
    .bind(pluginId, version, JSON.stringify(manifest), JSON.stringify(store))
    .run();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO studio_extension_installations
       (tenant_id,id,version,enabled,manifest)
     VALUES ('tenant:101',?,?,1,?)`,
  )
    .bind(pluginId, version, JSON.stringify(manifest))
    .run();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO crm_collection_bindings
       (tenant_id,object_name,source_id,resource,config)
     VALUES ('tenant:101','acl_contacts','hubspot','contacts',?)`,
  )
    .bind(
      JSON.stringify({
        kind: "crm",
        provider: "hubspot",
        accessScope: "tenant",
      }),
    )
    .run();
});

describe("named plugin navigation access", () => {
  it("limits shared-CRM roles to server-shared objects, not named plugin routes", async () => {
    const manager = await fixture.request(
      "agency_admin",
      101,
      "/v1/studio/101/api/objects",
    );
    expect(manager.status).toBe(200);
    const managerBody = (await manager.json()) as {
      pluginNavigation?: { routeScreens?: Array<{ id: string }> };
    };
    expect(managerBody.pluginNavigation?.routeScreens).toEqual([
      expect.objectContaining({
        pluginId,
        id: "route_one",
        object: "acl_contacts",
      }),
    ]);

    const sharedReader = await fixture.request(
      "operator",
      101,
      "/v1/studio/101/api/objects",
    );
    expect(sharedReader.status).toBe(200);
    const readerBody = (await sharedReader.json()) as {
      data: Array<{ name: string }>;
      pluginNavigation?: { routeScreens?: Array<{ id: string }> };
    };
    expect(readerBody.data.map(({ name }) => name)).toContain("acl_contacts");
    expect(readerBody.pluginNavigation?.routeScreens).toBeUndefined();

    const foreignTenant = await fixture.request(
      "agency_admin",
      102,
      "/v1/studio/102/api/objects",
    );
    expect(foreignTenant.status).toBe(200);
    const foreignBody = (await foreignTenant.json()) as {
      pluginNavigation?: { routeScreens?: Array<{ id: string }> };
    };
    expect(foreignBody.pluginNavigation?.routeScreens ?? []).toEqual([]);
  });
});
