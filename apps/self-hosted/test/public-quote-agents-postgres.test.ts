import { resolve } from "node:path";
import { makeConfig } from "../../../packages/studio-shared/src/metadata";
import { expect, it, vi } from "vitest";
import { createApiShell } from "../../api/src/api-shell";
import { registerPublicFormRoutes } from "../../api/src/public-forms/routes";
import { platformAdministratorAuthenticator } from "../../api/test/auth-fixtures";
import {
  activeAgentForm,
  authorizeQuote,
  runQuoteOperation,
} from "../../api/src/public-forms/agent-quotes";
import {
  publishPublicForm,
  type PublicFormOptions,
} from "../../api/src/public-forms/service";
import { createPublicLinkToken } from "../../api/src/public-links/lifecycle";
import { migratePostgres } from "../src/postgres/migrations.js";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture.js";

const live = postgresTestUrl ? it : it.skip;

live(
  "enforces public quote quotas and a single provider claim across PostgreSQL connections",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve(
          import.meta.dirname,
          "../../../packages/db/postgres",
        ),
        seed: false,
      });
      const tenantId = 9042;
      const objectName = "quote_test";
      const now = new Date().toISOString();
      await db
        .prepare(
          "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at,kind) VALUES(?,?,?,1,?,?,'commercial')",
        )
        .bind(tenantId, "quote-test", "Quotes", now, now)
        .run();
      await db
        .prepare(
          "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
        )
        .bind(
          "tenant:" + tenantId,
          objectName,
          "Private label",
          "Private description",
          JSON.stringify(
            makeConfig({
              name: { type: "Textbox", label: "Name", required: true },
            }),
          ),
        )
        .run();
      const execute = vi.fn(async () => ({
        quotes: [
          {
            provider: "Example",
            product: "Plan",
            premiumTotal: 100,
            currency: "COP",
            privateDetail: "private",
          },
        ],
      }));
      const options: PublicFormOptions = {
        publicOrigin: "http://localhost:5173",
        disableCaptcha: true,
        quote: {
          publish: async () => ({
            fields: [
              { name: "name", label: "Name", type: "text", required: true },
            ],
            snapshot: { product: "Plan" },
          }),
          validate: async ({ values }) => values,
          execute,
        },
      };
      const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
      const link = await publishPublicForm(db, options, "owner", {
        tenantId,
        objectName,
        kind: "quote",
        dailyLimit: 1,
        returnResult: true,
        agentEnabled: true,
        discoverable: true,
        publicTitle: "Example quotes",
        expiresAt,
      });
      const app = createApiShell(db, platformAdministratorAuthenticator());
      registerPublicFormRoutes(app, db, options);
      const catalog = await app.request(
        "/api/public/quoters/catalog.json?q=example",
      );
      expect(catalog.status).toBe(200);
      expect(await catalog.json()).toMatchObject({
        items: [{ title: "Example quotes" }],
      });
      const shorten = () =>
        app.request("/v1/public-forms/" + link.id + "/short-url", {
          method: "POST",
        });
      const shortened = await shorten();
      expect(shortened.status).toBe(200);
      const { data } = (await shortened.json()) as {
        data: { shortUrl: string };
      };
      expect(await (await shorten()).json()).toEqual({ data });
      const redirect = await app.request(data.shortUrl);
      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("location")).toBe(link.url);
      const form = await activeAgentForm(db, options, link.token);
      // Keep the last available slot contested while other connections check the budget.
      await db.exec(`CREATE FUNCTION delay_form_reservation() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN PERFORM pg_sleep(0.1); RETURN NEW; END $$`);
      await db.exec(`CREATE TRIGGER delay_form_reservation BEFORE INSERT ON public_form_submissions
      FOR EACH ROW EXECUTE FUNCTION delay_form_reservation()`);
      const attempts = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          authorizeQuote(
            db,
            options,
            form,
            {
              submissionId: crypto.randomUUID(),
              authorizationCode: createPublicLinkToken(),
              consent: true,
              token: "local-bypass",
              values: { name: "Private name" },
            },
            "127.0.0.1",
          ),
        ),
      );
      const accepted = attempts.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      for (const result of attempts) {
        if (result.status === "rejected")
          expect(result.reason).toMatchObject({
            status: 429,
            code: "PUBLIC_SUBMISSION_DAILY_LIMIT",
          });
      }
      expect(accepted).toHaveLength(1);
      expect(accepted[0].expiresAt).toBe(expiresAt);
      expect(execute).not.toHaveBeenCalled();
      const { authorizationCode } = accepted[0];
      const run = () =>
        runQuoteOperation(db, options, form, "quote", authorizationCode);
      const results = await Promise.all(Array.from({ length: 6 }, run));
      expect(results.some((result) => result.state === "complete")).toBe(true);
      expect(await run()).toEqual({
        state: "complete",
        prices: [
          {
            provider: "Example",
            product: "Plan",
            premium: 100,
            currency: "COP",
          },
        ],
        unavailable: 0,
      });
      expect(execute).toHaveBeenCalledTimes(1);
      const revoked = await app.request("/v1/public-forms/" + link.id, {
        method: "DELETE",
      });
      expect(revoked.status).toBe(200);
      expect((await app.request(data.shortUrl)).status).toBe(404);
      expect(
        await (await app.request("/api/public/quoters/catalog.json")).json(),
      ).toMatchObject({ items: [] });
    });
  },
  120_000,
);
