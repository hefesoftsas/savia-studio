import { isScreenNavigationIcon } from "@savia/studio-shared/screen-navigation-values";
import { describe, expect, it } from "vitest";
import {
  createStudioSidebarCatalog,
  studioHref,
  studioSidebarChildren,
  isStudioChildActive,
  isStudioNavigationMessage,
  parseStudioSearch,
  summarizeStudioObject,
  studioCollectionCount,
  matchTenantApiBasePath,
  isTenantApiBasePath,
  isStudioPluginScreenActive,
  canLoadStudioSidebarNavigation,
} from "./studio-navigation";

describe("CRM sidebar navigation", () => {
  it("marks named plugin routes active only for the matching path and tenant", () => {
    const routeScreen = { pluginId: "acme.claims", path: "claims/board" };
    expect(
      isStudioPluginScreenActive(
        routeScreen,
        42,
        "/studio/plugins/acme.claims/claims/board",
        "?tenantId=42",
      ),
    ).toBe(true);
    expect(
      isStudioPluginScreenActive(
        routeScreen,
        42,
        "/studio/plugins/acme.claims/claims/intake",
        "?tenantId=42",
      ),
    ).toBe(false);
    expect(
      isStudioPluginScreenActive(
        routeScreen,
        42,
        "/studio/plugins/acme.claims/claims/board",
        "?tenantId=43",
      ),
    ).toBe(false);
  });

  it("allows scoped Studio reads in the platform console for plugin routes", () => {
    const base = {
      hasStudioPermission: false,
      platformConsole: true,
      pathname: "/studio/plugins/acme.claims/claims/board",
    };
    expect(
      canLoadStudioSidebarNavigation({ ...base, search: "?tenantId=42" }),
    ).toBe(true);
    expect(
      canLoadStudioSidebarNavigation({ ...base, search: "?tenantId=0" }),
    ).toBe(false);
    expect(canLoadStudioSidebarNavigation({ ...base, search: "" })).toBe(false);
  });

  it("builds nested CRM routes for objects and studio tools", () => {
    const children = studioSidebarChildren(
      [
        { name: "account", label: "Empresas", count: 0, hidden: false },
        { name: "hidden", label: "Oculto", count: 2, hidden: true },
        { name: "contact", label: "Contactos", count: 4, hidden: false },
      ],
      101,
      "contact",
    );

    expect(children.map((child) => child.label)).toEqual([
      "Empresas",
      "Contactos",
      "Administrar",
    ]);
    expect(children[0]).toMatchObject({
      route: "/studio?tenantId=101&object=account",
      count: 0,
      removeRoute: "/studio?tenantId=101&object=account&view=remove-screen",
    });
    expect(children.find((child) => child.id === "studio:admin")?.route).toBe(
      "/studio?tenantId=101&object=contact&view=admin",
    );
  });

  it("marks the current CRM child from the workspace query", () => {
    const children = studioSidebarChildren(
      [{ name: "account", label: "Empresas", count: 0, hidden: false }],
      9,
    );
    expect(isStudioChildActive(children[0], "tenantId=9&object=account")).toBe(
      true,
    );
    expect(
      isStudioChildActive(
        children[0],
        "tenantId=9&object=account&view=remove-screen",
      ),
    ).toBe(true);
    expect(
      isStudioChildActive(
        children.find((child) => child.id === "studio:admin")!,
        "tenantId=9&object=account&view=screens",
      ),
    ).toBe(true);
  });

  it("does not invent agency business objects for generic domains", () => {
    expect(
      studioSidebarChildren([]).filter((child) => child.group === "objects"),
    ).toEqual([]);
    const children = studioSidebarChildren(
      [{ name: "clientes", label: "Clientes", count: 3, hidden: false }],
      12,
    );
    expect(
      children.filter((child) => child.id === "object:clientes"),
    ).toHaveLength(1);
    expect(children[0]).toMatchObject({
      route: "/studio?tenantId=12&object=clientes",
      count: 3,
    });
  });

  it("parses CRM search params and hrefs without dropping the agency", () => {
    expect(parseStudioSearch("?tenantId=12&object=task&view=create")).toEqual({
      tenantId: 12,
      object: "task",
      view: "create",
    });
    expect(studioHref({ tenantId: 12, object: "task" })).toBe(
      "/studio?tenantId=12&object=task",
    );
  });

  it("accepts navigation catalogs posted by the embedded workspace", () => {
    expect(
      isStudioNavigationMessage({
        type: "savia-studio-navigation",
        objects: [{ name: "task", label: "Tareas", count: 0, hidden: false }],
      }),
    ).toBe(true);
    expect(isStudioNavigationMessage({ type: "other" })).toBe(false);
    expect(
      summarizeStudioObject({
        name: "account",
        label: "Empresas",
        count: "3",
        config: { studio: { screen: { hidden: true } } },
      }),
    ).toEqual({
      name: "account",
      label: "Empresas",
      count: 3,
      hidden: true,
    });
  });

  it("passes each screen's configured sidebar section and icon to its menu item", () => {
    const object = summarizeStudioObject({
      name: "administrar_servicios",
      label: "Administrar servicios",
      config: {
        studio: {
          screen: { section: "administration", icon: "settings-2" },
        },
      },
    });

    expect(object).toMatchObject({
      section: "administration",
      iconCandidate: "settings-2",
    });
    expect(studioSidebarChildren([object!], 0)[0]).not.toHaveProperty("icon");
    expect(
      createStudioSidebarCatalog([object!], 0, isScreenNavigationIcon)()[0],
    ).toMatchObject({
      section: "administration",
      icon: "settings-2",
    });
  });
});

