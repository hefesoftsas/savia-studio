import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { createApp } from "../src/app";
import {
  createStudioDocumentRunner,
  studioDocumentRunnerCapability,
  studioDocumentRunnerOptions,
  studioOfficeRunnerCapability,
  studioOfficeRunnerKind,
} from "../src/companion-runner/studio-document";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";

it("only streams the authorized document revision to a capable Runner and live lease", async () => {
  const db = env.DB;
  const owner = "studio-pdf-runner-owner";
  const other = "studio-pdf-runner-other";
  const tenant = "tenant:101";
  const recordId = "record/with arbitrary source identifier";
  const id = crypto.randomUUID();
  const key = `${tenant}/test/${id}`;
  const filename = "studio-test.pdf";
  const pdf = "%PDF-1.7\nTest fixture";
  const now = new Date().toISOString();
  for (const table of [
    "identity_principal",
    "identity_global_role",
    "tenants",
    "identity_tenant_membership",
    "studio_objects",
    "studio_records",
    "studio_files",
  ]) {
    const ddl = baseline.match(
      new RegExp(
        `CREATE TABLE (?:IF NOT EXISTS )?["\u0060]?${table}["\u0060]? \\([\\s\\S]+?\\);`,
        "i",
      ),
    );
    if (!ddl) throw new Error(`Missing test schema for ${table}`);
    await db.prepare(ddl[0]).run();
  }
  for (const statement of (jobs + "\n" + presence)
    .split(";")
    .filter((s) => s.trim()))
    await db.prepare(statement).run();

  await db.batch([
    db
      .prepare(
        "INSERT INTO tenants(id,id_slug,name,created_at,updated_at) VALUES(101,'studio-pdf','Studio PDF',?,?)",
      )
      .bind(now, now),
    ...[owner, other].map((principal) =>
      db
        .prepare(
          "INSERT INTO identity_principal(id,issuer,subject,email,display_name,created_at,updated_at) VALUES(?,'test',?,?,?,?,?)",
        )
        .bind(
          principal,
          principal,
          `${principal}@example.test`,
          principal,
          now,
          now,
        ),
    ),
    db
      .prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,created_at,updated_at) VALUES('studio-pdf-member',?,101,'viewer',?,?)",
      )
      .bind(owner, now, now),
    db
      .prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES(?, 'documents', 'Documents', '{}')",
      )
      .bind(tenant),
    db
      .prepare(
        "INSERT INTO studio_records(tenant_id,id,object_name,data) VALUES(?,?, 'documents', '{}')",
      )
      .bind(tenant, recordId),
    db
      .prepare(
        "INSERT INTO studio_files(id,tenant_id,object_name,record_id,name,mime,size,storage_key) VALUES(?,?, 'documents',?,?,'application/pdf',?,?)",
      )
      .bind(id, tenant, recordId, filename, pdf.length, key),
  ]);
  await env.DOCUMENTS.put(key, pdf);
  const controller = new AbortController();
  let inference: Promise<string> | undefined;
  try {
    const authenticator = {
      async authenticate(request: Request) {
        const actor = await agencyMemberAuthenticator().authenticate(
          request,
          db,
        );
        return {
          ...actor,
          principal: {
            ...actor.principal,
            id: request.headers.get("x-test-principal") ?? owner,
          },
        };
      },
    };
    const app = createApp(db, env.DOCUMENTS, undefined, authenticator);
    const send = (path: string, principal: string, body: unknown) =>
      app.request(`http://127.0.0.1:8787/v1/companion/runner${path}`, {
        method: "POST",
        headers: {
          "x-test-principal": principal,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const capabilities = [studioDocumentRunnerCapability];
    await send("/claim", owner, { capabilities });
    expect(
      (await send("/jobs", owner, { kind: "savia.ai.document", input: {} }))
        .status,
    ).toBe(400);

    const analyze = createStudioDocumentRunner(
      db,
      studioDocumentRunnerOptions(db, env.DOCUMENTS),
      {
        principalId: owner,
        tenantId: tenant,
        extensionId: "example.documents",
        signal: controller.signal,
      },
    );
    const input = {
      object: "documents",
      recordId,
      file: {
        id,
        name: filename,
        size: pdf.length,
        mime: "application/pdf",
        version: 1,
      },
      system: "Analyze the document.",
      prompt: "Return its title.",
    };
    inference = analyze(input);
    let job: { id: string; lease: string } | null = null;
    await expect
      .poll(async () => {
        const result = await send("/claim", owner, { capabilities });
        ({ data: job } = await result.json<{
          data: { id: string; lease: string } | null;
        }>());
        return job;
      })
      .toMatchObject({ id: expect.any(String) });
    if (!job) throw new Error("The Studio PDF job was not claimed");
    const claimed = job as { id: string; lease: string; acceptsModel?: true };
    expect(claimed.acceptsModel).toBe(true);
    const path = `/jobs/${claimed.id}/assets`;
    const request = { assetId: id, lease: claimed.lease };
    expect((await send(path, other, request)).status).toBe(409);
    expect(
      (
        await send(`/jobs/${claimed.id}/complete`, owner, {
          lease: claimed.lease,
          result: { analysis: "Fixture analysis", model: "gemini-4-argon" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await send(path, owner, { ...request, assetId: crypto.randomUUID() }))
        .status,
    ).toBe(404);
    const asset = await send(path, owner, request);
    expect(asset.status).toBe(200);
    expect(new TextDecoder().decode(await asset.arrayBuffer())).toBe(pdf);

    await db
      .prepare("UPDATE studio_files SET version=2 WHERE id=?")
      .bind(id)
      .run();
    expect((await send(path, owner, request)).status).toBe(404);
    await db
      .prepare("UPDATE studio_files SET version=1 WHERE id=?")
      .bind(id)
      .run();
    await db
      .prepare(
        "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id=?",
      )
      .bind(owner)
      .run();
    expect((await send(path, owner, request)).status).toBe(404);
    await db
      .prepare(
        "UPDATE identity_tenant_membership SET is_active=1 WHERE principal_id=?",
      )
      .bind(owner)
      .run();
    expect(
      (
        await send(`/jobs/${claimed.id}/complete`, owner, {
          lease: claimed.lease,
          result: { analysis: "Fixture analysis", model: "gpt-6-luna" },
        })
      ).status,
    ).toBe(200);
    await expect(inference).resolves.toEqual({
      analysis: "Fixture analysis",
      model: "gpt-6-luna",
    });
    expect(
      await db
        .prepare("SELECT id FROM companion_runner_jobs WHERE id=?")
        .bind(claimed.id)
        .first(),
    ).toBeNull();

    const officeBytes = "PK\x03\x04fixture";
    const officeFile = {
      ...input.file,
      name: "studio-test.xlsx",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: officeBytes.length,
      version: 2,
    };
    await env.DOCUMENTS.put(key, officeBytes);
    await db
      .prepare(
        "UPDATE studio_files SET name=?,mime=?,version=?,size=? WHERE id=?",
      )
      .bind(
        officeFile.name,
        officeFile.mime,
        officeFile.version,
        officeFile.size,
        id,
      )
      .run();
    const officeCaps = [studioOfficeRunnerCapability];
    await send("/claim", owner, { capabilities: officeCaps });
    inference = analyze({ ...input, file: officeFile });
    const failure = inference.catch((error: unknown) => error);
    await expect
      .poll(
        async () =>
          (
            await db
              .prepare(
                "SELECT count(*) AS count FROM companion_runner_jobs WHERE kind=?",
              )
              .bind(studioOfficeRunnerKind)
              .first<{ count: number }>()
          )?.count,
      )
      .toBe(1);
    const legacyClaim = await send("/claim", owner, { capabilities });
    expect(await legacyClaim.json()).toEqual({ data: null });
    const officeClaim = await send("/claim", owner, {
      capabilities: officeCaps,
    });
    const { data: officeJob } = await officeClaim.json<{
      data: { id: string; lease: string; kind: string };
    }>();
    expect(officeJob.kind).toBe(studioOfficeRunnerKind);
    const officePath = `/jobs/${officeJob.id}/assets`;
    const officeRequest = { assetId: id, lease: officeJob.lease };
    const officeAsset = await send(officePath, owner, officeRequest);
    expect(officeAsset.status).toBe(200);
    expect(new TextDecoder().decode(await officeAsset.arrayBuffer())).toBe(
      officeBytes,
    );
    const failed = await send(`/jobs/${officeJob.id}/fail`, owner, {
      lease: officeJob.lease,
      error: {
        code: "OFFICE_DOCUMENT_UNREADABLE",
        message: "Unreadable test document.",
      },
    });
    expect(failed.status).toBe(200);
    expect(await failure).toMatchObject({ code: "OFFICE_DOCUMENT_UNREADABLE" });
  } finally {
    controller.abort();
    await inference?.catch(() => undefined);
    await env.DOCUMENTS.delete(key);
  }
});
