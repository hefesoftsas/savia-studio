import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
vi.mock("../src/whatsapp/inbound-processor", () => ({
  drainWhatsappInbox: vi.fn(async () => ({ processed: 0, failed: 0 })),
  processWhatsappInbox: vi.fn(async () => ({ processed: 0, failed: 0 })),
}));
import {
  drainWhatsappInbox,
  processWhatsappInbox,
} from "../src/whatsapp/inbound-processor";
vi.mock("../src/bookings/jobs", () => ({
  runBookingJobs: vi.fn(async () => ({ completed: 0, failed: 0, skipped: 0 })),
}));
import { runBookingJobs } from "../src/bookings/jobs";
vi.mock("../src/workflows", () => ({
  nativeExecutionPolicyFromEnvironment: vi.fn(() => undefined),
  runScheduledWorkflows: vi.fn(async () => undefined),
}));
vi.mock("../src/studio/plugin-monitors", () => ({
  runPluginMonitors: vi.fn(async () => ({
    claimed: 0,
    checked: 0,
    alerts: 0,
    failed: 0,
    skipped: 0,
  })),
}));
import { runPluginMonitors } from "../src/studio/plugin-monitors";
vi.mock("../src/notifications", () => ({
  runScheduledNotifications: vi.fn(async () => ({
    claimed: 0,
    delivered: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    recoveredLeases: 0,
  })),
}));
vi.mock("../src/personal-integrations/jira-privacy-runtime", () => ({
  runJiraPrivacyMaintenance: vi.fn(async () => undefined),
}));
vi.mock("../src/whatsapp/channel-cleanup", () => ({
  cleanupChannelState: vi.fn(async () => undefined),
}));
vi.mock("../src/whatsapp/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/whatsapp/queue")>();
  return {
    ...actual,
    recoverWhatsappScopes: vi.fn(async () => []),
    wakeWhatsappScope: vi.fn(async () => undefined),
  };
});
import { cleanupChannelState } from "../src/whatsapp/channel-cleanup";
import { runJiraPrivacyMaintenance } from "../src/personal-integrations/jira-privacy-runtime";
import { upsertPrincipal } from "../src/auth/identity-repository";
import { runScheduledNotifications } from "../src/notifications";
import worker from "../src/index";
import { runScheduledWorkflows } from "../src/workflows";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));
import {
  recoverWhatsappScopes,
  wakeWhatsappScope,
} from "../src/whatsapp/queue";
const localSchedulerEnv = { ...env, SAVIA_FLOWS_LOCAL_ONLY: "true" };
beforeAll(async () => {
  // Scheduled jobs share the real current schema, including empty channel queues.
  for (const [, sql] of migrations)
    for (const part of sql.split("--> statement-breakpoint")) {
      const statement = part
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
});

it("runs scheduled workflows without the legacy CRM synchronization worker", async () => {
  await expect(
    worker.scheduled({} as ScheduledController, localSchedulerEnv),
  ).resolves.toBeUndefined();
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
  expect(runPluginMonitors).toHaveBeenCalledTimes(1);
  expect(vi.mocked(runScheduledWorkflows).mock.calls[0][0] === env.DB).toBe(
    true,
  );
});
it("ticks workflows in preview without activating external CRM synchronization", async () => {
  vi.clearAllMocks();
  await expect(
    worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
    }),
  ).resolves.toBeUndefined();
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
  expect(runPluginMonitors).toHaveBeenCalledTimes(1);
});

it.each(["true", "false"])(
  "imports and acknowledges auth notices in scheduler mode %s",
  async (mode) => {
    const subject = `scheduled-auth-${mode}`;
    const eventId = `auth_${subject}_email`;
    const bridgeKey = "test-auth-notice-bridge";
    const principal = await upsertPrincipal(env.DB, {
      issuer: "savia:better-auth",
      subject,
      email: `${subject}@example.test`,
      displayName: "Scheduled Auth Notice",
    });
    const authFetch = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-savia-bridge-key")).toBe(bridgeKey);
      if (new URL(request.url).pathname.endsWith("/read")) {
        return Response.json({
          events: [
            {
              id: eventId,
              subject,
              kind: "email-verified",
              createdAt: 1000,
              expiresAt: null,
              requestId: null,
            },
          ],
        });
      }
      expect(await request.json()).toEqual({ ids: [eventId] });
      expect(
        await env.DB.prepare(
          "SELECT scope_id FROM notification_events WHERE event_key=?",
        )
          .bind(`auth:${eventId}`)
          .first("scope_id"),
      ).toBe(principal.id);
      return Response.json({ acknowledged: 1 });
    });
    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey,
      AUTH: { fetch: authFetch },
    });
    expect(authFetch).toHaveBeenCalledTimes(2);
  },
);

