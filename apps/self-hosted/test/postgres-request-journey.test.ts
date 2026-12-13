import { convert } from "../../admin/src/features/savia-request/record-mapper";
import {
  buildReconcilePlan,
  applyReconcilePlan,
  rollbackReconcile,
  type ReconcileAdapter,
  type ReconcileRow,
} from "../../admin/src/features/savia-request/reconcile-core";
import {
  inferArraySchema,
  objectPayload,
} from "../../admin/src/features/savia-request/integration-schema-inference";
import { makeConfig } from "../../../packages/studio-shared/src/metadata";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";
import { createApplication } from "../src/application";
import { loadConfiguration } from "../src/config";
import {
  postgresTestsRequired,
  postgresTestUrl,
  withPostgresFixture,
} from "./postgres-fixture";
function totp(uri: string) {
  const url = new URL(uri);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let buffer = 0,
    bits = 0;
  const bytes: number[] = [];
  for (const character of url.searchParams.get("secret")!.replace(/=+$/, "")) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error("Invalid TOTP secret");
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(
    BigInt(
      Math.floor(
        Date.now() / 1000 / Number(url.searchParams.get("period") ?? 30),
      ),
    ),
  );
  const hash = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = hash.at(-1)! & 15;
  return ((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000)
    .toString()
    .padStart(6, "0");
}

it.runIf(postgresTestUrl || postgresTestsRequired)(
  "connects local authentication, Requests and Studio with a private graph and isolated previews",
  async () => {
    await withPostgresFixture(async (db, url) => {
      const directory = mkdtempSync(join(tmpdir(), "savia-native-api-"));
      const origin = "http://localhost:8080",
        email = "api-native@example.test",
        password = "Native-Api-Password-123!";
      let app: Awaited<ReturnType<typeof createApplication>> | undefined;
      const cookies = new Map<string, string>();
      async function json(
        path: string,
        method = "GET",
        body?: unknown,
        status: number | number[] = 200,
        extra: Record<string, string> = {},
      ) {
        const headers = new Headers({ origin, ...extra });
        headers.set(
          "cookie",
          [...cookies].map(([key, value]) => key + "=" + value).join("; "),
        );
        if (body !== undefined) headers.set("content-type", "application/json");
        const response = await app!.fetch(
          new Request(origin + path, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        );
        for (const value of response.headers.getSetCookie()) {
          const pair = value.split(";")[0],
            i = pair.indexOf("=");
          cookies.set(pair.slice(0, i), pair.slice(i + 1));
        }
        expect(Array.isArray(status) ? status : [status], path).toContain(
          response.status,
        );
        return response.json() as Promise<any>;
      }
      let fieldType = "string";
      const fixture = createServer((request, response) => {
        if (
          request.url?.startsWith("/savia-documents") &&
          request.method === "GET"
        ) {
          response.writeHead(200, { "content-type": "application/xml" });
          response.end(
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated><KeyCount>0</KeyCount></ListBucketResult>',
          );
          return;
        }
        if (request.url !== "/openapi.json") {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            openapi: "3.1.0",
            paths: {},
            components: {
              schemas: {
                Order: {
                  type: "object",
                  properties: {
                    code: { type: fieldType, example: "private fixture" },
                  },
                },
              },
            },
          }),
        );
      });
      try {
        await new Promise<void>((resolve, reject) => {
          fixture.once("error", reject);
          fixture.listen(0, "127.0.0.1", resolve);
        });
        const address = fixture.address();
        if (!address || typeof address === "string")
          throw Error("No loopback port");
        const fixtureOrigin = "http://127.0.0.1:" + address.port;
        const spec = fixtureOrigin + "/openapi.json";
        const config = loadConfiguration({
          HOST: "127.0.0.1",
          SAVIA_DATABASE_DRIVER: "postgres",
          SAVIA_POSTGRES_URL: url,
          SAVIA_PUBLIC_ORIGIN: origin,
          SAVIA_DATA_DIR: directory,
          SAVIA_AUTH_SECRET: "native-api-auth-".repeat(4),
          SAVIA_ENCRYPTION_KEY: "native-api-encryption-".repeat(4),
          SAVIA_CAPTCHA_SECRET: "native-api-captcha-".repeat(4),
          SAVIA_BOOTSTRAP_EMAIL: email,
          SAVIA_BOOTSTRAP_PASSWORD: password,
          S3_ENDPOINT: fixtureOrigin,
          S3_PUBLIC_ENDPOINT: fixtureOrigin,
          S3_ACCESS_KEY_ID: "test-access",
          S3_SECRET_ACCESS_KEY: "native-api-storage-secret",
        });

        const originalFetch = globalThis.fetch;
        const outbound = vi.fn(() => {
          throw Error("Unexpected outbound call");
        });
        vi.stubGlobal(
          "fetch",
          (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input) === spec) return originalFetch(input, init);
            return outbound();
          },
        );
        app = await createApplication(config, {
          SAVIA_FLOWS_LOCAL_ONLY: "true",
        });
        await json("/api/auth/sign-in/email", "POST", { email, password });
        const enrollment = await json("/api/auth/two-factor/enable", "POST", {
          password,
          method: "totp",
        });
        await json("/api/auth/two-factor/verify-totp", "POST", {
          code: totp(enrollment.totpURI),
        });
        const tenant = (
          await json(
            "/v1/tenants",
            "POST",
            {
              name: "Native API Tenant",
              idSlug: "native-api-tenant",
              isActive: true,
              initialUser: {
                email: "tenant-user@example.test",
                emailVerified: true,
                firstName: "Tenant",
                lastName: "User",
                role: "tenant_admin",
                temporaryPassword: "Native-Tenant-Password-123!",
              },
            },
            201,
          )
        ).data;

        const scope = encodeURIComponent("tenant:" + tenant.id);
        const route = (path: string) =>
          "/v1/savia-request/api/" + path + "?tenant=" + scope;
        const flow = {
          id: "local-orders",
          name: "Local orders",
          description: "",
          input: {},
          variables: [],
          steps: [
            {
              id: "check",
              name: "Read",
              method: "GET",
              url: "https://fixture.invalid/orders",
              body: "",
              pre: "",
              post: "",
              headers: {},
              mock: {
                status: 200,
                contentType: "application/json",
                body: '{"status":"ready","customer":"private"}',
              },
              outputs: [
                { key: "status", path: "status" },
                { key: "customer", path: "customer" },
              ],
            },
          ],
        };
        const path = "flows/" + flow.id;
        await json(route(path), "PUT", flow);
        const canvas = {
          nodes: [
            { id: "order", kind: "request", flowId: flow.id, label: "Order" },
          ],
          points: { order: { x: 90, y: 145 } },
        };
        const layout = route("workspace/canvas%3Alocal-orders");
        await json(layout, "PUT", canvas);
        expect(await json(layout)).toEqual({ value: canvas });
        const version = await json(route(path + "/publish"), "POST", {});
        expect(version.id).toBeTruthy();
        const preview = route(path + "/versions/" + version.id + "/preview");
        expect(await json(preview, "POST", {})).toEqual({
          success: true,
          steps: 1,
        });
        const debug = await json(route(path + "/runs"), "POST", {
          mode: "mock",
          input: {},
          debugThrough: 1,
          inspectMock: true,
        });
        expect(debug.steps[0].publicMockValues).toEqual({ status: "ready" });
        expect(JSON.stringify(debug)).not.toContain("private");
        for (const status of [429, "timeout", "baseline"]) {
          const simulated = await json(route(path + "/runs"), "POST", {
            mode: "mock",
            input: {},
            environment: "test",
            debugThrough: 1,
            scenario: {
              stepId: "check",
              status,
              delayMs: 5,
              json: '{"customer":"private"}',
            },
          });
          expect(simulated.status).toBe(
            status === "baseline" ? "success" : "failed",
          );
          expect(simulated.steps[0].scenarioApplied).toBe(true);
          expect(JSON.stringify(simulated)).not.toContain("private");
        }
        const studio = "/v1/studio/" + tenant.id + "/api";
        const schema = inferArraySchema(
          [
            {
              id: "ORDER-1",
              booked: "2026-02-10",
              code: "O1",
              active: true,
              amount: 25,
              lines: [{ sku: "A", quantity: 1 }],
            },
          ],
          "demo_orders",
        );
        const child = schema.children[0];
        for (const payload of [
          objectPayload("demo_orders", "Demo orders", schema.fields),
          objectPayload(child.name, child.label, child.fields),
        ]) {
          const created = await json(studio + "/objects", "POST", payload, 201);
          expect(created.data.name).toBe(payload.name);
        }
        const relation = await json(
          studio + "/collection-relations",
          "POST",
          {
            sourceObject: "demo_orders",
            targetObject: child.name,
            sourceLabel: child.label,
            targetLabel: "Demo orders",
            cardinality: "one-to-many",
            storage: "local",
            sourceField: "id",
            targetField: "id",
          },
          201,
        );
        expect(relation.data.id).toBeTruthy();
        const mappedOrder = {
          external_id: "ORDER-1",
          code: convert("o1", "upper"),
          booked: convert("2026-02-10T10:00:00-05:00", "iso_date"),
          amount: convert("1.234,50", "localized_number"),
          active: true,
        };
        const bundle = {
          record: { data: mappedOrder },
          relations: [
            {
              relationId: relation.data.id,
              rows: [{ data: { sku: "A", quantity: 1 } }],
            },
          ],
        };
        for (let attempt = 0; attempt < 2; attempt++) {
          await json(
            studio + "/record-bundles/demo_orders",
            "POST",
            bundle,
            [200, 201],
            { "Idempotency-Key": "local-synthetic-bundle-1" },
          );
        }
        const orders = (await json(studio + "/records/demo_orders")).data;
        expect(orders).toMatchObject([
          {
            external_id: "ORDER-1",
            code: "O1",
            amount: 1234.5,
            booked: "2026-02-10T15:00:00.000Z",
          },
        ]);
        expect(
          (await json(studio + "/records/" + child.name)).data,
        ).toMatchObject([{ sku: "A", quantity: 1 }]);
        const base = "/v1/studio/" + tenant.id + "/api/workflows";
        const definition = {
          trigger: { type: "manual" },
          nodes: [
            {
              id: "order",
              type: "savia_request",
              flowId: flow.id,
              versionId: version.id,
              label: "Order",
              input: {},
            },
          ],
        };
        const { data } = await json(
          base,
          "POST",
          { name: "Local draft", definition },
          201,
        );
        expect(
          (await json(base + "/" + data.id)).data.definition.nodes[0],
        ).toMatchObject({ versionId: version.id, flowId: flow.id });
        expect(
          (
            await json(route(path + "/runs"), "POST", {
              mode: "mock",
              input: {},
            })
          ).status,
        ).toBe("success");
        expect((await json(route("connectors/metrics"))).groups).toContainEqual(
          expect.objectContaining({ flow: flow.id, total: 1 }),
        );
        // Seed a schedule directly in the disposable fixture. The API-created draft stays unpublished.
        const workspace = "tenant:" + tenant.id;
        await json(
          "/v1/studio/" + tenant.id + "/api/objects",
          "POST",
          {
            name: "local_orders",
            label: "Local orders",
            config: makeConfig({
              external_key: {
                type: "Textbox",
                label: "Key",
                config: { unique: true },
              },
              title: { type: "Textbox", label: "Title" },
            }),
          },
          201,
        );
        const source = {
          ...flow,
          id: "orders-page",
          input: { cursor: "" },
          steps: [
            {
              ...flow.steps[0],
              outputs: [],
              mock: {
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                  items: [
                    { code: "a", label: "Alpha" },
                    { code: "b", label: "Beta" },
                  ],
                  nextCursor: "",
                }),
              },
            },
          ],
        };
        await json(route("flows/orders-page"), "PUT", source);
        const sourceVersion = await json(
          route("flows/orders-page/publish"),
          "POST",
          {},
        );
        const schedule = JSON.stringify({
          trigger: {
            type: "schedule",
            startAt: new Date(Date.now() - 5000).toISOString(),
            intervalMinutes: 60,
          },
          nodes: [
            {
              id: "sync",
              type: "savia_request_sync",
              collection: "local_orders",
              flowId: source.id,
              versionId: sourceVersion.id,
              input: {},
              cursorInput: "cursor",
              rowsPath: "items",
              cursorPath: "nextCursor",
              matchField: "external_key",
              conflictPolicy: "update",
              values: { external_key: "code", title: "label" },
            },
          ],
        });
        const owner = await db
          .prepare(
            "SELECT created_by FROM workflows WHERE workspace_id=? AND id=?",
          )
          .bind(workspace, data.id)
          .first<string>("created_by");
        expect(owner).toBeTruthy();
        await db
          .prepare(
            "INSERT INTO workflows(workspace_id,id,name,definition,enabled,published_version,created_by,next_run_at) VALUES(?,'schedule','Fixture',?,1,'schedule-version',?,?)",
          )
          .bind(workspace, schedule, owner, Date.now() - 500)
          .run();
        await db
          .prepare(
            "INSERT INTO workflow_versions(workspace_id,id,workflow_id,definition,owner_id,revision) VALUES(?,'schedule-version','schedule',?,?,1)",
          )
          .bind(workspace, schedule, owner)
          .run();
        const options = {
          SAVIA_FLOWS_LOCAL_ONLY: "true",
          SAVIA_REQUEST_PROVIDER_OPENAPI_SPECS: JSON.stringify([
            {
              id: "orders",
              tenantId: workspace,
              url: spec,
              flowIds: [flow.id],
            },
          ]),
        };
        await app.close();
        app = await createApplication(config, options);
        await app.scheduled();
        const executions = await db
          .prepare(
            "SELECT status,error FROM workflow_executions WHERE workspace_id=? AND workflow_id='schedule'",
          )
          .bind(workspace)
          .all();
        expect(executions.results).toEqual([
          { status: "completed", error: null },
        ]);
        const rows = await db
          .prepare(
            "SELECT data FROM studio_records WHERE tenant_id=? AND object_name='local_orders'",
          )
          .bind(workspace)
          .all<{ data: string }>();
        expect(
          rows.results.map((r) => JSON.parse(r.data).external_key).sort(),
        ).toEqual(["a", "b"]);

        expect(
          (await json(route("connectors/monitoring"))).snapshot.groups,
        ).toContainEqual(expect.objectContaining({ flow: flow.id }));
        expect(
          (await json(route("connectors/monitoring"))).snapshot.providers,
        ).toMatchObject([{ providerId: "orders", ok: true }]);
        await app.close();
        fieldType = "number";
        // Advance the hourly monitor independently of the workflow schedule.
        await db
          .prepare(
            "UPDATE savia_request.savia_request_monitor_snapshots SET checked_at=? WHERE tenant_id=?",
          )
          .bind(new Date(Date.now() - 3_600_001).toISOString(), workspace)
          .run();
        app = await createApplication(config, options);
        await db
          .prepare(
            "UPDATE workflows SET next_run_at=? WHERE workspace_id=? AND id='schedule'",
          )
          .bind(Date.now() - 50, workspace)
          .run();
        await app.scheduled();
        const again = await db
          .prepare(
            "SELECT status FROM workflow_executions WHERE workspace_id=? AND workflow_id='schedule'",
          )
          .bind(workspace)
          .all();
        expect(again.results).toEqual([
          { status: "completed" },
          { status: "completed" },
        ]);
        expect(
          await db
            .prepare(
              "SELECT COUNT(*) AS n FROM studio_records WHERE tenant_id=? AND object_name='local_orders'",
            )
            .bind(workspace)
            .first("n"),
        ).toBe(2);
        expect(
          await db
            .prepare(
              "SELECT COUNT(*) AS n FROM workflow_request_sync_pages WHERE workspace_id=?",
            )
            .bind(workspace)
            .first("n"),
        ).toBe(0);
        const monitor = (await json(route("connectors/monitoring"))).snapshot;
        expect(monitor.providerContracts).toMatchObject([
          {
            providerId: "orders",
            changed: [{ path: "/schemas/Order/properties/code" }],
          },
        ]);
        expect(JSON.stringify(monitor)).not.toContain("private fixture");

        // Run the admin reconciliation engine through the authenticated local APIs.
        const records = studio + "/records/local_orders";
        const localState = route(
          "workspace/reconcile%3Alocal_orders.external_key",
        );
        const local = [
          { external_key: "a", title: "Changed" },
          { external_key: "c", title: "New" },
          { external_key: "d", title: "Last" },
        ];
        await json(localState, "PUT", { rows: local, revision: 0 });
        await json(localState, "PUT", { rows: [], revision: 0 }, 409);
        const snapshot = async () => (await json(localState)).value;
        const stored = async () =>
          (await json(records + "?perPage=200&sort=id")).data as ReconcileRow[];
        const payload = (row: ReconcileRow) => ({
          external_key: row.external_key,
          title: row.title,
        });
        const adapter: ReconcileAdapter = {
          readLocal: async () => (await snapshot()).rows,
          writeLocal: async (rows) => {
            await json(localState, "PUT", { ...(await snapshot()), rows });
          },
          saveJournal: async (journal) => {
            await json(localState, "PUT", { ...(await snapshot()), journal });
          },
          readStudio: async (key) =>
            (await stored()).find((row) => row.external_key === key) ?? null,
          createStudio: async (row) => {
            if (row.external_key === "d") throw Error("Synthetic interruption");
            return (await json(records, "POST", payload(row), 201)).data;
          },
          updateStudio: async (id, row, version) =>
            (
              await json(records + "/" + id, "PATCH", {
                ...payload(row),
                _version: version,
              })
            ).data,
          deleteStudio: async (id, version) => {
            await json(records + "/" + id + "?version=" + version, "DELETE");
          },
        };
        const original = await stored();
        const planned = buildReconcilePlan(local, original, "external_key", {
          a: "local",
          b: "studio",
          c: "local",
          d: "local",
        });
        expect(planned.find((row) => row.key === "a")?.status).toBe("conflict");
        await expect(
          applyReconcilePlan(
            planned,
            "local_orders",
            "external_key",
            adapter,
            "test-journal",
          ),
        ).rejects.toThrow("Synthetic interruption");
        expect((await stored()).map((row) => row.external_key).sort()).toEqual([
          "a",
          "b",
          "c",
        ]);
        expect(
          (await adapter.readLocal()).some((row) => row.external_key === "b"),
        ).toBe(true);
        await app.close();
        app = await createApplication(config, options);
        const recovery = await snapshot();
        expect(recovery.journal.completed).toBe(3);
        await rollbackReconcile(recovery.journal, adapter);
        expect((await stored()).map(payload)).toEqual(original.map(payload));
        expect((await snapshot()).rows).toEqual(local);
        expect((await snapshot()).journal).toBeNull();
        const reviewed = buildReconcilePlan(
          local,
          await stored(),
          "external_key",
          { a: "local", b: "studio", c: "skip", d: "skip" },
        );
        await applyReconcilePlan(
          reviewed,
          "local_orders",
          "external_key",
          adapter,
          "success",
        );
        const completed = await snapshot();
        expect(completed.journal.state).toBe("completed");
        expect((await adapter.readStudio("a"))?.title).toBe("Changed");
        await rollbackReconcile(completed.journal, adapter);
        expect((await stored()).map(payload)).toEqual(original.map(payload));
        expect((await snapshot()).rows).toEqual(local);
        expect(await json(layout)).toEqual({ value: canvas });
        expect(await json(preview, "POST", {})).toEqual({
          success: true,
          steps: 1,
        });
        expect(outbound).not.toHaveBeenCalled();
      } finally {
        fixture.closeAllConnections();
        fixture.close();
        vi.unstubAllGlobals();
        await app?.close();
        rmSync(directory, { recursive: true, force: true });
      }
    });
  },
  120000,
);
