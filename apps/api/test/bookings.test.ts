import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { PersonalCalendarService } from "../src/personal-calendars/service";
import { createPersonalIntegrationProviderRegistry } from "../src/personal-integrations/providers";
import { bootstrapSchema, reservationSchema } from "../src/bookings/contracts";
import { digest } from "../src/bookings/domain";
import {
  AuthenticationError,
  type AppActor,
  type Authenticator,
} from "../src/auth/types";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);
beforeAll(async () => {
  for (const sql of migrations)
    for (const entry of sql.split("--> statement-breakpoint")) {
      const statement = entry
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
});
let sequence = 997000;
async function fixture(
  captchaOptions?: Parameters<typeof createApp>[22],
  database: D1Database = env.DB,
  nango?: NonNullable<Parameters<typeof createApp>[15]>["nango"],
) {
  const tenantId = ++sequence,
    principalId = crypto.randomUUID(),
    now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?)",
  )
    .bind(tenantId, `booking-${tenantId}`, "Booking tenant", now, now)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)",
  )
    .bind(
      principalId,
      "savia:better-auth",
      principalId,
      `${principalId}@example.test`,
      "Professional",
      now,
      now,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'tenant_admin',1,?,?)",
  )
    .bind(crypto.randomUUID(), principalId, tenantId, now, now)
    .run();
  const actor: AppActor = {
    principal: {
      id: principalId,
      issuer: "savia:better-auth",
      subject: principalId,
      email: `${principalId}@example.test`,
      displayName: "Professional",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    globalRoles: [],
    memberships: [
      {
        id: principalId,
        principalId,
        tenantId,
        agencyId: tenantId,
        role: "tenant_admin",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  const args: Parameters<typeof createApp> = [database];
  args[3] = { authenticate: async () => actor } as Authenticator;
  args[15] = {
    providers: createPersonalIntegrationProviderRegistry({}),
    calendarSecret: "booking agenda test secret",
    nango,
  };
  args[22] = captchaOptions ?? {
    publicOrigin: "http://localhost:5173",
    disableCaptcha: true,
  };
  const app = createApp(...args),
    base = `/v1/tenants/${tenantId}/booking`;
  const response = await app.request(base);
  expect(response.status).toBe(200);
  const boot = ((await response.json()) as any).data;
  expect(bootstrapSchema.parse(boot)).toHaveProperty("agenda", boot.agenda);
  const professionalId = crypto.randomUUID(),
    serviceId = crypto.randomUUID();
  const settings = {
    ...boot.settings,
    enabled: true,
    published: true,
    title: "Appointments",
    timeZone: "UTC",
    leadMinutes: 0,
    horizonDays: 60,
    cancellationMinutes: 0,
    reminderMinutes: 1440,
    professionals: [
      {
        id: professionalId,
        principalId,
        enabled: true,
        weekly: Array.from({ length: 7 }, (_, day) => ({
          day,
          start: "09:00",
          end: "17:00",
        })),
        exceptions: [],
      },
    ],
    services: [
      {
        id: serviceId,
        name: "Consultation",
        description: "",
        durationMinutes: 30,
        bufferMinutes: 15,
        enabled: true,
        professionalIds: [professionalId],
      },
    ],
  };
  const saved = await app.request(base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
  expect(saved.status).toBe(200);
  const data = ((await saved.json()) as any).data;
  const token = new URL(data.publicUrl).pathname.split("/").at(-1)!;
  const publicBase = `/api/public/bookings/${token}`;
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const slots = await app.request(
    `${publicBase}/slots?serviceId=${serviceId}&professionalId=${professionalId}&date=${date}`,
  );
  expect(slots.status).toBe(200);
  const startsAt = ((await slots.json()) as any).data.slots[0].startsAt;
  const payload = {
    serviceId,
    professionalId,
    startsAt,
    customerName: "Customer",
    customerEmail: "customer@example.test",
    captchaToken: "",
  };
  const reserve = (key = crypto.randomUUID(), body = payload) =>
    app.request(`${publicBase}/reservations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": key,
        "cf-connecting-ip": `192.0.${Math.floor(tenantId / 256) % 256}.${tenantId % 256}`,
      },
      body: JSON.stringify(body),
    });
  return {
    app,
    actor,
    tenantId,
    principalId,
    professionalId,
    serviceId,
    base,
    publicBase,
    settings: data.settings,
    payload,
    reserve,
  };
}

it("paginates reservation history with a stable order for identical start times", async () => {
  const f = await fixture();
  const startsAt = f.payload.startsAt;
  const endsAt = new Date(Date.parse(startsAt) + 1800000).toISOString();
  await env.DB.prepare(
    `WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n<501)
     INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,created_at)
     SELECT printf('00000000-0000-4000-8000-%012d', n),?,?,? ,?,'Consultation','Test professional',?,?,0,'Test customer','test@example.test', printf('history-token-%d', n),printf('history-key-%d', n),'history-test','confirmed',? FROM rows`,
  )
    .bind(
      f.tenantId,
      f.professionalId,
      f.principalId,
      f.serviceId,
      startsAt,
      endsAt,
      startsAt,
    )
    .run();
  const range = new URLSearchParams({ from: startsAt, to: endsAt });
  const url = `${f.base}/reservations`;
  const first = await f.app.request(`${url}?${range}`);
  expect(first.status).toBe(200);
  const body = (await first.json()) as {
    data: { id: string }[];
    nextCursor?: string;
  };
  expect(body.data).toHaveLength(500);
  expect(body.nextCursor).toBeTruthy();
  range.set("cursor", body.nextCursor!);
  const second = await f.app.request(`${url}?${range}`);
  expect(second.status).toBe(200);
  expect(await second.json()).toEqual({
    data: [
      expect.objectContaining({ id: "00000000-0000-4000-8000-000000000501" }),
    ],
  });
  expect(body.data.at(-1)?.id).toBe("00000000-0000-4000-8000-000000000500");
});

function countingDatabase(
  database: D1Database,
  counts: Record<string, number>,
) {
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare")
        return (sql: string) => {
          if (/(?:FROM|JOIN)\s+tenant_booking_jobs/i.test(sql))
            counts.jobs = (counts.jobs ?? 0) + 1;
          if (/personal_integration_connections/i.test(sql))
            counts.connections = (counts.connections ?? 0) + 1;
          if (/tenant_booking_calendar_grants/i.test(sql))
            counts.grants = (counts.grants ?? 0) + 1;
          return target.prepare(sql);
        };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
}

it("configures only active same-tenant Savia professionals and rejects stale settings", async () => {
  const f = await fixture(),
    other = await fixture();
  expect(f.settings.conferenceProvider).toBe("automatic");
  const save = (body: any) =>
    f.app.request(f.base, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  expect(
    (
      await save({
        ...f.settings,
        professionals: [
          { ...f.settings.professionals[0], principalId: other.principalId },
        ],
      })
    ).status,
  ).toBe(422);
  expect((await save({ ...f.settings, version: 0 })).status).toBe(409);
  expect((await f.app.request(other.base)).status).toBe(403);
});

it("keeps a selected Jitsi room without a calendar grant and through rescheduling", async () => {
  const f = await fixture();
  const saved = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...f.settings, conferenceProvider: "jitsi" }),
  });
  expect(saved.status).toBe(200);
  const created = await f.reserve();
  expect(created.status).toBe(201);
  const payload = (await created.json()) as any;
  const reservation = payload.data.reservation;
  expect(reservation.conference).toMatchObject({
    provider: "jitsi",
    status: "ready",
  });
  expect(reservation.conference.joinUrl).toMatch(
    /^https:\/\/meet\.jit\.si\/savia-/,
  );
  const room = reservation.conference.joinUrl;
  const agenda = await f.app.request(
    `/v1/personal-integrations/bookings?from=${encodeURIComponent(new Date(Date.parse(reservation.startsAt) - 60000).toISOString())}&to=${encodeURIComponent(new Date(Date.parse(reservation.endsAt) + 60000).toISOString())}&timeZone=UTC`,
  );
  expect(((await agenda.json()) as any).data[0].conference.joinUrl).toBe(room);
  const manageToken = new URL(payload.data.managementUrl).pathname
    .split("/")
    .at(-1)!;
  const date = new Date(Date.parse(reservation.startsAt) + 86400000)
    .toISOString()
    .slice(0, 10);
  const slots = await f.app.request(
    `/api/public/bookings/manage/${manageToken}/slots?date=${date}`,
  );
  const nextStart = ((await slots.json()) as any).data.slots.find(
    (slot: any) => slot.startsAt !== reservation.startsAt,
  ).startsAt;
  const changed = await f.app.request(
    `/api/public/bookings/manage/${manageToken}/reschedule`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: reservation.version,
        startsAt: nextStart,
      }),
    },
  );
  expect(changed.status).toBe(200);
  expect(((await changed.json()) as any).data.conference.joinUrl).toBe(room);
  const updatedSettings = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      version: 2,
      conferenceProvider: "automatic",
    }),
  });
  expect(updatedSettings.status).toBe(200);
  const bootstrap = await f.app.request(
    `/api/public/bookings/manage/${manageToken}`,
  );
  expect(
    ((await bootstrap.json()) as any).data.reservation.conference.joinUrl,
  ).toBe(room);
});

it("lists a professional's own confirmed agenda with interval overlap and safe fields", async () => {
  const f = await fixture();
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const disabled = {
    ...f.settings,
    enabled: false,
    published: false,
    professionals: f.settings.professionals.map((professional: any) => ({
      ...professional,
      enabled: false,
    })),
    services: f.settings.services.map((service: any) => ({
      ...service,
      enabled: false,
    })),
  };
  await env.DB.prepare(
    "UPDATE tenant_booking_settings SET config=? WHERE tenant_id=?",
  )
    .bind(JSON.stringify(disabled), f.tenantId)
    .run();
  const from = new Date(
    Date.parse(reservation.startsAt) + 5 * 60000,
  ).toISOString();
  const to = new Date(Date.parse(reservation.endsAt) + 5 * 60000).toISOString();
  const response = await f.app.request(
    `/v1/personal-integrations/bookings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&timeZone=UTC`,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body = (await response.json()) as any;
  expect(body.data).toHaveLength(1);
  expect(body.data[0]).toMatchObject({
    id: reservation.id,
    tenantId: f.tenantId,
    tenantSlug: `booking-${f.tenantId}`,
    tenantName: "Booking tenant",
    serviceName: "Consultation",
    professionalName: "Professional",
    customerName: "Customer",
    customerEmail: "customer@example.test",
    startsAt: reservation.startsAt,
    endsAt: reservation.endsAt,
    timeZone: "UTC",
    status: "confirmed",
    version: 1,
    externalEvent: null,
  });
  expect(JSON.stringify(body)).not.toMatch(
    /manage_token|request_hash|request_key|connection_id|access_token/i,
  );
  const touchesOnlyAtEnd = await f.app.request(
    `/v1/personal-integrations/bookings?from=${encodeURIComponent(reservation.endsAt)}&to=${encodeURIComponent(new Date(Date.parse(reservation.endsAt) + 60000).toISOString())}&timeZone=UTC`,
  );
  expect(((await touchesOnlyAtEnd.json()) as any).data).toHaveLength(0);
});

it("loads reservation delivery and assigned-calendar eligibility with bounded queries", async () => {
  const counts: Record<string, number> = {};
  const f = await fixture(undefined, countingDatabase(env.DB, counts));
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const otherPrincipalId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?, 'savia:better-auth', ?, ?, 'Other professional',1,?,?)",
  )
    .bind(
      otherPrincipalId,
      otherPrincipalId,
      `${otherPrincipalId}@example.test`,
      now,
      now,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'operator',1,?,?)",
  )
    .bind(crypto.randomUUID(), otherPrincipalId, f.tenantId, now, now)
    .run();

  const connectedId = crypto.randomUUID();
  const disconnectedId = crypto.randomUUID();
  for (const [id, principalId, provider, status] of [
    [connectedId, f.principalId, "google_calendar", "connected"],
    [disconnectedId, otherPrincipalId, "outlook", "disconnected"],
  ]) {
    await env.DB.prepare(
      "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,external_account_label,external_account_id,scopes,last_validated_at,disconnected_at,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,NULL,'[]',?,NULL,?,?)",
    )
      .bind(id, principalId, provider, id, provider, status, now, now, now)
      .run();
    await env.DB.prepare(
      "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,?,?)",
    )
      .bind(f.tenantId, principalId, provider, id)
      .run();
  }

  const extraIds: string[] = [];
  for (let index = 0; index < 98; index++) {
    const id = crypto.randomUUID();
    extraIds.push(id);
    const assignedPrincipal =
      index % 2 === 0 ? f.principalId : otherPrincipalId;
    await env.DB.prepare(
      "INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,version,created_at) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?, ?,?,'confirmed',1,?)",
    )
      .bind(
        id,
        f.tenantId,
        assignedPrincipal === f.principalId
          ? f.professionalId
          : crypto.randomUUID(),
        assignedPrincipal,
        f.serviceId,
        "Consultation",
        assignedPrincipal === f.principalId
          ? "Professional"
          : "Other professional",
        reservation.startsAt,
        reservation.endsAt,
        `Customer ${index}`,
        `customer-${index}@example.test`,
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        now,
      )
      .run();
  }

  Object.keys(counts).forEach((key) => delete counts[key]);
  const response = await f.app.request(
    `${f.base}/reservations?from=${encodeURIComponent(new Date(Date.parse(reservation.startsAt) - 60000).toISOString())}&to=${encodeURIComponent(new Date(Date.parse(reservation.endsAt) + 60000).toISOString())}`,
  );
  expect(response.status).toBe(200);
  const rows = ((await response.json()) as any).data;
  expect(rows).toHaveLength(99);
  expect(
    rows.filter(
      (row: any) => extraIds.includes(row.id) && row.canGenerateConference,
    ),
  ).toHaveLength(49);
  expect(counts.jobs).toBe(3);
  expect(counts.connections).toBeLessThanOrEqual(1);
  expect(counts.grants).toBeLessThanOrEqual(1);
});

it("queues video-link generation once for the assigned professional and keeps the booking revision", async () => {
  const f = await fixture();
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const connectionId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,external_account_label,external_account_id,scopes,last_validated_at,disconnected_at,created_at,updated_at) VALUES(?,?, 'google_calendar', ?, 'calendar', 'connected', NULL, NULL, '[]', ?, NULL, ?, ?)",
  )
    .bind(connectionId, f.principalId, connectionId, now, now, now)
    .run();
  await env.DB.prepare(
    "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,'google_calendar',?)",
  )
    .bind(f.tenantId, f.principalId, connectionId)
    .run();

  const request = () =>
    f.app.request(`${f.base}/reservations/${reservation.id}/conference`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: reservation.version }),
    });
  await env.DB.prepare(
    "INSERT INTO tenant_booking_delivery_locks(tenant_id,booking_id,lease_until,lease_token) VALUES(?,?,?,?)",
  )
    .bind(f.tenantId, reservation.id, Date.now() + 60000, crypto.randomUUID())
    .run();
  expect((await request()).status).toBe(409);
  expect(
    (
      await env.DB.prepare(
        "SELECT conference_status FROM tenant_bookings WHERE id=?",
      )
        .bind(reservation.id)
        .first<any>()
    )?.conference_status,
  ).toBeNull();
  await env.DB.prepare(
    "DELETE FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=?",
  )
    .bind(f.tenantId, reservation.id)
    .run();
  const first = await request();
  expect(first.status).toBe(200);
  const body = (await first.json()) as any;
  expect(body.data).toMatchObject({
    id: reservation.id,
    status: "confirmed",
    version: reservation.version,
    conference: { provider: "google_meet", status: "pending", joinUrl: null },
  });
  const second = await request();
  expect(second.status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM tenant_booking_jobs WHERE tenant_id=? AND booking_id=? AND revision=? AND kind='calendar'",
    )
      .bind(f.tenantId, reservation.id, reservation.version)
      .first(),
  ).toEqual({ count: 1 });
  await env.DB.prepare(
    "UPDATE tenant_bookings SET conference_url='https://meet.google.com/abc-defg-hij',conference_status='ready' WHERE tenant_id=? AND id=?",
  )
    .bind(f.tenantId, reservation.id)
    .run();
  expect(((await (await request()).json()) as any).data.conference).toEqual({
    provider: "google_meet",
    joinUrl: "https://meet.google.com/abc-defg-hij",
    status: "ready",
  });
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM tenant_booking_jobs WHERE tenant_id=? AND booking_id=? AND revision=? AND kind='calendar'",
    )
      .bind(f.tenantId, reservation.id, reservation.version)
      .first(),
  ).toEqual({ count: 1 });
});

it.each(["reschedule", "cancel"] as const)(
  "keeps calendar sync when video generation commits during %s",
  async (action) => {
    let beforeChange: (() => Promise<void>) | undefined;
    let changingReservation = false;
    const database = new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare")
          return (sql: string) => {
            if (sql.startsWith("DELETE FROM tenant_booking_occupancy"))
              changingReservation = true;
            return target.prepare(sql);
          };
        if (property === "batch")
          return async (statements: D1PreparedStatement[]) => {
            if (changingReservation) {
              changingReservation = false;
              await beforeChange?.();
            }
            return target.batch(statements);
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const f = await fixture(undefined, database, {
      createConnectSession: vi.fn(),
      createReconnectSession: vi.fn(),
      getConnection: vi.fn(),
      deleteConnection: vi.fn(),
      proxy: vi.fn(async ({ path }) => {
        if (path !== "/calendar/v3/freeBusy")
          throw new Error("Unexpected calendar request");
        return Response.json({ calendars: { primary: { busy: [] } } });
      }),
    });
    const created = await f.reserve();
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as {
      data: { managementUrl: string; reservation: unknown };
    };
    const reservation = reservationSchema.parse(data.reservation);
    expect(reservation.calendarProvider).toBeNull();
    const connectionId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,'google_calendar',?,'calendar','connected','[]','now','now')",
    )
      .bind(connectionId, f.principalId, connectionId)
      .run();
    await env.DB.prepare(
      "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,'google_calendar',?)",
    )
      .bind(f.tenantId, f.principalId, connectionId)
      .run();

    const post = (url: string, body: Record<string, unknown>) =>
      f.app.request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    beforeChange = async () => {
      const link = await post(
        `${f.base}/reservations/${reservation.id}/conference`,
        { version: reservation.version },
      );
      expect(link.status).toBe(200);
      expect(await link.json()).toMatchObject({
        data: {
          calendarProvider: "google_calendar",
          calendarStatus: "pending",
          version: reservation.version,
        },
      });
    };
    const manage = new URL(data.managementUrl).pathname.replace(
      "/public/",
      "/api/public/",
    );
    const newStart = new Date(
      Date.parse(reservation.startsAt) + 3600000,
    ).toISOString();
    const updated = await post(`${manage}/${action}`, {
      version: reservation.version,
      ...(action === "reschedule" ? { startsAt: newStart } : {}),
    });
    expect(updated.status).toBe(200);
    expect.soft(await updated.json()).toMatchObject({
      data: {
        version: reservation.version + 1,
        status: action === "reschedule" ? "confirmed" : "cancelled",
        startsAt: action === "reschedule" ? newStart : reservation.startsAt,
        calendarProvider: "google_calendar",
        calendarStatus: "pending",
        conference:
          action === "reschedule"
            ? { provider: "google_meet", status: "pending" }
            : null,
      },
    });
    const calendarJobs = await env.DB.prepare(
      "SELECT revision,status FROM tenant_booking_jobs WHERE tenant_id=? AND booking_id=? AND kind='calendar' ORDER BY revision",
    )
      .bind(f.tenantId, reservation.id)
      .all();
    expect(calendarJobs.results).toEqual([
      { revision: reservation.version, status: "skipped" },
      { revision: reservation.version + 1, status: "pending" },
    ]);
  },
);

it("queues Zoom conference generation only from the assigned professional's pinned account", async () => {
  const f = await fixture();
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const now = new Date().toISOString();
  const calendarConnectionId = crypto.randomUUID();
  const zoomConnectionId = crypto.randomUUID();
  for (const [connectionId, provider] of [
    [calendarConnectionId, "google_calendar"],
    [zoomConnectionId, "zoom"],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,external_account_label,external_account_id,scopes,last_validated_at,disconnected_at,created_at,updated_at) VALUES(?,?,?,?,?,'connected',NULL,NULL,'[]',?,NULL,?,?)",
    )
      .bind(
        connectionId,
        f.principalId,
        provider,
        connectionId,
        provider,
        now,
        now,
        now,
      )
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id,conference_provider,zoom_connection_id) VALUES(?,?,'google_calendar',?,'auto',?)",
  )
    .bind(f.tenantId, f.principalId, calendarConnectionId, zoomConnectionId)
    .run();

  const response = await f.app.request(
    `${f.base}/reservations/${reservation.id}/conference`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: reservation.version, provider: "zoom" }),
    },
  );
  expect(response.status).toBe(200);
  expect(((await response.json()) as any).data.conference).toEqual({
    provider: "zoom",
    joinUrl: null,
    status: "pending",
  });
  expect(
    await env.DB.prepare(
      "SELECT zoom_connection_id,conference_provider,conference_status FROM tenant_bookings WHERE tenant_id=? AND id=?",
    )
      .bind(f.tenantId, reservation.id)
      .first(),
  ).toEqual({
    zoom_connection_id: zoomConnectionId,
    conference_provider: null,
    conference_status: "pending",
  });
  await env.DB.prepare(
    "UPDATE tenant_bookings SET conference_status='failed' WHERE id=?",
  )
    .bind(reservation.id)
    .run();
  const from = new Date(
    Date.parse(reservation.startsAt) - 60_000,
  ).toISOString();
  const to = new Date(Date.parse(reservation.endsAt) + 60_000).toISOString();
  const list = async () =>
    (
      (await (
        await f.app.request(
          `${f.base}/reservations?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        )
      ).json()) as any
    ).data;
  expect(
    (await list()).find((item: any) => item.id === reservation.id),
  ).toMatchObject({
    availableConferenceProviders: ["zoom"],
    canGenerateConference: true,
  });
  await env.DB.prepare(
    "UPDATE tenant_booking_calendar_grants SET zoom_connection_id=NULL WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .run();
  expect(
    (await list()).find((item: any) => item.id === reservation.id),
  ).toMatchObject({
    availableConferenceProviders: [],
    canGenerateConference: false,
  });
});

