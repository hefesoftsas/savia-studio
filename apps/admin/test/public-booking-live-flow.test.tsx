import { registerBookingRoutes } from "../../api/src/bookings/routes";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { StoreContextProvider, memoryStore } from "ra-core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { PublicBookingPage } from "../src/features/bookings/public-booking-page";
import { PublicBookingManagePage } from "../src/features/bookings/public-booking-manage-page";

const { OpenAPIHono } = createRequire(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../api/package.json"),
)("@hono/zod-openapi");

const directories: string[] = [];
let openDatabase: TestDatabase | undefined;
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      run(...values: unknown[]): {
        changes: number;
        lastInsertRowid: number | bigint;
      };
      get(...values: unknown[]): Record<string, unknown> | undefined;
      all(...values: unknown[]): Record<string, unknown>[];
    };
    close(): void;
  };
};

class TestDatabase {
  private readonly connection: InstanceType<typeof DatabaseSync>;

  constructor(path: string) {
    this.connection = new DatabaseSync(path);
    // Avoid a full disk sync per migration statement in this disposable fixture.
    this.connection.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON",
    );
  }

  prepare(sql: string) {
    const connection = this.connection;
    const parameters: unknown[] = [];
    const statement = {
      bind(...values: unknown[]) {
        parameters.splice(0, parameters.length, ...values);
        return statement;
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        return (
          (connection.prepare(sql).get(...parameters) as T | undefined) ?? null
        );
      },
      async all<T = Record<string, unknown>>() {
        const results = connection.prepare(sql).all(...parameters) as T[];
        return { success: true as const, results, meta: { changes: 0 } };
      },
      async run() {
        const result = connection.prepare(sql).run(...parameters);
        return {
          success: true as const,
          results: [],
          meta: {
            changes: Number(result.changes),
            last_row_id: Number(result.lastInsertRowid),
          },
        };
      },
    };
    return statement;
  }

  async exec(sql: string) {
    this.connection.exec(sql);
    return { count: 1, duration: 0 };
  }

  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    const results = [];
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      for (const statement of statements) results.push(await statement.run());
      this.connection.exec("COMMIT");
      return results;
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  async migrate(directory: string) {
    const { readdir, readFile } = await import("node:fs/promises");
    for (const file of (await readdir(directory))
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      const sql = await readFile(resolve(directory, file), "utf8");
      for (const statement of sql.split("--> statement-breakpoint")) {
        const normalized = statement.replace(/^--.*$/gm, "").trim();
        if (normalized) this.connection.exec(normalized);
      }
    }
  }

  async close() {
    this.connection.close();
  }
}

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await openDatabase?.close();
  openDatabase = undefined;
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

function mount(children: ReactNode) {
  return render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>{children}</AppLocaleProvider>
    </StoreContextProvider>,
  );
}

function dateButtonName(date: Date) {
  return new RegExp(
    `${new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(date)}, ${new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(date)} ${date.getUTCDate()}`,
  );
}

