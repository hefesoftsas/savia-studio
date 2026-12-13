import { migrationStatements } from "./migration-statements";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import { createStudioApp } from "../src/index";
import type { Env } from "../src/context";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env["Bindings"]>>>;
const copy = vi.fn(async (_input: { content: Uint8Array }) => ({
  id: "remote",
  name: "proposal.docx",
  webUrl: "https://onedrive.live.com/example",
}));
const send = vi.fn(
  async (_input: {
    connectionKey: string;
    to: string[];
    subject: string;
    body: string;
    file: { name: string; mimeType: string; content: Uint8Array };
    additionalFiles?: Array<{
      name: string;
      mimeType: string;
      content: Uint8Array;
    }>;
  }) => undefined,
);
const payloads = new Map<string, Record<string, unknown>>();
const bridge = {
  connections: async () => [
    {
      id: "connection-1",
      provider: "onedrive_personal" as const,
      status: "connected",
      externalAccountLabel: "user@example.test",
    },
    {
      id: "outlook-1",
      provider: "outlook" as const,
      status: "connected",
      externalAccountLabel: "user@example.test",
    },
  ],
  folders: async () => [],
  saveCopy: copy,
  sendEmail: send,
  seal: async (id: string, payload: Record<string, unknown>) => {
    payloads.set(id, payload);
    return "encrypted-token";
  },
  unseal: async (id: string, token: string) => {
    if (token !== "encrypted-token" || !payloads.has(id))
      throw new Error("invalid");
    return payloads.get(id)!;
  },
};
const app = createStudioApp("tenant:1", {
  principalId: "editor-1",
  documentDelivery: bridge,
});
const req = (path: string, body?: unknown, instance = app) =>
  instance.request(
    "http://localhost/api/file/doc-1/delivery" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
    platform.env,
  );