it("rejects video-link generation for another professional and cancelled reservations", async () => {
  const f = await fixture();
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const input = JSON.stringify({ version: reservation.version });
  const endpoint = `${f.base}/reservations/${reservation.id}/conference`;
  const otherActor = {
    ...f.actor,
    principal: { ...f.actor.principal, id: "another-professional" },
    memberships: f.actor.memberships.map((membership) => ({
      ...membership,
      role: "operator",
    })),
  };
  const otherAppArgs: Parameters<typeof createApp> = [env.DB];
  otherAppArgs[3] = { authenticate: async () => otherActor } as Authenticator;
  const otherApp = createApp(...otherAppArgs);
  const denied = await otherApp.request(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: input,
  });
  expect(denied.status).toBe(403);

  await env.DB.prepare(
    "UPDATE tenant_bookings SET status='cancelled',version=version+1 WHERE tenant_id=? AND id=?",
  )
    .bind(f.tenantId, reservation.id)
    .run();
  const cancelled = await f.app.request(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: reservation.version + 1 }),
  });
  expect(cancelled.status).toBe(409);
});

it("keeps an administrator's agenda limited to their own current membership", async () => {
  const f = await fixture();
  const own = ((await (await f.reserve()).json()) as any).data.reservation;
  const otherPrincipalId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)",
  )
    .bind(
      otherPrincipalId,
      "savia:better-auth",
      otherPrincipalId,
      `${otherPrincipalId}@example.test`,
      "Other professional",
      now,
      now,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'operator',1,?,?)",
  )
    .bind(crypto.randomUUID(), otherPrincipalId, f.tenantId, now, now)
    .run();
  await env.DB.prepare(
    "INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,version,calendar_provider,calendar_connection_id,external_id,created_at,customer_locale) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?, ?,?,'confirmed',1,NULL,NULL,NULL,?,'en')",
  )
    .bind(
      crypto.randomUUID(),
      f.tenantId,
      crypto.randomUUID(),
      otherPrincipalId,
      crypto.randomUUID(),
      "Other service",
      "Other professional",
      own.startsAt,
      own.endsAt,
      "Private customer",
      "private@example.test",
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      now,
    )
    .run();
  const from = new Date(Date.parse(own.startsAt) - 60000).toISOString();
  const to = new Date(Date.parse(own.endsAt) + 60000).toISOString();
  const url = `/v1/personal-integrations/bookings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&timeZone=UTC`;
  const first = ((await (await f.app.request(url)).json()) as any).data;
  expect(first.map((entry: any) => entry.customerName)).toEqual(["Customer"]);
  f.actor.credential = { kind: "oauth", scopes: ["savia.api.read"] };
  const oauthResponse = await f.app.request(url);
  expect(oauthResponse.status).toBe(200);
  expect(((await oauthResponse.json()) as any).data).toEqual(first);
  f.actor.credential = { kind: "oauth", scopes: [] };
  expect((await f.app.request(url)).status).toBe(403);
  f.actor.credential = {
    kind: "personal-api-key",
    keyId: crypto.randomUUID(),
    tenantId: f.tenantId,
    scopes: ["recordings:read"],
  };
  expect((await f.app.request(url)).status).toBe(403);
  delete f.actor.credential;
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id=?",
  )
    .bind(f.principalId)
    .run();
  expect(((await (await f.app.request(url)).json()) as any).data).toEqual([]);
});