it("still dispatches queued notices while the auth bridge is unavailable", async () => {
  vi.clearAllMocks();
  const authFetch = vi.fn(async () => new Response(null, { status: 503 }));
  await expect(
    worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_INTERNAL_BRIDGE_KEY: "test-auth-notice-bridge",
      AUTH: { fetch: authFetch },
    }),
  ).rejects.toThrow("Scheduled jobs failed");
  expect(authFetch).toHaveBeenCalledTimes(1);
  expect(runScheduledNotifications).toHaveBeenCalledTimes(1);
});

import { createApiRuntime } from "../src/runtime";
it.each(["true", "false"])(
  "recovers durable WhatsApp replies in scheduler mode %s",
  async (mode) => {
    vi.clearAllMocks();
    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      WHATSAPP_PROCESSING_MODE: "scheduled",
      WHATSAPP_META_APP_SECRET: "test-app-secret",
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: "test-verify-token",
    });
    expect(drainWhatsappInbox).toHaveBeenCalledTimes(1);
    expect(processWhatsappInbox).not.toHaveBeenCalled();
  },
);
it("passes the native webhook transport to scheduled workflows", async () => {
  vi.clearAllMocks();
  const workflowFetch = vi.fn<typeof fetch>();
  const runtime = createApiRuntime(
    {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
      CRM_INTEGRATION_KEY: "test-key",
    },
    { workflowFetch },
  );
  await runtime.scheduled();
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
  const call = vi.mocked(runScheduledWorkflows).mock.calls[0];
  expect(call[0] === env.DB).toBe(true);
  expect(call[1]).toBe("test-key");
  expect(call[2] === workflowFetch).toBe(true);
  expect(workflowFetch).not.toHaveBeenCalled();
});

it.each(["true", "false"])(
  "denies native workflow egress in the local Flows edition in scheduler mode %s",
  async (mode) => {
    vi.clearAllMocks();
    const runtime = createApiRuntime({
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      SAVIA_FLOWS_LOCAL_ONLY: "true",
    });
    await runtime.scheduled();
    const transport = vi.mocked(runScheduledWorkflows).mock.calls[0][2];
    expect(typeof transport).toBe("function");
    for (const address of [
      "https://example.com/billable",
      "http://127.0.0.1:9999/local-service",
    ]) {
      const response = await transport!(address);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        error: { code: "EXTERNAL_SERVICES_DISABLED" },
      });
    }
  },
);

it("prunes domain audit history on the preview scheduled tick", async () => {
  await env.DB.batch(
    Array.from({ length: 201 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO studio_audit(id,tenant_id,action,object_name,detail,created_at) VALUES (?,?,?,?,?,?)",
      ).bind(
        `scheduled-${String(i).padStart(3, "0")}`,
        "tenant:99004",
        "object.updated",
        "example",
        "{}",
        "2026-09-24T12:00:00.000Z",
      ),
    ),
  );

  await worker.scheduled({} as ScheduledController, {
    ...localSchedulerEnv,
    SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
  });

  const count = await env.DB.prepare(
    "SELECT count(*) AS total FROM studio_audit WHERE tenant_id='tenant:99004'",
  ).first<{ total: number }>();
  expect(count?.total).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT id FROM studio_audit WHERE id='scheduled-000'",
    ).first(),
  ).toBeNull();
});

it.each(["true", "false"])(
  "retries attachment storage deletion in schedule mode %s",
  async (mode) => {
    const key = `scheduler-tests/attachment-${mode}`;
    const waiting = `${key}-waiting`;
    await env.DOCUMENTS.put(key, "deleted attachment");
    await env.DOCUMENTS.put(waiting, "retry later");
    await env.DB.prepare(
      `INSERT INTO studio_file_deletions (storage_key,tenant_id,file_id,next_attempt_at)
       VALUES (?,'tenant:99004','scheduled-file',0),(?,'tenant:99004','scheduled-file',?)`,
    )
      .bind(key, waiting, Date.now() + 60_000)
      .run();

    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
    });

    expect(await env.DOCUMENTS.head(key)).toBeNull();
    expect(await env.DOCUMENTS.head(waiting)).not.toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT storage_key FROM studio_file_deletions WHERE storage_key=?",
      )
        .bind(key)
        .first(),
    ).toBeNull();
    await env.DOCUMENTS.delete(waiting);
    await env.DB.prepare(
      "DELETE FROM studio_file_deletions WHERE storage_key=?",
    )
      .bind(waiting)
      .run();
  },
);

