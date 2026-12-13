import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { openPostgresDatabase } from "../src/postgres/database";
import { migratePostgres } from "../src/postgres/migrations";
import {
  withPostgresFixture,
  postgresTestUrl,
  postgresTestsRequired,
} from "./postgres-fixture";
import app from "../../savia-request/src/server/index";

it.runIf(postgresTestUrl || postgresTestsRequired)(
  "migrates Requests once and recovers after concurrent simulations and rejected runs",
  async () => {
    await withPostgresFixture(async (_, connectionString) => {
      const options = {
        connectionString,
        schema: "savia_request" as const,
        directory: resolve("../savia-request/postgres"),
        seed: false,
      };
      const applied = (
        await Promise.all([migratePostgres(options), migratePostgres(options)])
      ).flat();
      expect(applied).toContain("0006_connection_expiry.sql");
      expect(new Set(applied).size).toBe(applied.length);
      expect(await migratePostgres(options)).toEqual([]);
      const db = openPostgresDatabase({
        connectionString,
        schema: "savia_request",
        maxConnections: 4,
      });
      const network = vi.fn(() => {
        throw Error("unexpected network access");
      });
      vi.stubGlobal("fetch", network);
      try {
        const env = {
          DB: db as unknown as D1Database,
          ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        };
        const call = (
          path: string,
          method = "GET",
          body?: unknown,
          tenant = "tenant:101",
        ) =>
          app.fetch(
            new Request("https://savia-request.internal/api/" + path, {
              method,
              headers: {
                "x-savia-tenant": tenant,
                "x-savia-actor": "fixture",
                "x-savia-connector-admin": "1",
                "x-savia-connector-roles": "[]",
                "content-type": "application/json",
              },
              body: body ? JSON.stringify(body) : undefined,
            }),
            env,
          );
        const flow = {
          id: "probe",
          name: "Probe",
          description: "",
          input: {},
          variables: [],
          steps: [
            {
              id: "read",
              name: "Probe",
              method: "GET",
              url: "https://fixture.invalid/",
              headers: {},
              body: "",
              pre: "",
              post: "",
              mock: {
                status: 200,
                contentType: "application/json",
                body: '{"ok":true}',
              },
            },
          ],
        };
        expect((await call("flows/probe", "PUT", flow)).status).toBe(200);
        expect(
          (
            await call("connections/probe", "PUT", {
              name: "Test",
              allowedHosts: ["api.example.test"],
              headers: { "x-api-key": "synthetic" },
              expiresAt: "2035-01-01T00:00:00.000Z",
            })
          ).status,
        ).toBe(200);
        const run = async (input = {}) => {
          const res = await call("flows/probe/runs", "POST", {
            mode: "mock",
            input,
          });
          expect(res.status).toBe(200);
          return (await res.json()) as { id: string; status: string };
        };
        const started = Date.now();
        const runs = await Promise.all(Array.from({ length: 32 }, () => run()));
        expect(new Set(runs.map((r) => r.id)).size).toBe(32);
        expect(runs.every((r) => r.status === "success")).toBe(true);
        console.info("32 concurrent simulations (ms)", Date.now() - started);
        expect((await run({ unknown: "invalid" })).status).toBe("failed");
        expect((await run()).status).toBe("success");
        const metrics = await (await call("connectors/metrics")).json();
        expect(metrics).toMatchObject({
          groups: expect.arrayContaining([
            expect.objectContaining({
              status: "success",
              total: 33,
              timed: 33,
              averageMs: expect.any(Number),
              peakMs: expect.any(Number),
            }),
            expect.objectContaining({ status: "failed", total: 1 }),
          ]),
        });
        expect(
          await (
            await call("connectors/metrics", "GET", undefined, "tenant:202")
          ).json(),
        ).toMatchObject({ groups: [] });
        // Optional local soak keeps the default suite fast. Limit admission to eight concurrent operations.
        if (process.env.SAVIA_REQUEST_SOAK === "1") {
          const ids = new Set<string>(),
            times: number[] = [];
          const start = performance.now();
          let faults = 0;
          while (performance.now() - start < 30000) {
            const wave = performance.now();
            await Promise.all(
              Array.from({ length: 8 }, async () => {
                const before = performance.now(),
                  result = await run();
                times.push(performance.now() - before);
                expect(result.status).toBe("success");
                ids.add(result.id);
              }),
            );
            if (times.length % 160 === 0) {
              expect((await run({ invalid: "input" })).status).toBe("failed");
              faults++;
            }
            await new Promise((resolve) =>
              setTimeout(
                resolve,
                Math.max(0, 120 - (performance.now() - wave)),
              ),
            );
          }
          expect(ids.size).toBe(times.length);
          expect(faults).toBeGreaterThan(0);
          expect((await run()).status).toBe("success");
          times.sort((a, b) => a - b);
          console.info(
            "Mock soak",
            JSON.stringify({
              elapsedMs: Math.round(performance.now() - start),
              successes: ids.size,
              injectedFailures: faults,
              p95Ms: Math.round(times[Math.floor(times.length * 0.95)]),
            }),
          );
        }
        expect(network).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
        await db.close();
      }
    });
  },
  120000,
);