it("validates agenda ranges and follows only the current saved calendar connection", async () => {
  const f = await fixture();
  const booking = ((await (await f.reserve()).json()) as any).data;
  const from = new Date(
    Date.parse(booking.reservation.startsAt) - 60000,
  ).toISOString();
  const to = new Date(
    Date.parse(booking.reservation.endsAt) + 60000,
  ).toISOString();
  const url = (query: string) => `/v1/personal-integrations/bookings?${query}`;
  const valid = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&timeZone=UTC`;
  expect(
    (
      await f.app.request(
        url(valid.replace("timeZone=UTC", "timeZone=Invalid%2FZone")),
      )
    ).status,
  ).toBe(422);
  expect(
    (
      await f.app.request(
        url(
          `from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}&timeZone=UTC`,
        ),
      )
    ).status,
  ).toBe(422);
  expect(
    (
      await f.app.request(
        url(
          `from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(Date.parse(from) + 63 * 86400000).toISOString())}&timeZone=UTC`,
        ),
      )
    ).status,
  ).toBe(422);

  const connectionId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,external_account_label,external_account_id,scopes,last_validated_at,disconnected_at,created_at,updated_at) VALUES(?,?, 'google_calendar', ?, 'calendar', 'connected', NULL, NULL, '[]', ?, NULL, ?, ?)",
  )
    .bind(
      connectionId,
      f.principalId,
      connectionId,
      timestamp,
      timestamp,
      timestamp,
    )
    .run();
  await env.DB.prepare(
    "UPDATE tenant_bookings SET calendar_provider='google_calendar',calendar_connection_id=?,external_id='saved-event' WHERE id=?",
  )
    .bind(connectionId, booking.reservation.id)
    .run();
  const first = ((await (await f.app.request(url(valid))).json()) as any)
    .data[0];
  expect(first.externalEvent).toEqual({
    provider: "google_calendar",
    id: "saved-event",
  });

  await env.DB.prepare(
    "UPDATE personal_integration_connections SET status='disconnected',disconnected_at=?,updated_at=? WHERE id=?",
  )
    .bind(timestamp, timestamp, connectionId)
    .run();
  const replacementId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,external_account_label,external_account_id,scopes,last_validated_at,disconnected_at,created_at,updated_at) VALUES(?,?, 'google_calendar', ?, 'calendar', 'connected', NULL, NULL, '[]', ?, NULL, ?, ?)",
  )
    .bind(
      replacementId,
      f.principalId,
      replacementId,
      timestamp,
      timestamp,
      timestamp,
    )
    .run();
  const stale = ((await (await f.app.request(url(valid))).json()) as any)
    .data[0];
  expect(stale.externalEvent).toBeNull();

  const move = new Date(
    Date.parse(booking.reservation.startsAt) + 60 * 60000,
  ).toISOString();
  const manageToken = new URL(booking.managementUrl).pathname.split("/").at(-1);
  const rescheduled = await f.app.request(
    `/api/public/bookings/manage/${manageToken}/reschedule`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, startsAt: move }),
    },
  );
  expect(rescheduled.status).toBe(200);
  expect(
    ((await (await f.app.request(url(valid))).json()) as any).data,
  ).toEqual([]);
  const newRange = `from=${encodeURIComponent(move)}&to=${encodeURIComponent(new Date(Date.parse(move) + 31 * 60000).toISOString())}&timeZone=UTC`;
  expect(
    ((await (await f.app.request(url(newRange))).json()) as any).data[0]
      .startsAt,
  ).toBe(move);
  const cancelled = await f.app.request(
    `/api/public/bookings/manage/${manageToken}/cancel`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 2 }),
    },
  );
  expect(cancelled.status).toBe(200);
  expect(
    ((await (await f.app.request(url(newRange))).json()) as any).data,
  ).toEqual([]);
});

it("requires an authenticated session for the personal booking feed", async () => {
  const app = createApp(env.DB, undefined, undefined, {
    authenticate: async () => {
      throw new AuthenticationError(
        "AUTHENTICATION_REQUIRED",
        "An active session is required",
      );
    },
  });
  const response = await app.request(
    "/v1/personal-integrations/bookings?from=2026-10-03T00%3A00%3A00.000Z&to=2026-10-04T00%3A00%3A00.000Z&timeZone=UTC",
  );
  expect(response.status).toBe(401);
});

it("blocks recurring My Day meetings only after the professional grants agenda access", async () => {
  const f = await fixture();
  const calendars = new PersonalCalendarService(env.DB, {
    secret: "booking agenda test secret",
  });
  const compact = (instant: string) =>
    new Date(instant)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const meetingEnd = new Date(
    Date.parse(f.payload.startsAt) + 30 * 60000,
  ).toISOString();
  await calendars.create(f.principalId, {
    kind: "import",
    name: "Private calendar",
    timeZone: "UTC",
    color: "blue",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:private-meeting",
      `DTSTART:${compact(f.payload.startsAt)}`,
      `DTEND:${compact(meetingEnd)}`,
      "RRULE:FREQ=DAILY;COUNT=2",
      "SUMMARY:Confidential meeting",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  const url = `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${f.payload.startsAt.slice(0, 10)}`;
  const before = ((await (await f.app.request(url)).json()) as any).data.slots;
  expect(before.some((slot: any) => slot.startsAt === f.payload.startsAt)).toBe(
    true,
  );
  const grant = await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });
  expect(grant.status).toBe(200);
  expect(((await grant.json()) as any).data.agenda).toEqual({
    enabled: true,
    sourceCount: 1,
  });
  const blockedResponse = await f.app.request(url);
  const blocked = await blockedResponse.text();
  expect(blocked).not.toContain("Confidential meeting");
  expect(
    JSON.parse(blocked).data.slots.some(
      (slot: any) => slot.startsAt === f.payload.startsAt,
    ),
  ).toBe(false);
  const conflict = await f.reserve();
  expect(conflict.status).toBe(409);
  expect((await conflict.json()) as any).toMatchObject({
    error: { code: "BOOKING_TIME_CONFLICT" },
  });
  const nextDay = new Date(
    Date.parse(f.payload.startsAt) + 86400000,
  ).toISOString();
  const recurring = (
    (await (
      await f.app.request(
        url.replace(f.payload.startsAt.slice(0, 10), nextDay.slice(0, 10)),
      )
    ).json()) as any
  ).data.slots;
  expect(recurring.some((slot: any) => slot.startsAt === nextDay)).toBe(false);
  await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  expect((await f.reserve()).status).toBe(201);
});

it("keeps slots available when an authorized calendar contains an instantaneous reminder", async () => {
  const f = await fixture();
  const startsAt = f.payload.startsAt.replace(/[-:]/g, "").replace(".000", "");
  await new PersonalCalendarService(env.DB, {
    secret: "booking agenda test secret",
  }).create(f.principalId, {
    kind: "import",
    name: "Reminders",
    timeZone: "UTC",
    color: "blue",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:instantaneous-reminder",
      `DTSTART:${startsAt}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  const enabled = await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });
  expect(enabled.status).toBe(200);

  const slots = await f.app.request(
    `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${f.payload.startsAt.slice(0, 10)}`,
  );
  expect(slots.status).toBe(200);
  expect(await slots.json()).toMatchObject({
    data: {
      slots: expect.arrayContaining([
        expect.objectContaining({ startsAt: f.payload.startsAt }),
      ]),
    },
  });
  expect((await f.reserve()).status).toBe(201);
});