it.each(["true", "false"])(
  "purges expired attachment drafts in schedule mode %s",
  async (mode) => {
    const drafts = [
      {
        id: `scheduled-expired-a-${mode}`,
        tenant: "tenant:99004",
        expires: "2000-01-01T00:00:00.000Z",
      },
      {
        id: `scheduled-expired-b-${mode}`,
        tenant: "tenant:99005",
        expires: "2000-01-01T00:00:00.000Z",
      },
      {
        id: `scheduled-fresh-${mode}`,
        tenant: "tenant:99004",
        expires: "2099-01-01T00:00:00.000Z",
      },
    ];
    const insert = env.DB.prepare(
      `INSERT INTO studio_file_drafts
        (id,tenant_id,object_name,field_name,name,mime,size,storage_key,expires_at)
        VALUES (?,?,'tickets','documents','draft.txt','text/plain',5,?,?)`,
    );
    for (const { id, tenant, expires } of drafts) {
      await env.DOCUMENTS.put(id, "draft");
      await insert.bind(id, tenant, id, expires).run();
    }

    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
    });

    const [expiredA, expiredB, fresh] = drafts.map(({ id }) => id);
    const { results } = await env.DB.prepare(
      "SELECT id FROM studio_file_drafts WHERE id IN (?,?,?)",
    )
      .bind(expiredA, expiredB, fresh)
      .all();
    expect(results).toEqual([{ id: fresh }]);
    expect(await env.DOCUMENTS.head(expiredA)).toBeNull();
    expect(await env.DOCUMENTS.head(expiredB)).toBeNull();
    expect(await env.DOCUMENTS.head(fresh)).not.toBeNull();

    await env.DOCUMENTS.delete(fresh);
    await env.DB.prepare("DELETE FROM studio_file_drafts WHERE id=?")
      .bind(fresh)
      .run();
  },
);

it.each(["true", "false"])(
  "runs Jira privacy maintenance in schedule mode %s",
  async (mode) => {
    vi.clearAllMocks();
    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      NANGO_JIRA_INTEGRATION_ID: "jira-prod",
      NANGO_JIRA_REPORTING_CONNECTION_ID: "owner-prod",
    });
    expect(runJiraPrivacyMaintenance).toHaveBeenCalledTimes(1);
    const call = vi.mocked(runJiraPrivacyMaintenance).mock.calls[0];
    expect(call[0] === env.DB).toBe(true);
    expect(call[1]).toMatchObject({
      jiraIntegrationId: "jira-prod",
      jiraReportingConnectionId: "owner-prod",
    });
  },
);

it("surfaces Jira maintenance failures while other scheduled jobs still run", async () => {
  vi.clearAllMocks();
  vi.mocked(runJiraPrivacyMaintenance).mockRejectedValueOnce(
    new Error("Jira privacy maintenance failed"),
  );
  await expect(
    worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
    }),
  ).rejects.toThrow("Scheduled jobs failed");
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
});

it("surfaces booking job failures while other scheduled jobs still run", async () => {
  vi.clearAllMocks();
  vi.mocked(runBookingJobs).mockRejectedValueOnce(
    new Error("Booking jobs failed"),
  );
  await expect(
    worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
    }),
  ).rejects.toThrow("Scheduled jobs failed");
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
  expect(runJiraPrivacyMaintenance).toHaveBeenCalledTimes(1);
});

it.each(["true", "false"])(
  "keeps other scheduled jobs running when the collection outbox fails in mode %s",
  async (mode) => {
    vi.clearAllMocks();
    const outboxFailure = new Error("Collection outbox unavailable");
    const database = new Proxy(env.DB, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes("DELETE FROM savia_flows_collection_event_outbox"))
              throw outboxFailure;
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const flowsFetch = vi.fn(async () => Response.json({ accepted: true }));
    const result = worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      DB: database,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      SAVIA_FLOWS: { fetch: flowsFetch },
      SAVIA_FLOWS_BRIDGE_SECRET: "test-collection-outbox-bridge-secret",
    });
    await expect(result).rejects.toMatchObject({ errors: [outboxFailure] });
    expect(flowsFetch).not.toHaveBeenCalled();
    expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
    expect(runScheduledNotifications).toHaveBeenCalledTimes(1);
    expect(runBookingJobs).toHaveBeenCalledTimes(1);
  },
);

it("cleans private WhatsApp media even after webhook secrets are removed", async () => {
  vi.clearAllMocks();
  const key = "whatsapp/inbound/2026-09-01/7/expired";
  const documents = {
    list: vi.fn().mockResolvedValue({
      objects: [{ key, uploaded: new Date("2026-09-01T00:00:00Z") }],
    }),
    delete: vi.fn(),
  } as unknown as R2Bucket;
  await worker.scheduled(
    {
      scheduledTime: Date.parse("2026-10-07T12:05:00.000Z"),
    } as ScheduledController,
    {
      ...localSchedulerEnv,
      WHATSAPP_PROCESSING_MODE: "events",
      DOCUMENTS: documents,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
      WHATSAPP_META_APP_SECRET: undefined,
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: undefined,
    },
  );
  expect(documents.delete).toHaveBeenCalledWith([key]);
  expect(drainWhatsappInbox).not.toHaveBeenCalled();
});

