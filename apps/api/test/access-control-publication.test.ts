import { expect, it } from "vitest";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import {
  loadAccessPolicy,
  replaceAccessAssignments,
  saveAccessRole,
} from "../src/auth/access-repository";
import { createAccessFixture } from "./access-control-fixtures";

const base = "/v1/dynamic-crm/101/api";

it("keeps a scoped cursor across a relabel and invalidates it for a real schema change", async () => {
  const f = await createAccessFixture();
  const admin = await f.actor("agency_admin");
  const role = await saveAccessRole(f.db, admin, {
    scope: "tenant:101",
    name: "project-editor",
    label: "Project editor",
    description: "",
    enabled: true,
    expectedRevision: (await loadAccessPolicy(f.db, admin, "tenant:101"))
      .revision,
    grants: [
      {
        resource: "page:acl_contacts",
        action: "read",
        fields: [],
        predicate: { all: true },
      },
      {
        resource: "collection:acl_contacts",
        action: "read",
        fields: ["name"],
        predicate: { all: true },
      },
      {
        resource: "collection:acl_contacts",
        action: "update",
        fields: ["name"],
        predicate: { all: true },
      },
    ],
  });
  await replaceAccessAssignments(f.db, admin, {
    scope: "tenant:101",
    principalId: f.principalId("viewer"),
    roleIds: [role.id],
    expectedRevision: role.revision,
  });
  const objectPath = base + "/objects/acl_contacts";
  const pullPath = base + "/local-sync/pull/acl_contacts";
  const policyRevision = async () =>
    (await loadAccessPolicy(f.db, await f.actor("viewer"), "tenant:101"))
      .revision;
  const revision = await policyRevision();
  const pull = async (cursor = "") =>
    f.request(
      "viewer",
      101,
      pullPath + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
    );
  const initial = await pull();
  expect(initial.status).toBe(200);
  const { cursor, documents } = (await initial.json()) as {
    cursor: string;
    documents: StudioRecord[];
  };
  expect(documents).toHaveLength(1);
  expect(documents[0]).not.toHaveProperty("commission");
  const response = await f.request("platform_admin", 101, base + "/objects");
  expect(response.status).toBe(200);
  const { data: objects } = (await response.json()) as { data: StudioObject[] };
  const object = objects.find((item) => item.name === "acl_contacts")!;
  const publish = (body: unknown) =>
    f.request("platform_admin", 101, objectPath, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  object.config.fields.name!.label = "Display name";
  const visual = await publish(object);
  expect(visual.status).toBe(200);
  const { data: saved } = (await visual.json()) as { data: StudioObject };
  expect(await policyRevision()).toBe(revision);
  const delta = await pull(cursor);
  expect(delta.status).toBe(200);
  expect(await delta.json()).toMatchObject({ documents: [], removedIds: [] });
  const manifest = await f.request(
    "viewer",
    101,
    base + "/local-sync/manifest",
  );
  expect(await manifest.text()).toContain("Display name");
  const pushed = await f.request(
    "viewer",
    101,
    base + "/local-sync/push/acl_contacts",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-savia-policy-revision": String(revision),
      },
      body: JSON.stringify({
        mutationId: "draft-before-relabel",
        action: "update",
        id: documents[0]!.id,
        baseVersion: documents[0]!._version,
        data: { name: "New name" },
      }),
    },
  );
  expect(pushed.status).toBe(200);
  expect(await pushed.json()).toMatchObject({
    data: { name: "New name", _version: 2 },
  });
  saved.config.fields.name!.required = true;
  const structural = await publish({ ...saved, presentationOnly: true });
  expect(structural.status).toBe(200);
  expect(await policyRevision()).toBe(revision + 1);
  expect((await pull(cursor)).status).toBe(409);
  // A direct or older writer cannot reuse the proof from an earlier version.
  await f.db
    .prepare(
      "UPDATE studio_objects SET config=config WHERE tenant_id=? AND name=?",
    )
    .bind("tenant:101", "acl_contacts")
    .run();
  expect(await policyRevision()).toBe(revision + 2);
});