it("checks availability for all-day events in zones that skip midnight", async () => {
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2025-09-04T01:00:00Z"));
  try {
    const f = await fixture();
    await new PersonalCalendarService(env.DB, {
      secret: "booking agenda test secret",
    }).create(f.principalId, {
      kind: "import",
      name: "Local days",
      timeZone: "America/Santiago",
      color: "blue",
      content: [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:transition-day",
        "DTSTART;VALUE=DATE:20250907",
        "DTEND;VALUE=DATE:20250908",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    });
    const granted = await f.app.request(`${f.base}/agenda`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(granted.status).toBe(200);
    const slots = (day: string) =>
      f.app.request(
        `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${day}`,
      );
    const busy = await slots("2025-09-07");
    expect(busy.status).toBe(200);
    expect(await busy.json()).toMatchObject({ data: { slots: [] } });
    const next = await slots("2025-09-08");
    expect(next.status).toBe(200);
    expect(await next.json()).toMatchObject({
      data: {
        slots: expect.arrayContaining([
          {
            startsAt: "2025-09-08T09:00:00.000Z",
            endsAt: "2025-09-08T09:30:00.000Z",
          },
        ]),
      },
    });
  } finally {
    clock.mockRestore();
  }
});

it("uses the source timezone for all-day meetings and keeps transparent events bookable", async () => {
  const f = await fixture();
  await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      professionals: f.settings.professionals.map((p: any) => ({
        ...p,
        weekly: p.weekly.map((period: any) => ({ ...period, start: "00:00" })),
      })),
    }),
  });
  const date = f.payload.startsAt.slice(0, 10);
  const nextDate = new Date(Date.parse(f.payload.startsAt) + 86400000)
    .toISOString()
    .slice(0, 10);
  const endDate = new Date(Date.parse(f.payload.startsAt) + 2 * 86400000)
    .toISOString()
    .slice(0, 10);
  await new PersonalCalendarService(env.DB, {
    secret: "booking agenda test secret",
  }).create(f.principalId, {
    kind: "import",
    name: "Private days",
    timeZone: "America/Bogota",
    color: "blue",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:busy-day",
      `DTSTART;VALUE=DATE:${date.replaceAll("-", "")}`,
      `DTEND;VALUE=DATE:${nextDate.replaceAll("-", "")}`,
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:free-day",
      `DTSTART;VALUE=DATE:${nextDate.replaceAll("-", "")}`,
      `DTEND;VALUE=DATE:${endDate.replaceAll("-", "")}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  const enabled = await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });
  expect(enabled.status).toBe(200);
  const slots = async (day: string) =>
    (
      (await (
        await f.app.request(
          `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${day}`,
        )
      ).json()) as any
    ).data.slots;
  const first = await slots(date);
  expect(
    first.some((slot: any) => slot.startsAt === `${date}T00:00:00.000Z`),
  ).toBe(true);
  expect(
    first.some((slot: any) => slot.startsAt === `${date}T10:00:00.000Z`),
  ).toBe(false);
  expect(
    (await slots(nextDate)).some(
      (slot: any) => slot.startsAt === `${nextDate}T10:00:00.000Z`,
    ),
  ).toBe(true);
});

it("does not let an administrator grant another professional's private agenda", async () => {
  const f = await fixture();
  const response = await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true, principalId: crypto.randomUUID() }),
  });
  expect(response.status).toBe(422);
  f.actor.principal.id = crypto.randomUUID();
  const ownResponse = await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });
  expect(ownResponse.status).toBe(403);
});

it("rejects a newly occupied reschedule without moving the existing appointment", async () => {
  const f = await fixture();
  const confirmed = ((await (await f.reserve()).json()) as any).data;
  const slotUrl = `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${f.payload.startsAt.slice(0, 10)}`;
  const nextSlot = ((await (await f.app.request(slotUrl)).json()) as any).data
    .slots[0];
  const compact = (instant: string) =>
    new Date(instant)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  await new PersonalCalendarService(env.DB, {
    secret: "booking agenda test secret",
  }).create(f.principalId, {
    kind: "import",
    name: "Private conflict",
    color: "blue",
    timeZone: "UTC",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:late-meeting",
      `DTSTART:${compact(nextSlot.startsAt)}`,
      `DTEND:${compact(nextSlot.endsAt)}`,
      "SUMMARY:Private title",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  await f.app.request(`${f.base}/agenda`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });
  const management = new URL(confirmed.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  const response = await f.app.request(`${management}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, startsAt: nextSlot.startsAt }),
  });
  expect(response.status).toBe(409);
  const body = await response.text();
  expect(JSON.parse(body).error.code).toBe("BOOKING_TIME_CONFLICT");
  expect(body).not.toContain("Private title");
  const existing = await env.DB.prepare(
    "SELECT starts_at,version,status FROM tenant_bookings WHERE id=?",
  )
    .bind(confirmed.reservation.id)
    .first();
  expect(existing).toMatchObject({
    starts_at: confirmed.reservation.startsAt,
    version: 1,
    status: "confirmed",
  });
});

it("loads the personal booking feed through the browser's OAuth authentication path", async () => {
  const f = await fixture();
  const reservation = ((await (await f.reserve()).json()) as any).data
    .reservation;
  const scopes = new Set(["savia.api.read"]);
  const args: Parameters<typeof createApp> = [env.DB];
  args[7] = {
    configuration: {
      issuer: "https://auth.savia.test",
      resource: "https://api.savia.test",
    },
    authenticate: async () => ({
      subject: f.principalId,
      email: f.actor.principal.email,
      displayName: f.actor.principal.displayName,
      roles: [],
      scopes,
      twoFactorEnabled: false,
    }),
  };
  const app = createApp(...args);
  const query = new URLSearchParams({
    from: new Date(Date.parse(reservation.startsAt) - 60000).toISOString(),
    to: new Date(Date.parse(reservation.endsAt) + 60000).toISOString(),
    timeZone: "America/Bogota",
  });
  const request = () =>
    app.request(`/v1/personal-integrations/bookings?${query}`, {
      headers: { authorization: "Bearer test.browser.token" },
    });
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(((await response.json()) as any).data).toMatchObject([
    { id: reservation.id, customerName: "Customer" },
  ]);

  scopes.clear();
  expect((await request()).status).toBe(403);
  scopes.add("savia.api.read");
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id=?",
  )
    .bind(f.principalId)
    .run();
  expect(((await (await request()).json()) as any).data).toEqual([]);
});

it("publishes only safe catalog data and reserves without exposing principal or customer lists", async () => {
  const f = await fixture(),
    catalog = await f.app.request(f.publicBase);
  expect(catalog.status).toBe(200);
  const text = await catalog.text();
  expect(text).not.toContain(f.principalId);
  expect(text).not.toContain("customerEmail");
  const r = await f.reserve();
  expect(r.status).toBe(201);
  const data = ((await r.json()) as any).data;
  expect(data.reservation.status).toBe("confirmed");
  expect(data.managementUrl).toContain("/public/bookings/manage/");
  expect(JSON.stringify(data)).not.toContain(f.principalId);
});

