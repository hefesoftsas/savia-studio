import { postgresDialect } from "@savia/db/postgres-dialect";
import { sqliteDialect } from "@savia/db/dialect";
import { compileAccessWhere } from "../src/access-query";
import { expect, it } from "vitest";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
import { visibleAccessObject } from "../src/access-middleware";

it("only projects scoped deletion for native record storage", () => {
  const policy: AccessPolicy = {
    principalId: "operator",
    scope: "tenant:10",
    revision: 1,
    grants: [
      {
        id: "delete-record",
        roleId: "operators",
        action: "delete",
        resource: "collection:contacts",
        predicate: { all: true },
        fields: [],
      },
    ],
  };
  const native: StudioObject = {
    name: "contacts",
    label: "Contacts",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
  };
  const managed: StudioObject = {
    ...native,
    config: { ...native.config, studio: { business: "managed-customer" } },
  };
  expect(
    visibleAccessObject(policy, native).config.studio?.capabilities?.delete,
  ).toBe(true);
  expect(
    visibleAccessObject(policy, managed).config.studio?.capabilities?.delete,
  ).toBe(false);
});

it.each([sqliteDialect, postgresDialect])(
  "binds record allowlists by group on $name",
  (dialect) => {
    const groups = [0, 1].map((group) =>
      Array.from(
        { length: 100 },
        (_, index) => "quoted'id-" + group + "-" + index,
      ),
    );
    const policy: AccessPolicy = {
      principalId: "client",
      scope: "tenant:10",
      revision: 1,
      grants: [
        {
          id: "directory",
          roleId: "clients",
          action: "read",
          resource: "collection:contacts",
          fields: ["name"],
          predicate: {
            or: groups.map((group) => ({
              field: "$recordId",
              op: "in" as const,
              values: group.map((literal) => ({ literal })),
            })),
          },
        },
      ],
    };
    const { sql, bindings } = compileAccessWhere(
      policy,
      "collection:contacts",
      "read",
      { $recordId: "id" },
      dialect,
    );
    expect(bindings).toEqual(groups.map((group) => JSON.stringify(group)));
    expect(sql).not.toContain("quoted");
    expect(sql.match(/\?/g)).toHaveLength(2);
  },
);