const prepare = async () => {
  const r = await req("/prepare", {
    action: "onedrive",
    connectionKey: "connection-1",
    version: 1,
    provider: "onedrive_personal",
    name: "proposal.docx",
  });
  expect(r.status).toBe(200);
  return ((await r.json()) as any).data;
};
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync("migrations/" + name, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:1','proposals','Proposals','','{"fields":{}}')`,
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES ('record-1','tenant:1','proposals','{}')`,
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES ('doc-1','tenant:1','proposals','record-1','proposal.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',4,'document-1')`,
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES ('doc-2','tenant:1','proposals','record-1','evidence.pdf','application/pdf',5,'document-2')`,
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES ('record-2','tenant:1','proposals','{}')`,
  ).run();
  await platform.env.DB.prepare(
    `INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES ('doc-other','tenant:1','proposals','record-2','other.pdf','application/pdf',3,'document-other')`,
  ).run();
  await platform.env.FILES.put("document-1", new Uint8Array([0, 1, 254, 255]));
  await platform.env.FILES.put("document-2", new Uint8Array([4, 5, 6, 7, 8]));
  await platform.env.FILES.put("document-other", new Uint8Array([1, 2, 3]));
});
afterAll(async () => platform?.dispose());
describe("document delivery", () => {
  it("prepares without external writes and executes a confirmation only once", async () => {
    const prepared = await prepare();
    expect(copy).not.toHaveBeenCalled();
    const results = await Promise.all([
      req("/confirm", prepared),
      req("/confirm", prepared),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy.mock.calls[0]?.[0].content).toEqual(
      new Uint8Array([0, 1, 254, 255]),
    );
    const history = ((await (await req("")).json()) as any).data.history;
    expect(history[0]).toMatchObject({
      version: 1,
      actorId: "editor-1",
      status: "succeeded",
    });
    expect(JSON.stringify(history)).not.toContain("encrypted-token");
  });
  it("binds confirmation to tenant, principal, file version and expiry", async () => {
    const prepared = await prepare();
    const other = createStudioApp("tenant:1", {
      principalId: "other",
      documentDelivery: bridge,
    });
    expect((await req("/confirm", prepared, other)).status).toBe(409);
    const tenant = createStudioApp("tenant:2", {
      principalId: "editor-1",
      documentDelivery: bridge,
    });
    expect((await req("/confirm", prepared, tenant)).status).toBe(404);
    expect(
      (await req("/confirm", { ...prepared, token: "tampered" })).status,
    ).toBe(409);
    payloads.get(prepared.confirmationId)!.expiresAt =
      "2000-01-01T00:00:00.000Z";
    expect((await req("/confirm", prepared)).status).toBe(409);
    const stale = await prepare();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET version=2 WHERE id='doc-1'",
    ).run();
    expect((await req("/confirm", stale)).status).toBe(409);
    await platform.env.DB.prepare(
      "UPDATE studio_files SET version=1 WHERE id='doc-1'",
    ).run();
  });
  it("rechecks attachment field grants and connection identity at confirmation", async () => {
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='documents' WHERE id='doc-1'",
    ).run();
    const restricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: [
          {
            id: "r",
            roleId: "role",
            resource: "collection:proposals",
            action: "read",
            predicate: { all: true },
            fields: ["documents"],
          },
          {
            id: "e",
            roleId: "role",
            resource: "collection:proposals",
            action: "export",
            predicate: { all: true },
            fields: ["name"],
          },
        ],
      },
    });
    expect((await req("", undefined, restricted)).status).toBe(403);
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='' WHERE id='doc-1'",
    ).run();
    const prepared = await prepare();
    const switched = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: {
        ...bridge,
        connections: async () => [
          {
            id: "new-connection",
            provider: "onedrive_personal",
            status: "connected",
            externalAccountLabel: "other@example.test",
          },
        ],
      },
    });
    expect((await req("/confirm", prepared, switched)).status).toBe(409);
  });
  it("accepts opaque folder identifiers and rejects path separators", async () => {
    expect(
      (
        await req(
          "/folders?provider=onedrive_personal&parentId=" +
            encodeURIComponent("opaque+id= value"),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await req(
          "/folders?provider=onedrive_personal&parentId=" +
            encodeURIComponent("bad/id"),
        )
      ).status,
    ).toBe(422);
  });
  it("sends the saved bytes through Outlook and stores no recipients or body in history", async () => {
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      to: ["recipient@example.test"],
      subject: "Proposal",
      body: "Private message",
    });
    expect(response.status).toBe(200);
    const prepared = ((await response.json()) as any).data;
    expect(prepared.review.attachments).toHaveLength(1);
    expect((await req("/confirm", prepared)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].additionalFiles).toBeUndefined();
    const rows = await platform.env.DB.prepare(
      "SELECT response FROM studio_requests",
    ).all();
    expect(JSON.stringify(rows.results)).not.toContain(
      "recipient@example.test",
    );
    expect(JSON.stringify(rows.results)).not.toContain("Private message");
  });
  it("keeps prepared Outlook reviews out of durable history until confirmation", async () => {
    send.mockClear();
    const before = await app.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    const beforeHistory = ((await before.json()) as any).data;
    const prepared = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      recordVersion: 1,
      to: ["recipient@example.test"],
      subject: "Reviewed only",
      body: "This draft was cancelled.",
    });
    expect(prepared.status).toBe(200);
    const history = await app.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    expect(((await history.json()) as any).data).toEqual(beforeHistory);
    expect(send).not.toHaveBeenCalled();
  });
  it("keeps confirmed Outlook history after reload and file deletion without exposing private fields", async () => {
    send.mockClear();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='documents' WHERE id='doc-1'",
    ).run();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='supporting_documents' WHERE id='doc-2'",
    ).run();
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      recordVersion: 1,
      to: ["private@example.test"],
      subject: "Private subject",
      body: "Private message body",
      additionalFiles: [{ id: "doc-2", version: 1 }],
    });
    const prepared = ((await response.json()) as any).data;
    expect((await req("/confirm", prepared)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);

    await platform.env.DB.prepare(
      "DELETE FROM studio_files WHERE id IN ('doc-1','doc-2')",
    ).run();
    const reloaded = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
    });
    const historyResponse = await reloaded.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    const history = ((await historyResponse.json()) as any).data;
    const fieldRestricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: ["read", "export"].map((action) => ({
          id: action,
          roleId: "role",
          resource: "collection:proposals",
          action,
          predicate: { all: true },
          fields: ["name"],
        })),
      },
    });
    const denied = await fieldRestricted.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    await platform.env.DB.prepare(
      "INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES ('doc-1','tenant:1','proposals','record-1','proposal.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',4,'document-1')",
    ).run();
    await platform.env.DB.prepare(
      "INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES ('doc-2','tenant:1','proposals','record-1','evidence.pdf','application/pdf',5,'document-2')",
    ).run();
    expect(historyResponse.status).toBe(200);
    expect(history).toContainEqual({
      id: prepared.confirmationId,
      createdAt: expect.any(String),
      status: "succeeded",
      recordVersion: 1,
    });
    const serializedHistory = JSON.stringify(history);
    for (const privateValue of [
      "private@example.test",
      "Private subject",
      "Private message body",
      "proposal.docx",
      "evidence.pdf",
      "documents",
      "editor-1",
      "encrypted-token",
    ])
      expect(serializedHistory).not.toContain(privateValue);
    expect(denied.status).toBe(403);
  });
  it("mirrors unknown Outlook outcomes and keeps retries non-replayable", async () => {
    send.mockClear();
    send.mockRejectedValueOnce(new Error("provider timeout"));
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      recordVersion: 1,
      to: ["recipient@example.test"],
      subject: "Unknown outcome",
      body: "Check Outlook before retrying.",
    });
    const prepared = ((await response.json()) as any).data;
    expect((await req("/confirm", prepared)).status).toBe(502);
    expect((await req("/confirm", prepared)).status).toBe(409);
    const history = await app.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    const entries = ((await history.json()) as any).data;
    expect(
      entries.find((entry: any) => entry.id === prepared.confirmationId),
    ).toMatchObject({
      id: prepared.confirmationId,
      status: "unknown",
      recordVersion: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("requires record read and export authorization for durable history", async () => {
    const restricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: [],
      } as any,
    });
    const response = await restricted.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/history",
      {},
      platform.env,
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("reviews and sends multiple same-record PDFs with exact recipient and attachment metadata", async () => {
    send.mockClear();
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      recordVersion: 1,
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Please review the attached files.",
      additionalFiles: [{ id: "doc-2", version: 1 }],
    });
    expect(response.status).toBe(200);
    const prepared = ((await response.json()) as any).data;
    expect(prepared.review).toMatchObject({
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Please review the attached files.",
    });
    expect(prepared.review.attachments).toHaveLength(2);
    expect(prepared.review.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "doc-1",
          name: "proposal.docx",
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          version: 1,
          size: 4,
          digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
        expect.objectContaining({
          id: "doc-2",
          name: "evidence.pdf",
          mimeType: "application/pdf",
          version: 1,
          size: 5,
          digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      ]),
    );
    expect((await req("/confirm", prepared)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Please review the attached files.",
      file: {
        name: "proposal.docx",
        content: new Uint8Array([0, 1, 254, 255]),
      },
      additionalFiles: [
        {
          name: "evidence.pdf",
          mimeType: "application/pdf",
          content: new Uint8Array([4, 5, 6, 7, 8]),
        },
      ],
    });
  });
  it("checks all reviewed file digests before claiming confirmation or sending", async () => {
    send.mockClear();
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Reviewed message.",
      additionalFiles: [{ id: "doc-2", version: 1 }],
    });
    const prepared = ((await response.json()) as any).data;
    await platform.env.FILES.put("document-2", new Uint8Array([9, 9, 9]));

    expect((await req("/confirm", prepared)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    await platform.env.FILES.put("document-2", new Uint8Array([4, 5, 6, 7, 8]));
    expect((await req("/confirm", prepared)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("rejects malformed sealed digest entries before claiming confirmation", async () => {
    send.mockClear();
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Reviewed message.",
    });
    const prepared = ((await response.json()) as any).data;
    payloads.get(prepared.confirmationId)!.contentDigests = [null];

    expect((await req("/confirm", prepared)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects duplicate, cross-record, and over-limit additional attachments", async () => {
    const base = {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Reviewed message.",
    };
    expect(
      (
        await req("/prepare", {
          ...base,
          additionalFiles: [
            { id: "doc-1", version: 1 },
            { id: "doc-2", version: 1 },
          ],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await req("/prepare", {
          ...base,
          additionalFiles: [{ id: "doc-other", version: 1 }],
        })
      ).status,
    ).toBe(422);
    await platform.env.DB.prepare(
      "UPDATE studio_files SET size=2097149 WHERE id='doc-2'",
    ).run();
    expect(
      (
        await req("/prepare", {
          ...base,
          additionalFiles: [{ id: "doc-2", version: 1 }],
        })
      ).status,
    ).toBe(413);
    await platform.env.DB.prepare(
      "UPDATE studio_files SET size=5 WHERE id='doc-2'",
    ).run();
  });
  it("rechecks read and export field permission for each additional attachment", async () => {
    send.mockClear();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='documents' WHERE id='doc-2'",
    ).run();
    const restricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: [
          {
            id: "read",
            roleId: "role",
            resource: "collection:proposals",
            action: "read",
            predicate: { all: true },
            fields: ["name"],
          },
          {
            id: "export",
            roleId: "role",
            resource: "collection:proposals",
            action: "export",
            predicate: { all: true },
            fields: ["name"],
          },
        ],
      },
    });
    const response = await req(
      "/prepare",
      {
        action: "outlook",
        connectionKey: "outlook-1",
        version: 1,
        to: ["recipient@example.test"],
        subject: "Case documents",
        body: "Reviewed message.",
        additionalFiles: [{ id: "doc-2", version: 1 }],
      },
      restricted,
    );
    expect(response.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    await platform.env.DB.prepare(
      "UPDATE studio_files SET field_name='' WHERE id='doc-2'",
    ).run();
  });
  it("provides connected Outlook options only after record read and export authorization", async () => {
    const response = await app.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/connections",
      {},
      platform.env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          key: "outlook-1",
          provider: "outlook",
          status: "connected",
          externalAccountLabel: "user@example.test",
        },
      ],
    });
    const restricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: [],
      } as any,
    });
    const denied = await restricted.request(
      "http://localhost/api/records/proposals/record-1/document-delivery/connections",
      {},
      platform.env,
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects confirmation after the supplied owning record version changes", async () => {
    send.mockClear();
    const response = await req("/prepare", {
      action: "outlook",
      connectionKey: "outlook-1",
      version: 1,
      recordVersion: 1,
      to: ["recipient@example.test"],
      subject: "Case documents",
      body: "Reviewed message.",
    });
    const prepared = ((await response.json()) as any).data;
    await platform.env.DB.prepare(
      "UPDATE studio_records SET version=2 WHERE id='record-1'",
    ).run();
    expect((await req("/confirm", prepared)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    await platform.env.DB.prepare(
      "UPDATE studio_records SET version=1 WHERE id='record-1'",
    ).run();
  });
  it("rejects missing export permission and keeps unknown outcomes non-replayable", async () => {
    const restricted = createStudioApp("tenant:1", {
      principalId: "editor-1",
      documentDelivery: bridge,
      accessPolicy: {
        principalId: "editor-1",
        scope: "tenant:1",
        revision: 0,
        grants: [],
      } as any,
    });
    expect(
      (
        await req(
          "/prepare",
          {
            action: "onedrive",
            connectionKey: "connection-1",
            provider: "onedrive_personal",
            version: 1,
            name: "copy.docx",
          },
          restricted,
        )
      ).status,
    ).toBe(403);
    const prepared = await prepare();
    copy.mockRejectedValueOnce(new Error("network"));
    expect((await req("/confirm", prepared)).status).toBe(502);
    expect((await req("/confirm", prepared)).status).toBe(409);
    const history = ((await (await req("")).json()) as any).data.history;
    expect(history.some((entry: any) => entry.status === "unknown")).toBe(true);
  });
});