it("atomically prevents concurrent overlapping bookings including trailing buffers", async () => {
  const f = await fixture();
  const results = await Promise.all([f.reserve(), f.reserve()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const next = new Date(
    Date.parse(f.payload.startsAt) + 30 * 60000,
  ).toISOString();
  expect(
    (await f.reserve(crypto.randomUUID(), { ...f.payload, startsAt: next }))
      .status,
  ).toBe(409);
  const rows = await env.DB.prepare(
    "SELECT id FROM tenant_bookings WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .all();
  expect(rows.results).toHaveLength(1);
});

it("replays identical request keys and rejects changed payloads without duplicate jobs", async () => {
  const f = await fixture(),
    key = crypto.randomUUID();
  const first = await f.reserve(key);
  expect(first.status).toBe(201);
  const original = await first.json();
  const replay = await f.reserve(key);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual(original);
  expect(
    (await f.reserve(key, { ...f.payload, customerName: "Different customer" }))
      .status,
  ).toBe(409);
  const jobs = await env.DB.prepare(
    "SELECT kind FROM tenant_booking_jobs WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .all();
  expect(
    jobs.results.filter((row: any) => row.kind === "confirmation"),
  ).toHaveLength(1);
});

it("replays a same-key request whose availability read follows the original commit", async () => {
  let occupancyReads = 0;
  let armed = false;
  let originalAtAvailability!: () => void;
  let retryAtAvailability!: () => void;
  let releaseOriginalAvailability!: () => void;
  let releaseRetryAvailability!: () => void;
  const originalPaused = new Promise<void>(
    (resolve) => (originalAtAvailability = resolve),
  );
  const retryPaused = new Promise<void>(
    (resolve) => (retryAtAvailability = resolve),
  );
  const originalGate = new Promise<void>(
    (resolve) => (releaseOriginalAvailability = resolve),
  );
  const retryGate = new Promise<void>(
    (resolve) => (releaseRetryAvailability = resolve),
  );
  const database = new Proxy(env.DB, {
    get(target, property) {
      if (property === "prepare")
        return (sql: string) => {
          const statement = target.prepare(sql);
          if (
            !armed ||
            !sql.includes(
              "SELECT starts_at,ends_at,buffer_minutes FROM tenant_bookings",
            )
          )
            return statement;
          return {
            bind(...values: unknown[]) {
              const boundStatement = statement.bind(...values);
              return {
                async all(...args: unknown[]) {
                  const read = ++occupancyReads;
                  if (read === 1) {
                    originalAtAvailability();
                    await originalGate;
                  } else if (read === 2) {
                    retryAtAvailability();
                    await retryGate;
                  }
                  return boundStatement.all(...args);
                },
              };
            },
          };
        };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
  const f = await fixture(undefined, database);
  armed = true;
  const key = crypto.randomUUID();
  const originalRequest = f.reserve(key);
  await originalPaused;
  const retryRequest = f.reserve(key);
  await retryPaused;

  releaseOriginalAvailability();
  const original = await originalRequest.finally(releaseRetryAvailability);
  const retry = await retryRequest;
  expect(original.status).toBe(201);
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual(await original.json());
  const saved = await env.DB.batch([
    env.DB.prepare("SELECT id FROM tenant_bookings WHERE tenant_id=?").bind(
      f.tenantId,
    ),
    env.DB.prepare(
      "SELECT kind FROM tenant_booking_jobs WHERE tenant_id=? AND kind='confirmation'",
    ).bind(f.tenantId),
  ]);
  expect(saved[0].results).toHaveLength(1);
  expect(saved[1].results).toHaveLength(1);
});

it("rejects disabled membership after an availability read", async () => {
  const f = await fixture();
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id=?",
  )
    .bind(f.principalId)
    .run();
  expect((await f.reserve()).status).toBe(404);
  const rows = await env.DB.prepare(
    "SELECT id FROM tenant_bookings WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .all();
  expect(rows.results).toHaveLength(0);
});

it("supports private management capabilities, cancellation and reuse of released slots", async () => {
  const f = await fixture(),
    r = await f.reserve(),
    data = ((await r.json()) as any).data;
  const token = new URL(data.managementUrl).pathname.split("/").at(-1);
  const manage = `/api/public/bookings/manage/${token}`;
  expect((await f.app.request(manage)).status).toBe(200);
  expect(
    (await f.app.request(`/api/public/bookings/manage/${crypto.randomUUID()}`))
      .status,
  ).toBe(404);
  const cancel = await f.app.request(`${manage}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1 }),
  });
  expect(cancel.status).toBe(200);
  expect(((await cancel.json()) as any).data.status).toBe("cancelled");
  expect((await f.reserve()).status).toBe(201);
});

it.each(["workspace", "management"])(
  "replays an already saved %s cancellation without starting new jobs",
  async (surface) => {
    const f = await fixture();
    const created = ((await (await f.reserve()).json()) as any).data;
    const bookingId = created.reservation.id;
    const token = new URL(created.managementUrl).pathname.split("/").at(-1);
    const route =
      surface === "workspace"
        ? `${f.base}/reservations/${bookingId}/cancel`
        : `/api/public/bookings/manage/${token}/cancel`;
    const cancel = (version: number) =>
      f.app.request(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version }),
      });
    const results = await Promise.all([cancel(1), cancel(1)]);
    for (const response of results) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { id: bookingId, status: "cancelled", version: 2 },
      });
    }
    const listJobs = () =>
      env.DB.prepare(
        "SELECT id, revision, kind FROM tenant_booking_jobs WHERE tenant_id=? AND booking_id=? ORDER BY id",
      )
        .bind(f.tenantId, bookingId)
        .all();
    const jobs = await listJobs();
    expect(jobs.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ revision: 2, kind: "cancellation" }),
      ]),
    );
    if (surface === "management") {
      const updated = await f.app.request(f.base, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...f.settings, cancellationMinutes: 43200 }),
      });
      expect(updated.status).toBe(200);
    }
    expect((await cancel(1)).status).toBe(200);
    expect((await cancel(3)).status).toBe(409);
    expect((await listJobs()).results).toEqual(jobs.results);
  },
);

it("treats equivalent timestamp formats as the same reservation time", async () => {
  const f = await fixture();
  const created = await f.reserve();
  expect(created.status).toBe(201);
  const { data } = (await created.json()) as {
    data: {
      managementUrl: string;
      reservation: { id: string; version: number };
    };
  };
  const legacyTime = f.payload.startsAt.replace(/Z$/, "+00:00");
  await env.DB.prepare("UPDATE tenant_bookings SET starts_at=? WHERE id=?")
    .bind(legacyTime, data.reservation.id)
    .run();
  const listJobs = () =>
    env.DB.prepare(
      "SELECT revision,kind FROM tenant_booking_jobs WHERE booking_id=? ORDER BY revision,kind",
    )
      .bind(data.reservation.id)
      .all();
  const jobs = (await listJobs()).results;
  const manage = new URL(data.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  const response = await f.app.request(`${manage}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: data.reservation.version,
      startsAt: f.payload.startsAt,
    }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    data: { startsAt: legacyTime, version: data.reservation.version },
  });
  expect((await listJobs()).results).toEqual(jobs);
});

it("reschedules atomically and preserves old occupancy when the new slot conflicts", async () => {
  const f = await fixture(),
    first = ((await (await f.reserve()).json()) as any).data;
  const secondAt = new Date(
    Date.parse(f.payload.startsAt) + 60 * 60000,
  ).toISOString();
  expect(
    (await f.reserve(crypto.randomUUID(), { ...f.payload, startsAt: secondAt }))
      .status,
  ).toBe(201);
  const token = new URL(first.managementUrl).pathname.split("/").at(-1);
  const change = (version: number, startsAt: string) =>
    f.app.request(`/api/public/bookings/manage/${token}/reschedule`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, startsAt }),
    });
  expect((await change(1, secondAt)).status).toBe(409);
  expect((await f.reserve()).status).toBe(409);
  const next = new Date(
    Date.parse(f.payload.startsAt) + 120 * 60000,
  ).toISOString();
  expect((await change(1, next)).status).toBe(200);
  expect((await change(1, f.payload.startsAt)).status).toBe(409);
  expect((await f.reserve()).status).toBe(201);
});

it("consumes an ALTCHA proof once while allowing an identical request retry", async () => {
  const secret = "savia-booking-test-secret-more-than-32-characters",
    origin = "https://booking.savia.test";
  const f = await fixture({
    publicOrigin: origin,
    captchaProvider: "altcha",
    altchaSecret: secret,
  });
  const { createChallenge, solveChallenge } = await import("altcha-lib");
  const { deriveKey } = await import("altcha-lib/algorithms/pbkdf2");
  const challenge = await createChallenge({
    algorithm: "PBKDF2/SHA-256",
    cost: 1000,
    counter: 1,
    deriveKey,
    hmacSignatureSecret: secret,
    expiresAt: new Date(Date.now() + 300000),
    data: {
      formId: f.publicBase.split("/").at(-1),
      origin,
      action: "public_submit",
    },
  });
  const solution = await solveChallenge({ challenge, deriveKey });
  const payload = {
      ...f.payload,
      captchaToken: btoa(JSON.stringify({ challenge, solution })),
    },
    key = crypto.randomUUID();
  expect((await f.reserve(key, payload)).status).toBe(201);
  expect((await f.reserve(key, payload)).status).toBe(200);
  expect(
    (
      await f.reserve(crypto.randomUUID(), {
        ...payload,
        startsAt: new Date(
          Date.parse(payload.startsAt) + 60 * 60000,
        ).toISOString(),
      })
    ).status,
  ).toBe(403);
});

it("restricts ordinary members to their own agenda and availability", async () => {
  const f = await fixture(),
    other = await fixture();
  f.actor.memberships[0].role = "member";
  const boot = await f.app.request(f.base);
  expect(boot.status).toBe(200);
  expect(((await boot.json()) as any).data.canManage).toBe(false);
  expect(
    (
      await f.app.request(f.base, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(f.settings),
      })
    ).status,
  ).toBe(403);
  const own = await f.app.request(`${f.base}/availability`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: f.settings.version,
      weekly: f.settings.professionals[0].weekly,
      exceptions: [],
    }),
  });
  expect(own.status).toBe(200);
  expect((await f.app.request(`${other.base}/reservations`)).status).toBe(403);
});

it("returns own current interval for private rescheduling but keeps it unavailable publicly", async () => {
  const f = await fixture(),
    data = ((await (await f.reserve()).json()) as any).data;
  const token = new URL(data.managementUrl).pathname.split("/").at(-1);
  const date = f.payload.startsAt.slice(0, 10);
  const own = await f.app.request(
    `/api/public/bookings/manage/${token}/slots?date=${date}`,
  );
  expect(own.status).toBe(200);
  expect(
    ((await own.json()) as any).data.slots.some(
      (s: any) => s.startsAt === f.payload.startsAt,
    ),
  ).toBe(true);
  const publicSlots = await f.app.request(
    `${f.publicBase}/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${date}`,
  );
  expect(
    ((await publicSlots.json()) as any).data.slots.some(
      (s: any) => s.startsAt === f.payload.startsAt,
    ),
  ).toBe(false);
});

it.each(["booking grant", "agenda grant"])(
  "moves a reservation whose external ID was lost using the same %s connection",
  async (grant) => {
    let events: Array<{ id: string; start: string; end: string }> = [];
    const proxy = vi.fn(async ({ path }: { method: string; path: string }) => {
      if (path === "/calendar/v3/freeBusy")
        return Response.json({ calendars: { primary: { busy: events } } });
      if (path.startsWith("/calendar/v3/calendars/primary/events?"))
        return Response.json({
          items: events.map(({ id, start, end }) => ({
            id,
            status: "confirmed",
            start: { dateTime: start },
            end: { dateTime: end },
          })),
        });
      throw new Error("Unexpected calendar request");
    });
    const f = await fixture(undefined, env.DB, {
      createConnectSession: vi.fn(),
      createReconnectSession: vi.fn(),
      getConnection: vi.fn(),
      deleteConnection: vi.fn(),
      proxy,
    });
    const connectionId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,'google_calendar',?,'calendar','connected','[]','now','now')",
    )
      .bind(connectionId, f.principalId, connectionId)
      .run();
    await env.DB.prepare(
      "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,'google_calendar',?)",
    )
      .bind(f.tenantId, f.principalId, connectionId)
      .run();
    const created = await f.reserve();
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as {
      data: {
        managementUrl: string;
        reservation: {
          id: string;
          version: number;
          startsAt: string;
          endsAt: string;
        };
      };
    };
    const booking = data.reservation;
    expect(
      await env.DB.prepare(
        "SELECT calendar_connection_id, external_id FROM tenant_bookings WHERE id=?",
      )
        .bind(booking.id)
        .first(),
    ).toEqual({ calendar_connection_id: connectionId, external_id: null });

    if (grant === "agenda grant") {
      await env.DB.prepare(
        "DELETE FROM tenant_booking_calendar_grants WHERE tenant_id=? AND principal_id=?",
      )
        .bind(f.tenantId, f.principalId)
        .run();
      await env.DB.prepare(
        "INSERT INTO tenant_booking_agenda_grants(tenant_id,principal_id,config) VALUES(?,?,?)",
      )
        .bind(
          f.tenantId,
          f.principalId,
          JSON.stringify({
            connections: [{ provider: "google_calendar", connectionId }],
            sourceIds: [],
          }),
        )
        .run();
    }

    const own = {
      id: await digest(booking.id),
      start: booking.startsAt,
      end: booking.endsAt,
    };
    const startsAt = new Date(
      Date.parse(booking.startsAt) + 15 * 60_000,
    ).toISOString();
    const manage = new URL(data.managementUrl).pathname.replace(
      "/public/",
      "/api/public/",
    );
    const move = () =>
      f.app.request(`${manage}/reschedule`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: booking.version, startsAt }),
      });
    events = [own, { ...own, id: "another-event" }];
    expect((await move()).status).toBe(409);

    events = [own];
    await env.DB.prepare(
      "UPDATE tenant_bookings SET calendar_connection_id=? WHERE id=?",
    )
      .bind(crypto.randomUUID(), booking.id)
      .run();
    expect((await move()).status).toBe(409);
    await env.DB.prepare(
      "UPDATE tenant_bookings SET calendar_connection_id=? WHERE id=?",
    )
      .bind(connectionId, booking.id)
      .run();

    const available = await f.app.request(
      `${manage}/slots?date=${startsAt.slice(0, 10)}`,
    );
    expect(available.status).toBe(200);
    expect(await available.json()).toMatchObject({
      data: {
        slots: expect.arrayContaining([expect.objectContaining({ startsAt })]),
      },
    });

    const moved = await move();
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({
      data: { id: booking.id, startsAt, version: booking.version + 1 },
    });
    expect(
      proxy.mock.calls.every(
        ([request]) =>
          (request.method === "POST" &&
            request.path === "/calendar/v3/freeBusy") ||
          (request.method === "GET" &&
            request.path.startsWith("/calendar/v3/calendars/primary/events?")),
      ),
    ).toBe(true);
  },
);