it("keeps tenant scope and distinguishes identical objects across tenants", () => {
  const child = studioSidebarChildren(
    [{ name: "agencias", label: "Agencias", count: 1, hidden: false }],
    0,
  )[0];
  expect(child.route).toBe("/studio?tenantId=0&object=agencias");
  expect(isStudioChildActive(child, "tenantId=4&object=agencias")).toBe(false);
});

it("omits unknown collection counts while preserving explicit zero and positive counts", () => {
  const unknown = summarizeStudioObject({
    name: "contracts",
    label: "Contratos",
  })!;
  const zero = summarizeStudioObject({
    name: "empty",
    label: "Vacía",
    count: 0,
  })!;
  const known = summarizeStudioObject({
    name: "clientes",
    label: "Clientes",
    count: 12,
  })!;
  const children = studioSidebarChildren([unknown, zero, known], 0);
  expect(
    children.find((child) => child.id === "object:contracts")?.count,
  ).toBeUndefined();
  expect(children.find((child) => child.id === "object:empty")?.count).toBe(0);
  expect(children.find((child) => child.id === "object:clientes")?.count).toBe(
    12,
  );
});

it.each([
  { collection: { kind: "crm", sourceId: "salesforce" } },
  { collection: { kind: "postgres", sourceId: "external_db" } },
  { business: "managed-agency" },
])(
  "omits local metadata counts from a source-backed screen $collection",
  (studio) => {
    const object = summarizeStudioObject({
      name: "external_contacts",
      count: 0,
      config: { studio },
    });
    expect(object?.count).toBeUndefined();
  },
);

it("does not turn invalid local count metadata into zero", () => {
  expect(
    summarizeStudioObject({ name: "local", count: "unknown" })?.count,
  ).toBeUndefined();
});

it("uses only the HubSpot total for HubSpot navigation badges", () => {
  const contacts = {
    name: "hubspot_contacts",
    count: 0,
    config: { studio: { collection: { kind: "crm", sourceId: "hubspot" } } },
  };
  expect(summarizeStudioObject(contacts)?.count).toBeUndefined();
  expect(studioCollectionCount(contacts.config.studio, 0, 6)).toBe(6);
  expect(studioCollectionCount(contacts.config.studio, 0, 0)).toBe(0);
});

it("matches agency API bases on the canonical path and the legacy alias", () => {
  expect(matchTenantApiBasePath("/v1/studio/101")).toBe("101");
  expect(matchTenantApiBasePath("/v1/dynamic-crm/101")).toBe("101");
  expect(matchTenantApiBasePath("/v1/data-domains/platform")).toBeUndefined();
  expect(matchTenantApiBasePath("/v1/studio/0")).toBe("0");
  expect(matchTenantApiBasePath(undefined)).toBeUndefined();
  expect(isTenantApiBasePath("/v1/studio/12")).toBe(true);
  expect(isTenantApiBasePath("/v1/dynamic-crm/12")).toBe(true);
  expect(isTenantApiBasePath("/v1/dynamic-crm/test")).toBe(true);
  expect(isTenantApiBasePath("/v1/data-domains/x")).toBe(false);
  expect(isTenantApiBasePath("/v1/studio/0")).toBe(true);
  expect(isTenantApiBasePath(undefined)).toBe(false);
});

it("builds large menus with a bounded number of reads per object", () => {
  let reads = 0;
  const objects = Array.from({ length: 1000 }, (_, index) => ({
    get name() {
      reads++;
      return "screen" + index;
    },
    label: "Screen " + index,
    hidden: index % 2 === 1,
  }));
  const children = studioSidebarChildren(objects, 42);
  expect(children).toHaveLength(501);
  expect(reads).toBeLessThanOrEqual(objects.length * 3);
  const current = parseStudioSearch("?tenantId=42&object=screen998&view=edit");
  expect(
    children
      .filter((child) => isStudioChildActive(child, current))
      .map((child) => child.id),
  ).toEqual(["object:screen998"]);
  expect(isStudioChildActive(children[499], { ...current, tenantId: 43 })).toBe(
    false,
  );
});