it("loads persisted delivery history for UUID file IDs within D1 pattern limits", async () => {
  const id = "fe069bce-f35e-4cc3-91f9-a657f391f4b7";
  await platform.env.DB.prepare(
    "INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES (?,'tenant:1','proposals','record-1','history.csv','text/csv',4,'document-uuid')",
  )
    .bind(id)
    .run();
  const entry = {
    id: "history-uuid",
    action: "outlook",
    provider: "outlook",
    status: "succeeded",
    version: 1,
    actorId: "editor-1",
    createdAt: "2026-09-29T00:19:28.689Z",
  };
  await platform.env.DB.prepare(
    "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES (?,?,?,?)",
  )
    .bind(
      "tenant:1",
      `document-delivery:${id}:2026-09-29:entry`,
      "editor-1",
      JSON.stringify(entry),
    )
    .run();
  const response = await app.request(
    `http://localhost/api/file/${id}/delivery`,
    {},
    platform.env,
  );
  expect(response.status).toBe(200);
  expect(((await response.json()) as any).data.history).toEqual([entry]);
  const recordHistory = await app.request(
    "http://localhost/api/records/proposals/record-1/document-delivery/history",
    {},
    platform.env,
  );
  expect(recordHistory.status).toBe(200);
  const visibleEntry = ((await recordHistory.json()) as any).data.find(
    (candidate: any) => candidate.id === entry.id,
  );
  expect(visibleEntry).toEqual({
    id: entry.id,
    createdAt: entry.createdAt,
    status: "succeeded",
  });
});