it("preserves existing management and authorized history after tenant deactivation", async () => {
  const f = await fixture(),
    data = ((await (await f.reserve()).json()) as any).data;
  const token = new URL(data.managementUrl).pathname.split("/").at(-1);
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
    .bind(f.tenantId)
    .run();
  expect((await f.reserve()).status).toBe(404);
  expect(
    (await f.app.request(`/api/public/bookings/manage/${token}`)).status,
  ).toBe(200);
  expect((await f.app.request(`${f.base}/reservations`)).status).toBe(200);
  const cancelled = await f.app.request(
    `/api/public/bookings/manage/${token}/cancel`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1 }),
    },
  );
  expect(cancelled.status).toBe(200);
});

it("defers reservation mutations while a delivery lease is active", async () => {
  const f = await fixture(),
    data = ((await (await f.reserve()).json()) as any).data;
  const token = new URL(data.managementUrl).pathname.split("/").at(-1);
  await env.DB.prepare(
    "INSERT INTO tenant_booking_delivery_locks(tenant_id,booking_id,lease_until,lease_token) VALUES(?,?,?,?)",
  )
    .bind(f.tenantId, data.reservation.id, Date.now() + 90000, "processing")
    .run();
  const cancel = () =>
    f.app.request(`/api/public/bookings/manage/${token}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1 }),
    });
  expect((await cancel()).status).toBe(409);
  await env.DB.prepare(
    "DELETE FROM tenant_booking_delivery_locks WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .run();
  expect((await cancel()).status).toBe(200);
});

async function personalLink(
  f: Awaited<ReturnType<typeof fixture>>,
  overrides = {},
) {
  const r = await f.app.request(`${f.base}/public-links`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scope: { kind: "professional", professionalId: f.professionalId },
      serviceId: null,
      expiresAt: null,
      dailyLimit: 25,
      ...overrides,
    }),
  });
  expect(r.status).toBe(201);
  const link = ((await r.json()) as any).data;
  return {
    ...link,
    base: `/api/public/bookings/${new URL(link.publicUrl).pathname.split("/").at(-1)}`,
  };
}
it("personal links fix their professional and reject caller scope widening on every route", async () => {
  const f = await fixture(),
    link = await personalLink(f);
  const catalog = ((await (await f.app.request(link.base)).json()) as any).data;
  expect(catalog.fixedProfessionalId).toBe(f.professionalId);
  expect(catalog.linkScope.kind).toBe("professional");
  expect(JSON.stringify(catalog)).not.toContain(f.principalId);
  const otherId = crypto.randomUUID(),
    date = f.payload.startsAt.slice(0, 10);
  expect(
    (
      await f.app.request(
        `${link.base}/slots?serviceId=${f.serviceId}&professionalId=${otherId}&date=${date}`,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await f.app.request(`${link.base}/reservations`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ ...f.payload, professionalId: otherId }),
      })
    ).status,
  ).toBe(404);
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE tenant_id=?",
  )
    .bind(f.tenantId)
    .run();
  expect((await f.app.request(`${link.base}/challenge`)).status).toBe(404);
});
it("expired or revoked personal links stop new bookings while management links survive", async () => {
  const f = await fixture(),
    link = await personalLink(f);
  const r = await f.app.request(`${link.base}/reservations`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(f.payload),
  });
  expect(r.status).toBe(201);
  const managementUrl = ((await r.json()) as any).data.managementUrl;
  const revoke = await f.app.request(
    `${f.base}/public-links/${link.id}/revoke`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: link.version }),
    },
  );
  expect(revoke.status).toBe(200);
  for (const suffix of [
    "",
    "/challenge",
    `/slots?serviceId=${f.serviceId}&professionalId=${f.professionalId}&date=${f.payload.startsAt.slice(0, 10)}`,
  ])
    expect((await f.app.request(link.base + suffix)).status).toBe(404);
  expect(
    (
      await f.app.request(
        new URL(managementUrl).pathname.replace("/public/", "/api/public/"),
      )
    ).status,
  ).toBe(200);
  const expiring = await personalLink(f);
  await env.DB.prepare(
    "UPDATE tenant_booking_public_links SET expires_at=? WHERE id=?",
  )
    .bind("2000-01-01T00:00:00.000Z", expiring.id)
    .run();
  expect((await f.app.request(expiring.base)).status).toBe(404);
});
it("legacy URLs remain team-scoped and have independent revocation controls", async () => {
  const f = await fixture();
  expect(
    ((await (await f.app.request(f.publicBase)).json()) as any).data.linkScope
      .kind,
  ).toBe("team");
  const listed = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  const legacy = listed.find(
    (l: any) =>
      new URL(l.publicUrl).pathname === f.publicBase.replace("/api", ""),
  );
  expect(legacy).toBeTruthy();
  await f.app.request(`${f.base}/public-links/${legacy.id}/revoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: legacy.version }),
  });
  expect((await f.app.request(f.publicBase)).status).toBe(404);
});
it("creates a stable local short URL for a booking link", async () => {
  const f = await fixture(),
    link = await personalLink(f);
  const endpoint = `${f.base}/public-links/${link.id}/short-url`;
  const first = await f.app.request(endpoint, { method: "POST" });
  expect(first.status).toBe(200);
  const shortUrl = ((await first.json()) as any).data.shortUrl as string;
  expect(shortUrl).toMatch(/^http:\/\/localhost:5173\/s\/b\/[a-f0-9]{16}$/);
  const second = await f.app.request(endpoint, { method: "POST" });
  expect(((await second.json()) as any).data.shortUrl).toBe(shortUrl);
  const redirect = await f.app.request(new URL(shortUrl).pathname);
  expect(redirect.status).toBe(302);
  expect(redirect.headers.get("location")).toBe(link.publicUrl);
});
it("uses the configured Shlink provider when creating a booking link", async () => {
  const destinations: string[] = [],
    f = await fixture({
      publicOrigin: "https://booking.savia.test",
      disableCaptcha: true,
      shortener: {
        shorten: async (destination) => {
          destinations.push(destination);
          return "https://go.savia.test/booking";
        },
      },
    }),
    link = await personalLink(f);
  expect(destinations).toEqual([link.publicUrl]);
  expect(link.shortUrl).toBe("https://go.savia.test/booking");
  const listed = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  expect(listed.find((item: any) => item.id === link.id)?.shortUrl).toBe(
    "https://go.savia.test/booking",
  );
});
it("only shortens active links the caller can manage", async () => {
  const f = await fixture(),
    foreign = await personalLink(await fixture()),
    personal = await personalLink(f),
    teamResponse = await f.app.request(`${f.base}/public-links`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: { kind: "team" },
        serviceId: null,
        expiresAt: null,
        dailyLimit: 25,
      }),
    });
  expect(teamResponse.status).toBe(201);
  const team = ((await teamResponse.json()) as any).data;
  f.actor.memberships[0].role = "viewer";
  const endpoint = (id: string) => `${f.base}/public-links/${id}/short-url`;
  expect(
    (await f.app.request(endpoint(personal.id), { method: "POST" })).status,
  ).toBe(200);
  expect(
    (await f.app.request(endpoint(team.id), { method: "POST" })).status,
  ).toBe(404);
  expect(
    (await f.app.request(endpoint(foreign.id), { method: "POST" })).status,
  ).toBe(404);
});
it("rejects short URLs for revoked or expired links and invalidates redirects", async () => {
  const f = await fixture(),
    revoked = await personalLink(f),
    revokedPath = new URL(revoked.shortUrl).pathname;
  await f.app.request(`${f.base}/public-links/${revoked.id}/revoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: revoked.version }),
  });
  expect((await f.app.request(revokedPath)).status).toBe(404);
  expect(
    (
      await f.app.request(`${f.base}/public-links/${revoked.id}/short-url`, {
        method: "POST",
      })
    ).status,
  ).toBe(404);
  const expired = await personalLink(f),
    expiredPath = new URL(expired.shortUrl).pathname;
  await env.DB.prepare(
    "UPDATE tenant_booking_public_links SET expires_at=? WHERE id=?",
  )
    .bind("2000-01-01T00:00:00.000Z", expired.id)
    .run();
  expect((await f.app.request(expiredPath)).status).toBe(404);
  expect(
    (
      await f.app.request(`${f.base}/public-links/${expired.id}/short-url`, {
        method: "POST",
      })
    ).status,
  ).toBe(404);
});
it("deletes inactive links and never recreates a deleted legacy link", async () => {
  const f = await fixture();
  const listed = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  const legacy = listed.find(
    (item: any) => item.id === f.publicBase.split("/").at(-1),
  );
  expect(legacy).toBeTruthy();
  await f.app.request(`${f.base}/public-links/${legacy.id}/revoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: legacy.version }),
  });
  const deletion = await f.app.request(`${f.base}/public-links/${legacy.id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: legacy.version + 1 }),
  });
  expect(deletion.status).toBe(200);
  await f.app.request(`${f.base}/public-links`);
  expect((await f.app.request(f.publicBase)).status).toBe(404);
  const after = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  expect(after.some((item: any) => item.id === legacy.id)).toBe(false);
});
it("does not let another tenant or a nonmanager delete a booking link", async () => {
  const f = await fixture(),
    foreign = await personalLink(await fixture()),
    teamResponse = await f.app.request(`${f.base}/public-links`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: { kind: "team" },
        serviceId: null,
        expiresAt: null,
        dailyLimit: 25,
      }),
    });
  expect(teamResponse.status).toBe(201);
  const team = ((await teamResponse.json()) as any).data;
  f.actor.memberships[0].role = "viewer";
  const deleteLink = (id: string, version: number) =>
    f.app.request(`${f.base}/public-links/${id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version }),
    });
  expect((await deleteLink(foreign.id, foreign.version)).status).toBe(404);
  expect((await deleteLink(team.id, team.version)).status).toBe(404);
});
it.each([
  { table: "tenant_booking_request_receipts", status: 404, receipts: 0 },
  { table: "tenant_bookings", status: 409, receipts: 1 },
])(
  "stops an in-flight booking if its link is deleted before writing $table",
  async ({ table, status, receipts }) => {
    let deleteLink: (() => Promise<void>) | undefined;
    let beforeBatch: (() => Promise<void>) | undefined;
    const db = new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare")
          return (sql: string) => {
            if (deleteLink && sql.includes(`INSERT INTO ${table}(`)) {
              beforeBatch = deleteLink;
              deleteLink = undefined;
            }
            return target.prepare(sql);
          };
        if (property === "batch")
          return async (statements: D1PreparedStatement[]) => {
            const pending = beforeBatch;
            beforeBatch = undefined;
            await pending?.();
            return target.batch(statements);
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const f = await fixture(undefined, db);
    const link = await personalLink(f);
    deleteLink = async () => {
      const deleted = await f.app.request(`${f.base}/public-links/${link.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: link.version }),
      });
      expect(deleted.status).toBe(200);
    };

    const response = await f.app.request(`${link.base}/reservations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(f.payload),
    });
    expect(response.status).toBe(status);
    const saved = await env.DB.batch([
      env.DB.prepare("SELECT id FROM tenant_bookings WHERE tenant_id=?").bind(
        f.tenantId,
      ),
      env.DB.prepare(
        "SELECT id FROM tenant_booking_request_receipts WHERE link_id=?",
      ).bind(link.id),
    ]);
    expect(saved[0].results).toHaveLength(0);
    expect(saved[1].results).toHaveLength(receipts);
  },
);

it("deletes a booking link with a revision while preserving appointment management", async () => {
  const f = await fixture(),
    link = await personalLink(f);
  const reservation = await f.app.request(`${link.base}/reservations`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(f.payload),
  });
  expect(reservation.status).toBe(201);
  const managementUrl = ((await reservation.json()) as any).data.managementUrl;
  const deletion = await f.app.request(`${f.base}/public-links/${link.id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: link.version }),
  });
  expect(deletion.status).toBe(200);
  expect((await f.app.request(link.base)).status).toBe(404);
  const listed = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  expect(listed.some((item: any) => item.id === link.id)).toBe(false);
  expect(
    (
      await f.app.request(
        new URL(managementUrl).pathname.replace("/public/", "/api/public/"),
      )
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS count FROM tenant_bookings WHERE tenant_id=?",
    )
      .bind(f.tenantId)
      .first<{ count: number }>(),
  ).toMatchObject({ count: 1 });
  expect(
    (
      await f.app.request(`${f.base}/public-links/${link.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: link.version }),
      })
    ).status,
  ).toBe(404);
});
it("rejects stale booking link deletion revisions", async () => {
  const f = await fixture(),
    link = await personalLink(f);
  const response = await f.app.request(`${f.base}/public-links/${link.id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: link.version + 1 }),
  });
  expect(response.status).toBe(409);
});
it("link daily admission counts failed attempts once and preserves identical reservation retries", async () => {
  const f = await fixture(),
    link = await personalLink(f, { dailyLimit: 2 }),
    key = crypto.randomUUID();
  const submit = (id: string, payload = f.payload) =>
    f.app.request(`${link.base}/reservations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": id,
        "cf-connecting-ip": "192.0.2.42",
      },
      body: JSON.stringify(payload),
    });
  expect((await submit(key)).status).toBe(201);
  expect((await submit(key)).status).toBe(200);
  expect((await submit(crypto.randomUUID())).status).toBe(409);
  const limited = await submit(crypto.randomUUID());
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({
    error: { code: "BOOKING_DAILY_LIMIT" },
  });
  const retryAt = Date.parse(limited.headers.get("Retry-After") ?? "");
  expect(retryAt).toBeGreaterThan(Date.now());
  expect(new Date(retryAt).toISOString()).toMatch(/T00:00:00\.000Z$/);
  expect((await submit(key)).status).toBe(200);
  expect(
    (await submit(key, { ...f.payload, customerName: "Different" })).status,
  ).toBe(409);
});
it("reports the reset time when the public availability minute limit is reached", async () => {
  const f = await fixture();
  const ip = "192.0.2.140";
  const window = Math.floor(Date.now() / 60000);
  const token = f.publicBase.split("/").at(-1);
  for (const minute of [window, window + 1]) {
    await env.DB.prepare(
      "INSERT INTO tenant_booking_rate_limits(bucket,count,expires_at) VALUES(?,120,?)",
    )
      .bind(await digest(`${minute}:${ip}:read:${token}`), (minute + 2) * 60000)
      .run();
  }
  const date = f.payload.startsAt.slice(0, 10);
  const response = await f.app.request(
    `${f.publicBase}/availability?serviceId=${f.serviceId}&from=${date}&to=${date}`,
    { headers: { "cf-connecting-ip": ip } },
  );
  expect(response.status).toBe(429);
  const retryAt = Date.parse(response.headers.get("Retry-After") ?? "");
  expect([(window + 1) * 60000, (window + 2) * 60000]).toContain(retryAt);
});