it("creates, reschedules, and cancels a booking through the public UI and live API", async () => {
  // Keep both appointments in the initially visible month, even on month-end CI runs.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-10T12:00:00Z"));
  const directory = await mkdtemp(resolve(tmpdir(), "savia-public-booking-"));
  directories.push(directory);
  const database = new TestDatabase(resolve(directory, "booking.sqlite"));
  openDatabase = database;
  const migrationDirectory = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../packages/db/migrations",
  );
  await database.migrate(migrationDirectory);

  const tenantId = 987654321;
  const principalId = crypto.randomUUID();
  const now = new Date().toISOString();
  await database
    .prepare(
      "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?)",
    )
    .bind(tenantId, `booking-${tenantId}`, "Synthetic booking tenant", now, now)
    .run();
  await database
    .prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)",
    )
    .bind(
      principalId,
      "savia:better-auth",
      principalId,
      `${principalId}@example.test`,
      "Synthetic professional",
      now,
      now,
    )
    .run();
  await database
    .prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'tenant_admin',1,?,?)",
    )
    .bind(crypto.randomUUID(), principalId, tenantId, now, now)
    .run();

  const actor = {
    principal: {
      id: principalId,
      issuer: "savia:better-auth",
      subject: principalId,
      email: `${principalId}@example.test`,
      displayName: "Synthetic professional",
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
  const app = new OpenAPIHono();
  // Only fixture setup is authenticated. Customers use the public routes anonymously.
  const base = `/v1/tenants/${tenantId}/booking`;
  app.use(
    base,
    async (
      context: { set(key: string, value: unknown): void },
      next: () => Promise<void>,
    ) => {
      context.set("actor", actor);
      await next();
    },
  );
  registerBookingRoutes(app, database as any, {
    captcha: { publicOrigin: "http://localhost:5173", disableCaptcha: true },
  });

  const bootstrapResponse = await app.request(base);
  expect(bootstrapResponse.status).toBe(200);
  const bootstrap = ((await bootstrapResponse.json()) as any).data;
  const professionalId = crypto.randomUUID();
  const serviceId = crypto.randomUUID();
  const settings = {
    ...bootstrap.settings,
    enabled: true,
    published: true,
    title: "Synthetic appointments",
    timeZone: "UTC",
    leadMinutes: 0,
    horizonDays: 30,
    cancellationMinutes: 0,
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
        name: "Synthetic consultation",
        description: "Local test fixture",
        durationMinutes: 30,
        bufferMinutes: 0,
        enabled: true,
        professionalIds: [professionalId],
      },
    ],
  };
  const settingsResponse = await app.request(base, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
  expect(settingsResponse.status).toBe(200);
  const savedSettings = ((await settingsResponse.json()) as any).data;
  const token = new URL(savedSettings.publicUrl).pathname.split("/").at(-1)!;
  const publicBase = `/api/public/bookings/${token}`;
  const raceDate = new Date();
  raceDate.setUTCDate(raceDate.getUTCDate() + 3);
  const raceStart = new Date(raceDate);
  raceStart.setUTCHours(10, 0, 0, 0);

  const availability = await app.request(
    `${publicBase}/availability?from=${raceDate.toISOString().slice(0, 10)}&to=${raceDate.toISOString().slice(0, 10)}&displayTimeZone=America%2FLos_Angeles&serviceId=${serviceId}&professionalId=${professionalId}`,
  );
  expect(availability.status).toBe(200);
  const localized = ((await availability.json()) as any).data;
  expect(localized).toMatchObject({
    businessTimeZone: "UTC",
    displayTimeZone: "America/Los_Angeles",
  });
  expect(
    localized.days
      .flatMap((day: any) => day.slots)
      .some((slot: any) => slot.startsAt === raceStart.toISOString()),
  ).toBe(true);

  const reserveAtRaceTime = (email: string) =>
    app.request(`${publicBase}/reservations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        serviceId,
        professionalId,
        startsAt: raceStart.toISOString(),
        customerName: "Synthetic concurrent customer",
        customerEmail: email,
        captchaToken: "",
      }),
    });
  const concurrentReservations = await Promise.all([
    reserveAtRaceTime("race-one@example.test"),
    reserveAtRaceTime("race-two@example.test"),
  ]);
  expect(
    concurrentReservations.map((response) => response.status).sort(),
  ).toEqual([201, 409]);

  const backendRequests: string[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost:5173");
      if (
        !["localhost", "127.0.0.1"].includes(url.hostname) ||
        !["5173", "8787"].includes(url.port)
      )
        throw new Error(
          `Blocked non-local request in booking test: ${url.origin}`,
        );
      backendRequests.push(
        `${init?.method ?? "GET"} ${url.pathname}${url.search}`,
      );
      return app.request(`${url.pathname}${url.search}`, init);
    },
  );

  mount(<PublicBookingPage token={token} />);
  expect(
    await screen.findByRole("heading", { name: "Synthetic appointments" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "Choose a day and time" }),
  ).toBeInTheDocument();
  const firstDate = new Date();
  firstDate.setUTCDate(firstDate.getUTCDate() + 3);
  const firstAvailableDay = await screen.findByRole("button", {
    name: dateButtonName(firstDate),
  });
  fireEvent.click(firstAvailableDay);
  fireEvent.click(await screen.findByRole("button", { name: "9:00 AM" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Synthetic customer" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "customer@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
  expect(
    await screen.findByRole("heading", { name: "Appointment confirmed" }),
  ).toBeInTheDocument();
  const booking = await database
    .prepare(
      "SELECT id, manage_token, starts_at, status FROM tenant_bookings WHERE tenant_id = ? AND customer_email = ?",
    )
    .bind(tenantId, "customer@example.test")
    .first<{
      id: string;
      manage_token: string;
      starts_at: string;
      status: string;
    }>();
  expect(booking).toMatchObject({ status: "confirmed" });
  expect(booking?.manage_token).toBeTruthy();

  cleanup();
  mount(<PublicBookingManagePage token={booking!.manage_token} />);
  expect(
    await screen.findByText("Synthetic consultation · Synthetic professional"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
  const laterDate = new Date(`${booking!.starts_at}`);
  laterDate.setUTCDate(laterDate.getUTCDate() + 1);
  const laterDay = await screen.findByRole("button", {
    name: dateButtonName(laterDate),
  });
  fireEvent.click(laterDay);
  const secondTime = await screen.findByRole("button", { name: "9:30 AM" });
  fireEvent.click(secondTime);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(
    await screen.findByRole("heading", { name: "Review your change" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Confirm reschedule" }));
  let rescheduled: {
    starts_at: string;
    version: number;
    status: string;
  } | null = null;
  await waitFor(async () => {
    rescheduled = await database
      .prepare(
        "SELECT starts_at, version, status FROM tenant_bookings WHERE id = ?",
      )
      .bind(booking!.id)
      .first<{ starts_at: string; version: number; status: string }>();
    expect(rescheduled?.version).toBeGreaterThan(1);
  });
  expect(rescheduled?.status).toBe("confirmed");
  expect(Date.parse(rescheduled!.starts_at)).toBeGreaterThan(
    Date.parse(booking!.starts_at),
  );

  fireEvent.click(screen.getByRole("button", { name: "Cancel reservation" }));
  expect(await screen.findByText("Cancelled")).toBeInTheDocument();
  const cancelled = await database
    .prepare("SELECT status, version FROM tenant_bookings WHERE id = ?")
    .bind(booking!.id)
    .first<{ status: string; version: number }>();
  expect(cancelled?.status).toBe("cancelled");
  expect(cancelled!.version).toBeGreaterThan(rescheduled!.version);
  expect(
    backendRequests.some((request) => request.endsWith("/reservations")),
  ).toBe(true);
  expect(
    backendRequests.some(
      (request) =>
        request.includes("/manage/") && request.endsWith("/reschedule"),
    ),
  ).toBe(true);
  expect(
    backendRequests.some(
      (request) => request.includes("/manage/") && request.endsWith("/cancel"),
    ),
  ).toBe(true);
}, 60_000);