it.each(["true", "false"])(
  "passes the principal-owned monitor transport in scheduler mode %s",
  async (mode) => {
    vi.clearAllMocks();
    const monitorFetch = vi.fn<typeof fetch>();
    await createApiRuntime(
      {
        ...localSchedulerEnv,
        SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
        CRM_INTEGRATION_KEY: "monitor-test-key",
      },
      { monitorFetch },
    ).scheduled();
    expect(runPluginMonitors).toHaveBeenCalledTimes(1);
    const call = vi.mocked(runPluginMonitors).mock.calls[0];
    expect(call[0]).toBe(env.DB);
    expect(call[1]).toMatchObject({
      integrationKey: "monitor-test-key",
      fetcher: monitorFetch,
    });
    expect(monitorFetch).not.toHaveBeenCalled();
  },
);
it("skips WhatsApp media cleanup off the event recovery boundary while running other minute jobs", async () => {
  vi.clearAllMocks();
  const documents = {
    list: vi.fn().mockResolvedValue({ objects: [] }),
    delete: vi.fn(),
  } as unknown as R2Bucket;

  await worker.scheduled(
    {
      scheduledTime: Date.parse("2026-10-07T12:06:00.000Z"),
    } as ScheduledController,
    {
      ...localSchedulerEnv,
      WHATSAPP_PROCESSING_MODE: "events",
      DOCUMENTS: documents,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
    },
  );

  expect(documents.list).not.toHaveBeenCalled();
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
});

it("recovers event-driven WhatsApp scopes on the five-minute boundary and attempts every wake", async () => {
  vi.clearAllMocks();
  vi.mocked(recoverWhatsappScopes).mockResolvedValueOnce([
    { connectionId: "connection-1", contact: "+15550000001" },
    { connectionId: "connection-1", contact: "+15550000002" },
  ]);
  vi.mocked(wakeWhatsappScope)
    .mockRejectedValueOnce(new Error("dispatcher unavailable"))
    .mockResolvedValueOnce(undefined);

  await expect(
    worker.scheduled(
      {
        scheduledTime: Date.parse("2026-10-07T12:05:00.000Z"),
      } as ScheduledController,
      {
        ...localSchedulerEnv,
        WHATSAPP_PROCESSING_MODE: "events",
        WHATSAPP_META_APP_SECRET: "test-app-secret",
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: "test-verify-token",
        WHATSAPP_DISPATCHER: {} as DurableObjectNamespace,
        SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
      },
    ),
  ).rejects.toThrow("Scheduled jobs failed");

  expect(cleanupChannelState).toHaveBeenCalledTimes(1);
  expect(recoverWhatsappScopes).toHaveBeenCalledTimes(1);
  expect(wakeWhatsappScope).toHaveBeenCalledTimes(2);
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
});

it("does not recover event-driven WhatsApp scopes off the five-minute boundary", async () => {
  vi.clearAllMocks();

  await worker.scheduled(
    {
      scheduledTime: Date.parse("2026-10-07T12:06:00.000Z"),
    } as ScheduledController,
    {
      ...localSchedulerEnv,
      WHATSAPP_PROCESSING_MODE: "events",
      WHATSAPP_META_APP_SECRET: "test-app-secret",
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: "test-verify-token",
      WHATSAPP_DISPATCHER: {} as DurableObjectNamespace,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: "true",
    },
  );

  expect(cleanupChannelState).not.toHaveBeenCalled();
  expect(recoverWhatsappScopes).not.toHaveBeenCalled();
  expect(wakeWhatsappScope).not.toHaveBeenCalled();
  expect(runBookingJobs).toHaveBeenCalledTimes(1);
  expect(runScheduledWorkflows).toHaveBeenCalledTimes(1);
});

it.each(["true", "false"])(
  "passes the private Request binding to the scheduler in workflow-only mode %s",
  async (mode) => {
    vi.clearAllMocks();
    const binding = { fetch: vi.fn() };
    await worker.scheduled({} as ScheduledController, {
      ...localSchedulerEnv,
      SAVIA_WORKFLOW_ONLY_SCHEDULE: mode,
      SAVIA_REQUEST: binding,
    });
    expect(vi.mocked(runScheduledWorkflows).mock.calls[0][5]).toBe(binding);
    expect(binding.fetch).not.toHaveBeenCalled();
  },
);