it("anonymous booking bodies are capped at 32 KiB", async () => {
  const f = await fixture();
  const r = await f.app.request(`${f.publicBase}/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ padding: "x".repeat(33000) }),
  });
  expect(r.status).toBe(413);
});

it("returns bookable calendar dates and scoped UTC slots in one bounded range", async () => {
  const f = await fixture(),
    link = await personalLink(f),
    from = f.payload.startsAt.slice(0, 10),
    to = new Date(Date.parse(from) + 2 * 86400000).toISOString().slice(0, 10);
  const r = await f.app.request(
    `${link.base}/availability?serviceId=${f.serviceId}&from=${from}&to=${to}&displayTimeZone=America%2FBogota`,
  );
  expect(r.status).toBe(200);
  const data = ((await r.json()) as any).data;
  expect(data.displayTimeZone).toBe("America/Bogota");
  expect(data.days).toHaveLength(3);
  expect(
    data.days[0].slots.some(
      (slot: any) => slot.startsAt === f.payload.startsAt,
    ),
  ).toBe(true);
  expect(JSON.stringify(data)).not.toContain(f.principalId);
  expect(
    (
      await f.app.request(
        `${link.base}/availability?serviceId=${f.serviceId}&professionalId=${crypto.randomUUID()}&from=${from}&to=${to}`,
      )
    ).status,
  ).toBe(404);
  const far = new Date(Date.parse(from) + 31 * 86400000)
    .toISOString()
    .slice(0, 10);
  expect(
    (
      await f.app.request(
        `${link.base}/availability?serviceId=${f.serviceId}&from=${from}&to=${far}`,
      )
    ).status,
  ).toBe(422);
});

it("service-scoped personal links reject a different configured service", async () => {
  const f = await fixture(),
    other = crypto.randomUUID();
  const changed = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      services: [
        ...f.settings.services,
        { ...f.settings.services[0], id: other, name: "Another service" },
      ],
    }),
  });
  expect(changed.status).toBe(200);
  const link = await personalLink(f, { serviceId: f.serviceId });
  const catalog = ((await (await f.app.request(link.base)).json()) as any).data;
  expect(catalog.services).toHaveLength(1);
  expect(catalog.fixedServiceId).toBe(f.serviceId);
  expect(
    (
      await f.app.request(
        `${link.base}/availability?serviceId=${other}&from=${f.payload.startsAt.slice(0, 10)}&to=${f.payload.startsAt.slice(0, 10)}`,
      )
    ).status,
  ).toBe(404);
});
it("a professional can share only their own agenda and cannot revoke another scope", async () => {
  const f = await fixture();
  f.actor.memberships[0].role = "viewer";
  const link = await personalLink(f);
  expect(
    (
      await f.app.request(`${f.base}/public-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: { kind: "team" } }),
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await f.app.request(`${f.base}/public-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: { kind: "professional", professionalId: crypto.randomUUID() },
        }),
      })
    ).status,
  ).toBe(403);
  const list = (
    (await (await f.app.request(`${f.base}/public-links`)).json()) as any
  ).data.links;
  expect(list).toHaveLength(1);
  expect(list[0].id).toBe(link.id);
  expect(
    (
      await f.app.request(
        `${f.base}/public-links/${crypto.randomUUID()}/revoke`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: 1 }),
        },
      )
    ).status,
  ).toBe(404);
});

it("does not publish a personal link for a professional without an eligible service", async () => {
  const f = await fixture(),
    other = await fixture();
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET tenant_id=?,role='viewer' WHERE principal_id=?",
  )
    .bind(f.tenantId, other.principalId)
    .run();
  const save = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      professionals: [
        ...f.settings.professionals,
        other.settings.professionals[0],
      ],
    }),
  });
  expect(save.status).toBe(200);
  expect(
    (
      await f.app.request(`${f.base}/public-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: { kind: "professional", professionalId: other.professionalId },
        }),
      })
    ).status,
  ).toBe(422);
});

it("returns private month availability after sharing revocation, excluding only its own occupied time", async () => {
  const f = await fixture();
  const result = ((await (await f.reserve()).json()) as any).data;
  const manage = new URL(result.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  await env.DB.prepare(
    "UPDATE tenant_booking_public_links SET revoked_at=? WHERE tenant_id=?",
  )
    .bind(new Date().toISOString(), f.tenantId)
    .run();
  const bootstrap = await f.app.request(manage);
  expect(bootstrap.status).toBe(200);
  const state = ((await bootstrap.json()) as any).data;
  expect(state).toMatchObject({
    horizonDays: 60,
    leadMinutes: 0,
    canReschedule: true,
    publicUrl: null,
  });
  const date = f.payload.startsAt.slice(0, 10);
  const query = new URLSearchParams({
    serviceId: f.serviceId,
    professionalId: f.professionalId,
    from: date,
    to: date,
    displayTimeZone: "America/Bogota",
  });
  const response = await f.app.request(`${manage}/availability?${query}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  const availability = ((await response.json()) as any).data;
  expect(availability.displayTimeZone).toBe("America/Bogota");
  const slots = availability.days.flatMap((day: any) => day.slots);
  expect(slots.some((slot: any) => slot.startsAt === f.payload.startsAt)).toBe(
    true,
  );
  expect(JSON.stringify(availability)).not.toContain(f.principalId);
  expect(JSON.stringify(availability)).not.toContain("customer@example.test");
  const next = slots.find(
    (slot: any) =>
      Date.parse(slot.startsAt) > Date.parse(f.payload.startsAt) + 60 * 60000,
  );
  const changed = await f.app.request(`${manage}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, startsAt: next.startsAt }),
  });
  expect(changed.status).toBe(200);
});

it("binds private availability to its reservation and bounds its display dates", async () => {
  const f = await fixture(),
    other = await fixture();
  const data = ((await (await f.reserve()).json()) as any).data;
  const manage = new URL(data.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  const date = f.payload.startsAt.slice(0, 10);
  const query = new URLSearchParams({
    serviceId: f.serviceId,
    professionalId: f.professionalId,
    from: date,
    to: date,
  });
  const request = () => f.app.request(`${manage}/availability?${query}`);
  query.set("professionalId", other.professionalId);
  expect((await request()).status).toBe(404);
  query.set("professionalId", f.professionalId);
  query.set("serviceId", other.serviceId);
  expect((await request()).status).toBe(404);
  query.set("serviceId", f.serviceId);
  query.set(
    "to",
    new Date(Date.parse(date) + 31 * 86400000).toISOString().slice(0, 10),
  );
  expect((await request()).status).toBe(422);
  query.set("to", date);
  query.set("displayTimeZone", "Not/A_Timezone");
  expect((await request()).status).toBe(422);
  expect(
    (
      await f.app.request(
        `/api/public/bookings/manage/${crypto.randomUUID()}/availability?${query}`,
      )
    ).status,
  ).toBe(404);
});

it("disables private rescheduling after its cutoff while retaining management details", async () => {
  const f = await fixture();
  const data = ((await (await f.reserve()).json()) as any).data;
  const manage = new URL(data.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  await env.DB.prepare("UPDATE tenant_bookings SET starts_at=? WHERE id=?")
    .bind(new Date(Date.now() - 60000).toISOString(), data.reservation.id)
    .run();
  const state = ((await (await f.app.request(manage)).json()) as any).data;
  expect(state.canReschedule).toBe(false);
  const date = f.payload.startsAt.slice(0, 10);
  expect(
    (
      await f.app.request(
        `${manage}/availability?serviceId=${f.serviceId}&professionalId=${f.professionalId}&from=${date}&to=${date}`,
      )
    ).status,
  ).toBe(409);
});

it("keeps the original reservation when its cutoff passes during a calendar check", async () => {
  let currentTime = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => currentTime);
  let checkedAt: number | undefined;
  const proxy = vi.fn(async ({ path }: { path: string }) => {
    if (path !== "/calendar/v3/freeBusy" || checkedAt === undefined)
      throw new Error("Unexpected calendar request");
    currentTime = checkedAt;
    return Response.json({ calendars: { primary: { busy: [] } } });
  });
  try {
    const f = await fixture(undefined, env.DB, {
      createConnectSession: vi.fn(),
      createReconnectSession: vi.fn(),
      getConnection: vi.fn(),
      deleteConnection: vi.fn(),
      proxy,
    });
    const cancellationMinutes = 30;
    const settings = await f.app.request(f.base, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...f.settings, cancellationMinutes }),
    });
    expect(settings.status).toBe(200);
    const created = await f.reserve();
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as {
      data: { managementUrl: string; reservation: unknown };
    };
    const reservation = reservationSchema.parse(data.reservation);
    const connectionId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,'google_calendar',?,'calendar','connected','[]','now','now')",
      ).bind(connectionId, f.principalId, connectionId),
      env.DB.prepare(
        "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,'google_calendar',?)",
      ).bind(f.tenantId, f.principalId, connectionId),
    ]);
    const startsAt = Date.parse(reservation.startsAt);
    const deadline = startsAt - cancellationMinutes * 60000;
    currentTime = deadline - 1;
    checkedAt = deadline + 1;
    const manage = new URL(data.managementUrl).pathname.replace(
      "/public/",
      "/api/public/",
    );
    const changed = await f.app.request(`${manage}/reschedule`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: reservation.version,
        startsAt: new Date(startsAt + 3600000).toISOString(),
      }),
    });
    expect(proxy).toHaveBeenCalledOnce();
    expect.soft(changed.status).toBe(409);
    expect
      .soft(await changed.text())
      .toContain("The cancellation or rescheduling deadline has passed");
    expect(
      await env.DB.prepare(
        "SELECT starts_at,version FROM tenant_bookings WHERE tenant_id=? AND id=?",
      )
        .bind(f.tenantId, reservation.id)
        .first(),
    ).toEqual({
      starts_at: reservation.startsAt,
      version: reservation.version,
    });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM tenant_booking_jobs WHERE tenant_id=? AND booking_id=? AND revision>?",
      )
        .bind(f.tenantId, reservation.id, reservation.version)
        .first(),
    ).toEqual({ count: 0 });
  } finally {
    clock.mockRestore();
  }
});

it("keeps cancellation available when changed service rules prevent rescheduling", async () => {
  const f = await fixture();
  const data = ((await (await f.reserve()).json()) as any).data;
  const manage = new URL(data.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  const save = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      services: [{ ...f.settings.services[0], durationMinutes: 45 }],
    }),
  });
  expect(save.status).toBe(200);
  expect(
    ((await (await f.app.request(manage)).json()) as any).data.canReschedule,
  ).toBe(false);
  const date = f.payload.startsAt.slice(0, 10);
  expect(
    (
      await f.app.request(
        `${manage}/availability?serviceId=${f.serviceId}&professionalId=${f.professionalId}&from=${date}&to=${date}`,
      )
    ).status,
  ).toBe(409);
  const connectionId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,'google_calendar',?,'calendar','connected','[]','now','now')",
  )
    .bind(connectionId, f.principalId, connectionId)
    .run();
  await env.DB.prepare(
    "INSERT INTO tenant_booking_calendar_grants(tenant_id,principal_id,provider,connection_id) VALUES(?,?,'google_calendar',?)",
  )
    .bind(f.tenantId, f.principalId, connectionId)
    .run();
  const move = await f.app.request(`${manage}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: 1,
      startsAt: new Date(
        Date.parse(f.payload.startsAt) + 60 * 60000,
      ).toISOString(),
    }),
  });
  expect(move.status).toBe(409);
  expect(JSON.stringify(await move.json())).toContain("The service changed.");
  const cancelled = await f.app.request(`${manage}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1 }),
  });
  expect(cancelled.status).toBe(200);
});

it("never moves a private reservation after its professional profile is reassigned", async () => {
  const f = await fixture();
  const result = ((await (await f.reserve()).json()) as any).data;
  const manage = new URL(result.managementUrl).pathname.replace(
    "/public/",
    "/api/public/",
  );
  const principal = crypto.randomUUID(),
    stamp = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,'savia:better-auth',?,'other@example.test','Other professional',1,?,?)",
  )
    .bind(principal, principal, stamp, stamp)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'operator',1,?,?)",
  )
    .bind(crypto.randomUUID(), principal, f.tenantId, stamp, stamp)
    .run();
  const changedSettings = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...f.settings,
      professionals: [
        { ...f.settings.professionals[0], principalId: principal },
      ],
    }),
  });
  expect(changedSettings.status).toBe(200);
  const date = f.payload.startsAt.slice(0, 10);
  const range = await f.app.request(
    `${manage}/availability?serviceId=${f.serviceId}&professionalId=${f.professionalId}&from=${date}&to=${date}`,
  );
  expect(range.status).toBe(404);
  expect(
    ((await (await f.app.request(manage)).json()) as any).data.canReschedule,
  ).toBe(false);
  const update = await f.app.request(`${manage}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: 1,
      startsAt: new Date(
        Date.parse(f.payload.startsAt) + 120 * 60000,
      ).toISOString(),
    }),
  });
  expect(update.status).toBe(404);
});

it("snapshots an explicitly authorized Zoom default on new public reservations", async () => {
  const f = await fixture(undefined, env.DB, {
    proxy: async () => Response.json({ calendars: { primary: { busy: [] } } }),
  } as NonNullable<NonNullable<Parameters<typeof createApp>[15]>["nango"]>);
  const zoomId = crypto.randomUUID();
  for (const [id, provider] of [
    [crypto.randomUUID(), "google_calendar"],
    [zoomId, "zoom"],
  ]) {
    await env.DB.prepare(
      "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,?,?,?,'connected','[]','now','now')",
    )
      .bind(id, f.principalId, provider, id, provider)
      .run();
  }
  const grant = (conferenceProvider?: string) =>
    f.app.request(`${f.base}/calendar`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "google_calendar",
        ...(conferenceProvider ? { conferenceProvider } : {}),
      }),
    });
  expect((await grant()).status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT zoom_connection_id FROM tenant_booking_calendar_grants WHERE tenant_id=?",
    )
      .bind(f.tenantId)
      .first(),
  ).toEqual({ zoom_connection_id: null });
  expect((await grant("zoom")).status).toBe(200);
  const response = await f.reserve();
  expect(response.status).toBe(201);
  const reservation = ((await response.json()) as any).data.reservation;
  expect(
    await env.DB.prepare(
      "SELECT zoom_connection_id FROM tenant_bookings WHERE id=?",
    )
      .bind(reservation.id)
      .first(),
  ).toEqual({ zoom_connection_id: zoomId });
  await env.DB.prepare(
    "UPDATE tenant_bookings SET conference_status='ready', conference_url='https://us02web.zoom.us/j/123456789' WHERE id=?",
  )
    .bind(reservation.id)
    .run();
  const nativeAgenda = await f.app.request(
    `/v1/personal-integrations/bookings?from=${f.payload.startsAt.slice(0, 10)}T00:00:00Z&to=${f.payload.startsAt.slice(0, 10)}T23:59:59Z&timeZone=UTC`,
  );
  expect(nativeAgenda.status).toBe(200);
  expect(
    ((await nativeAgenda.json()) as any).data.find(
      (item: any) => item.id === reservation.id,
    ).conference.provider,
  ).toBe("zoom");
  const jitsiSettings = await f.app.request(f.base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...f.settings, conferenceProvider: "jitsi" }),
  });
  expect(jitsiSettings.status).toBe(200);
  const jitsiResponse = await f.reserve(crypto.randomUUID(), {
    ...f.payload,
    startsAt: new Date(
      Date.parse(f.payload.startsAt) + 120 * 60000,
    ).toISOString(),
  });
  expect(jitsiResponse.status).toBe(201);
  const jitsiReservation = ((await jitsiResponse.json()) as any).data
    .reservation;
  expect(jitsiReservation.conference.provider).toBe("jitsi");
  expect(
    await env.DB.prepare(
      "SELECT zoom_connection_id FROM tenant_bookings WHERE id=?",
    )
      .bind(jitsiReservation.id)
      .first(),
  ).toEqual({ zoom_connection_id: null });
  expect((await grant("auto")).status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT zoom_connection_id FROM tenant_booking_calendar_grants WHERE tenant_id=?",
    )
      .bind(f.tenantId)
      .first(),
  ).toEqual({ zoom_connection_id: null });
});
