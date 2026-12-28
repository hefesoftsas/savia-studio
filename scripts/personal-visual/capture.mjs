#!/usr/bin/env node
import { createRequire } from "node:module";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { officeRequiredContent } from "./audit.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
// The offline harness ships only the compiled web root and the capture scripts.
// Read the exact release under test instead of assuming a fixed package version.
async function moduleVersions(webRoot) {
  if (!webRoot) {
    const { modules } = await import(
      pathToFileURL(
        resolve(repoRoot, "apps/admin/scripts/personal-modules.mjs"),
      )
    );
    return Object.fromEntries(
      Object.entries(modules).map(([key, descriptor]) => [
        key,
        descriptor.version,
      ]),
    );
  }
  const directory = resolve(webRoot, "workspace-modules");
  const versions = {};
  for (const id of await readdir(directory)) {
    const key = /^custom\.personal-([a-z][a-z0-9-]*)$/.exec(id)?.[1];
    if (!key) continue;
    const releases = (await readdir(resolve(directory, id))).filter((name) =>
      /^\d+\.\d+\.\d+$/.test(name),
    );
    if (releases.length !== 1)
      throw new Error("Expected one compiled release for " + id);
    const [version] = releases;
    const manifest = JSON.parse(
      await readFile(resolve(directory, id, version, "manifest.json"), "utf8"),
    );
    if (manifest.id !== id || manifest.version !== version)
      throw new Error("Mismatched release manifest for " + id);
    versions[key] = version;
  }
  return versions;
}
const versions = await moduleVersions(process.env.PERSONAL_VISUAL_WEB_ROOT);
const baseUrl = new URL(
  process.env.PERSONAL_VISUAL_BASE_URL ?? "http://127.0.0.1:5173",
);
const outputDir = resolve(
  process.env.PERSONAL_VISUAL_OUTPUT_DIR ?? "artifacts/personal-visual",
);
const certify = process.env.SAVIA_PERSONAL_CERTIFY === "1";
const visualInstant = new Date("2026-12-10T15:00:00.000Z");

function localDayString(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

if (!["127.0.0.1", "localhost", "::1"].includes(baseUrl.hostname)) {
  throw new Error(
    "PERSONAL_VISUAL_BASE_URL must point to localhost or 127.0.0.1",
  );
}

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    const require = createRequire(import.meta.url);
    const packagePath = resolve(
      repoRoot,
      "node_modules/.pnpm/playwright@1.63.0/node_modules/playwright/index.mjs",
    );
    return import(pathToFileURL(packagePath));
  }
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  headless: true,
  args: ["--disable-lcd-text", "--disable-gpu", "--disable-skia-runtime-opts"],
});
const scenarios = [
  { id: "my-day", route: "/#/my-day", title: "My Day" },
  { id: "my-pages", route: "/#/pages", title: "My Pages" },
  { id: "office-suite", route: "/#/office-suite", title: "Suite de ofimática" },
  {
    id: "recordings",
    route: "/#/companion-recordings?tab=files",
    title: "Recordings",
  },
  {
    id: "recording-sessions",
    route: "/#/companion-recordings?tab=sessions",
    title: "Recording sessions",
  },
  {
    id: "bookings",
    route: "/#/bookings?tenantId=42&tab=reservations",
    title: "Bookings",
  },
  {
    id: "booking-public-one-to-one",
    route: "/public/bookings/synthetic-public-booking-token-0001",
    title: "Choose a day and time",
  },
].filter((scenario) => {
  const selected = process.env.PERSONAL_VISUAL_SCENARIOS?.split(",").map((id) =>
    id.trim(),
  );
  return !selected?.length || selected.includes(scenario.id);
});
const viewports = [
  ...(certify
    ? [
        {
          id: "tablet-dark",
          width: 820,
          height: 1180,
          hasTouch: true,
          dark: true,
        },
      ]
    : []),
  { id: "desktop", width: 1440, height: 1000 },
  { id: "mobile", width: 390, height: 844, isMobile: true, hasTouch: true },
];

const pages = [
  {
    id: "page-roadmap",
    rootId: "page-roadmap",
    parentId: null,
    title: "Q4 customer roadmap",
    kind: "page",
    version: 1,
    ownerId: "principal-1",
    role: "owner",
    isShared: false,
    excerpt: "Synthetic visual review content.",
    content: [
      { type: "p", children: [{ text: "Synthetic visual review content." }] },
    ],
    updatedAt: "2026-12-10T15:00:00.000Z",
    createdAt: "2026-12-09T15:00:00.000Z",
    visibility: "private",
  },
  {
    id: "page-notes",
    rootId: "page-notes",
    parentId: null,
    title: "Interview notes",
    kind: "page",
    version: 1,
    ownerId: "principal-1",
    role: "owner",
    isShared: false,
    excerpt: "Synthetic interview notes.",
    content: [
      { type: "p", children: [{ text: "Synthetic interview notes." }] },
    ],
    updatedAt: "2026-12-09T15:00:00.000Z",
    createdAt: "2026-12-08T15:00:00.000Z",
    visibility: "private",
  },
  {
    id: "folder-team",
    rootId: "folder-team",
    parentId: null,
    title: "Team workspace",
    kind: "folder",
    version: 1,
    ownerId: "principal-1",
    role: "owner",
    isShared: false,
    excerpt: "",
    content: [],
    updatedAt: "2026-12-08T15:00:00.000Z",
    createdAt: "2026-12-08T15:00:00.000Z",
    visibility: "private",
  },
];

const bookingSettings = {
  version: 3,
  enabled: true,
  published: true,
  title: "Appointments",
  description: "Meet with our team",
  timeZone: "America/Bogota",
  leadMinutes: 60,
  horizonDays: 30,
  cancellationMinutes: 240,
  reminderMinutes: 60,
  services: [
    {
      id: "consult",
      name: "Consultation",
      description: "A first visit",
      durationMinutes: 30,
      bufferMinutes: 5,
      enabled: true,
      professionalIds: ["professional-1"],
    },
  ],
  professionals: [
    {
      id: "professional-1",
      principalId: "principal-1",
      enabled: true,
      weekly: [{ day: 1, start: "09:00", end: "12:00" }],
      exceptions: [],
    },
  ],
};
const sessionFixture = {
  id: "session-interview",
  name: "Customer interview",
  createdAt: "2026-12-09T16:00:00.000Z",
  state: "ready",
  durationSeconds: 30,
  chunks: [
    {
      source: "microphone",
      sequence: 0,
      startSeconds: 0,
      durationSeconds: 30,
      bytes: 16044,
      format: "wav",
    },
  ],
  job: {
    status: "needs_attention",
    language: "en",
    provider: "openrouter",
    transcriptionProvider: "openrouter",
    completedChunks: 1,
    totalChunks: 1,
    transcripts: {
      "microphone:0": {
        source: "microphone",
        text: "Synthetic meeting transcript.",
        model: "fixture",
        durationSeconds: 30,
      },
    },
    summary: null,
  },
};
const availableBookingDay = localDayString(
  new Date(visualInstant.getTime() + 2 * 86_400_000),
  "America/Bogota",
);
const availableBookingSlot = {
  startsAt: new Date(`${availableBookingDay}T10:00:00-05:00`).toISOString(),
  endsAt: new Date(`${availableBookingDay}T10:30:00-05:00`).toISOString(),
};

const fixtureResponse = (
  body,
  status = 200,
  contentType = "application/json",
) => ({
  status,
  contentType,
  body: contentType === "application/json" ? JSON.stringify(body) : body,
});

function silentWav(seconds = 1) {
  const sampleRate = 8_000;
  const channels = 1;
  const bitsPerSample = 16;
  const dataSize = sampleRate * channels * (bitsPerSample / 8) * seconds;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  wav.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  wav.writeUInt16LE(bitsPerSample, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}

async function installFixtures(
  page,
  networkViolations,
  unexpectedApiRequests,
  screen,
  theme,
) {
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl.origin) {
      networkViolations.push(`Blocked external request: ${requestUrl.href}`);
      await route.abort("blockedbyclient");
      return;
    }
    const path = requestUrl.pathname;
    if (
      screen === "office-suite" &&
      /^\/v1\/(?:office-documents|connected-office-documents)(?:\/|$)/.test(
        path,
      ) &&
      route.request().method() !== "GET"
    ) {
      unexpectedApiRequests.push(
        `Blocked write: ${route.request().method()} ${path}`,
      );
      await route.fulfill(
        fixtureResponse({ error: { code: "VISUAL_WRITE_BLOCKED" } }, 405),
      );
      return;
    }
    let response;

    if (path === "/api/auth/admin/refresh") {
      response = fixtureResponse({
        access_token: "synthetic-visual-token",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "savia.api.read savia.api.write",
      });
    } else if (path === "/api/auth/get-session") {
      response = fixtureResponse({
        user: {
          id: "synthetic-user",
          name: "Alex Rivera",
          email: "alex@example.test",
        },
      });
    } else if (path === "/api/public/tenant-branding") {
      response = fixtureResponse({
        data:
          theme === "dark"
            ? {
                displayName: "Savia",
                loginTitle: "Workspace",
                loginDescription: "Synthetic workspace",
                primaryColor: "#0f766e",
                accentColor: "#134e4a",
                logoUrl: null,
                coverUrl: null,
                loginAnimationUrl: null,
                loginAnimationRepeat: true,
                defaultColorTheme: "emerald",
                defaultThemeMode: theme,
                version: 1,
              }
            : null,
      });
    } else if (path === "/api/notifications") {
      response = fixtureResponse({ data: { items: [], nextCursor: null } });
    } else if (path === "/api/notifications/count") {
      response = fixtureResponse({ data: { count: 0 } });
    } else if (path === "/api/health") {
      response = fixtureResponse({ status: "ok" });
    } else if (
      path === "/api/assistant/employees" ||
      path === "/api/assistant/collections"
    ) {
      response = fixtureResponse({ data: [] });
    } else if (path === "/api/assistant/threads") {
      const sessionContext = page.url().includes("tab=sessions");
      const contextId = sessionContext
        ? "session-interview"
        : "recording-interview";
      const contextTitle = sessionContext
        ? "Customer interview"
        : "Customer interview.wav";
      const contextKind = sessionContext ? "session" : "recording";
      response = fixtureResponse({
        threads: [
          {
            id: `synthetic-${contextId}-thread`,
            userId: "synthetic-user",
            title: contextTitle,
            createdAt: "2026-12-09T16:00:00.000Z",
            updatedAt: "2026-12-09T16:00:00.000Z",
            revision: 1,
            context: { kind: contextKind, id: contextId, title: contextTitle },
            messageCount: 0,
            preview: "",
          },
        ],
      });
    } else if (path.startsWith("/api/assistant/threads/")) {
      const sessionContext = page.url().includes("tab=sessions");
      const contextId = sessionContext
        ? "session-interview"
        : "recording-interview";
      const contextTitle = sessionContext
        ? "Customer interview"
        : "Customer interview.wav";
      const contextKind = sessionContext ? "session" : "recording";
      response = fixtureResponse({
        id: decodeURIComponent(path.split("/").at(-1)),
        userId: "synthetic-user",
        title: contextTitle,
        createdAt: "2026-12-09T16:00:00.000Z",
        updatedAt: "2026-12-09T16:00:00.000Z",
        revision: 1,
        messages: [],
        context: { kind: contextKind, id: contextId, title: contextTitle },
      });
    } else if (path === "/v1/identity/me") {
      response = fixtureResponse({
        data: {
          id: "principal-1",
          type: "identity",
          attributes: {
            displayName: "Alex Rivera",
            email: "alex@example.test",
            globalRoles: [],
          },
          relationships: {
            memberships: [
              {
                role: "tenant_admin",
                attributes: { isActive: true },
                relationships: { tenant: { id: "42" } },
              },
            ],
          },
        },
      });
    } else if (path === "/v1/workspace-options") {
      response = fixtureResponse({
        data: {
          bookingTenantIds: !certify || screen === "bookings" ? [42] : [],
          "my-day": !certify || screen === "my-day",
          "office-suite": !certify || screen === "office-suite",
          pages: !certify || screen === "pages",
          "companion-recordings": !certify || screen === "companion-recordings",
          moduleVersions: certify
            ? versions[screen]
              ? { [screen]: versions[screen] }
              : {}
            : versions,
        },
      });
    } else if (path === "/v1/office-settings") {
      response = fixtureResponse({
        data: { enabled: screen === "office-suite" },
      });
    } else if (path === "/v1/office-documents") {
      response = fixtureResponse({
        data: [
          {
            id: "office-plan",
            name: "Plan comercial.docx",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            size: 8192,
            version: 2,
            role: "owner",
            ownerName: "Alex Rivera",
            updatedAt: "2026-12-10T15:00:00.000Z",
          },
          {
            id: "office-budget",
            name: "Presupuesto anual.xlsx",
            mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            size: 4096,
            version: 1,
            role: "reader",
            ownerName: "María López",
            updatedAt: "2026-12-09T15:00:00.000Z",
          },
        ],
      });
    } else if (
      path === "/v1/connected-office-documents" ||
      path === "/v1/connected-office-documents/providers"
    ) {
      response = fixtureResponse({ data: [] });
    } else if (path === "/v1/tenants/current") {
      response = fixtureResponse({
        data: { name: "Savia", kind: "commercial", id: 42 },
      });
    } else if (path === "/v1/tenant-workspaces") {
      response = fixtureResponse({ data: [] });
    } else if (path === "/v1/realtime/ticket") {
      response = fixtureResponse(
        {
          data: {
            room: "platform",
            ticket: "synthetic-visual-ticket",
            topics: [],
            expiresAt: "2026-12-10T15:15:00.000Z",
          },
        },
        201,
      );
    } else if (path === "/v1/assistant/configuration") {
      response = fixtureResponse({
        global: null,
        tenants: [],
        deployment: { keyState: "not_configured", model: "" },
      });
    } else if (path === "/v1/assistant/models") {
      response = fixtureResponse({ models: [] });
    } else if (path === "/v1/companion/runner/status") {
      response = fixtureResponse({
        connected: false,
        lastSeenAt: null,
        capabilities: [],
      });
    } else if (path === "/v1/user-preferences/my-day-widgets") {
      response = fixtureResponse({
        data: {
          version: 1,
          widgets: [
            { id: "agenda", kind: "agenda", size: "lg" },
            { id: "quick_task", kind: "quick_task", size: "md" },
          ],
        },
      });
    } else if (path === "/v1/user-preferences/sidebar-navigation") {
      response = fixtureResponse({
        data: { version: 2, presetVersion: 2, blocks: [] },
      });
    } else if (path === "/v1/user-preferences/appearance") {
      response = fixtureResponse({
        data: { version: 1, theme, colorTheme: "emerald" },
        hasSavedPreferences: false,
      });
    } else if (path === "/v1/personal-integrations/connections") {
      response = fixtureResponse({
        data: [
          {
            id: "google-calendar",
            kind: "personal-integration-connection",
            attributes: {
              provider: "google_calendar",
              status: "connected",
              externalAccountLabel: "Alex’s calendar",
              scopes: ["read-events"],
              lastValidatedAt: "2026-12-01T12:00:00.000Z",
              createdAt: "2026-12-01T12:00:00.000Z",
              updatedAt: "2026-12-01T12:00:00.000Z",
            },
          },
        ],
      });
    } else if (path === "/v1/personal-integrations/events") {
      response = fixtureResponse({ data: [] });
    } else if (path === "/v1/personal-integrations/providers") {
      response = fixtureResponse({ data: [] });
    } else if (path === "/v1/personal-integrations/calendars") {
      response = fixtureResponse({
        data: [
          {
            id: "source-team",
            kind: "subscription",
            name: "Team calendar",
            color: "blue",
            visible: true,
            timeZone: "America/Bogota",
            hostname: "calendar.example.test",
            lastSyncedAt: null,
            createdAt: "2026-12-01T12:00:00.000Z",
            updatedAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      });
    } else if (
      path.startsWith("/v1/personal-integrations/calendars/source-team/events")
    ) {
      const day = localDayString(visualInstant, "America/Bogota");
      const start = new Date(`${day}T09:00:00-05:00`);
      response = fixtureResponse({
        data: [
          {
            id: "event-planning",
            sourceId: "source-team",
            title: "Product planning",
            startsAt: start.toISOString(),
            endsAt: new Date(start.getTime() + 45 * 60_000).toISOString(),
            timeZone: "America/Bogota",
            allDay: false,
            webLink: null,
          },
          {
            id: "event-review",
            sourceId: "source-team",
            title: "Customer interview",
            startsAt: new Date(start.getTime() + 2 * 60 * 60_000).toISOString(),
            endsAt: new Date(start.getTime() + 150 * 60_000).toISOString(),
            timeZone: "America/Bogota",
            allDay: false,
            webLink: null,
          },
        ],
        stale: false,
        error: null,
        lastSyncedAt: "2026-12-12T12:00:00.000Z",
      });
    } else if (path === "/v1/user-preferences/calendar") {
      response = fixtureResponse({
        data: { google_calendar: true, outlook: true },
      });
    } else if (path === "/v1/personal-integrations/bookings") {
      response = fixtureResponse({ data: [] });
    } else if (path === "/v1/pages") {
      response = fixtureResponse({ data: pages });
    } else if (path === "/v1/pages/search/status") {
      response = fixtureResponse({
        data: {
          enabled: false,
          available: true,
          total: 0,
          indexed: 0,
          needed: [],
        },
      });
    } else if (path === "/v1/companion/recordings") {
      response = fixtureResponse({
        recordings: [
          {
            id: "recording-interview",
            source: "upload",
            name: "Customer interview.wav",
            durationSeconds: 1,
            bytes: 16044,
            createdAt: "2026-12-09T16:00:00.000Z",
            format: "wav",
            sha256: "synthetic-hash",
          },
          {
            id: "recording-planning",
            source: "microphone",
            name: "Weekly planning",
            durationSeconds: 2560,
            bytes: 20480000,
            createdAt: "2026-12-10T15:00:00.000Z",
            format: "ogg",
            sha256: "synthetic-hash-2",
          },
        ],
        cursor: null,
      });
    } else if (path === "/v1/companion/recordings/recording-interview/notes") {
      response = fixtureResponse({
        transcript: { text: "Synthetic transcript for visual review." },
        summary: {
          summary: "The team will follow up with a revised proposal.",
          decisions: ["Share the revised proposal"],
          actions: [
            { title: "Send proposal", owner: "Alex", dueDate: "2026-12-16" },
          ],
          openQuestions: ["Confirm implementation timing"],
        },
        language: "en",
      });
    } else if (
      path === "/v1/companion/recordings/recording-interview" ||
      path === "/v1/companion/recordings/recording-planning"
    ) {
      response = fixtureResponse(silentWav(), 200, "audio/wav");
    } else if (path === "/v1/companion/sessions") {
      response = fixtureResponse({ sessions: [sessionFixture], cursor: null });
    } else if (path === "/v1/companion/sessions/session-interview") {
      response = fixtureResponse(sessionFixture);
    } else if (
      path.includes("/v1/companion/sessions/session-interview/chunks/")
    ) {
      response = fixtureResponse(silentWav(), 200, "audio/wav");
    } else if (path === "/v1/tenants/42/booking") {
      response = fixtureResponse({
        data: {
          settings: bookingSettings,
          candidates: [
            { principalId: "principal-1", displayName: "Alex Rivera" },
          ],
          canManage: true,
          principalId: "principal-1",
          publicUrl: "https://example.test/bookings/synthetic",
          calendar: { provider: null, status: "not_connected" },
          agenda: { enabled: false, sourceCount: 0 },
        },
      });
    } else if (path.startsWith("/v1/tenants/42/booking/reservations")) {
      response = fixtureResponse({
        data: [
          {
            id: "reservation-one",
            serviceId: "consult",
            professionalId: "professional-1",
            serviceName: "Consultation",
            professionalName: "Alex Rivera",
            startsAt: "2026-12-15T15:00:00.000Z",
            endsAt: "2026-12-15T15:30:00.000Z",
            customerName: "Taylor Chen",
            customerEmail: "taylor@example.test",
            status: "confirmed",
            version: 1,
            deliveryStatus: "sent",
            calendarStatus: "not_connected",
          },
        ],
        nextCursor: null,
      });
    } else if (
      path === "/api/public/bookings/synthetic-public-booking-token-0001"
    ) {
      response = fixtureResponse({
        data: {
          id: "synthetic-booking-page",
          title: "Book a visit",
          description: "Choose a time with Alex Rivera.",
          timeZone: "America/Bogota",
          cancellationMinutes: 120,
          horizonDays: 30,
          leadMinutes: 0,
          linkScope: { kind: "professional", professionalId: "professional-1" },
          fixedProfessionalId: "professional-1",
          fixedServiceId: null,
          services: [
            {
              id: "consultation",
              name: "Consultation",
              description: "A first visit",
              durationMinutes: 30,
              professionalIds: ["professional-1"],
            },
          ],
          professionals: [{ id: "professional-1", name: "Alex Rivera" }],
          captcha: { captchaProvider: "disabled" },
        },
      });
    } else if (
      path ===
      "/api/public/bookings/synthetic-public-booking-token-0001/availability"
    ) {
      response = fixtureResponse({
        data: {
          displayTimeZone: "America/Bogota",
          businessTimeZone: "America/Bogota",
          days: [{ date: availableBookingDay, slots: [availableBookingSlot] }],
        },
      });
    } else if (path.startsWith("/api/") || path.startsWith("/v1/")) {
      unexpectedApiRequests.push(
        `${route.request().method()} ${requestUrl.href}`,
      );
      response = fixtureResponse(
        { error: { code: "VISUAL_FIXTURE_MISSING" } },
        501,
      );
    }

    if (response) await route.fulfill(response);
    else await route.continue();
  });
}

const requiredContent = {
  "my-day": ["My day", "Product planning", "Customer interview"],
  "my-pages": ["Q4 customer roadmap", "Interview notes"],
  "office-suite": officeRequiredContent,
  recordings: [
    "Customer interview.wav",
    "The team will follow up with a revised proposal.",
  ],
  "recording-sessions": ["Customer interview", "Synthetic meeting transcript."],
  bookings: ["Appointments", "Taylor Chen"],
  "booking-public-one-to-one": ["Book a visit", "10:00 AM"],
};

const manifest = {
  generatedAt: new Date().toISOString(),
  baseUrl: baseUrl.origin,
  fixtures:
    "Synthetic in-memory API responses; all non-local requests blocked.",
  captures: [],
};

await mkdir(outputDir, { recursive: true });
try {
  for (const scenario of scenarios) {
    for (const viewport of viewports) {
      const screen =
        scenario.id === "my-day"
          ? "my-day"
          : scenario.id === "my-pages"
            ? "pages"
            : scenario.id === "office-suite"
              ? "office-suite"
              : scenario.id.startsWith("recording")
                ? "companion-recordings"
                : "bookings";
      const theme = viewport.dark ? "dark" : "light";
      const context = await browser.newContext({
        viewport,
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
        colorScheme: theme,
        reducedMotion: "reduce",
        locale: "en-US",
      });
      const page = await context.newPage();
      await page.clock.install();
      await page.clock.setFixedTime(visualInstant);
      await page.addInitScript(
        (locale) => {
          localStorage.setItem("savia.locale", locale);
          localStorage.setItem(
            "savia.pwa.install-banner-dismissed",
            String(Date.now()),
          );
          localStorage.setItem(
            "savia.consent.cookies",
            JSON.stringify({
              version: 1,
              decidedAt: new Date().toISOString(),
              optional: { analytics: false, marketing: false },
            }),
          );
          Object.defineProperty(navigator, "onLine", {
            configurable: true,
            get: () => true,
          });
        },
        scenario.id === "office-suite" ? "es" : "en",
      );
      const consoleErrors = [];
      const failedResponses = [];
      const failedRequests = [];
      let cancelledRequests = 0;
      const networkViolations = [];
      const unexpectedApiRequests = [];
      page.on("pageerror", (error) => consoleErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        // The development server's HMR socket is intentionally intercepted by
        // routeWebSocket. Its client logs this diagnostic without affecting
        // the rendered app; production captures do not emit it.
        if (
          text.startsWith("[vite]") ||
          text.includes("Failed to send error to Vite server")
        )
          return;
        consoleErrors.push(text);
      });
      page.on("response", (response) => {
        if (response.status() >= 400)
          failedResponses.push({
            status: response.status(),
            url: response.url(),
          });
      });
      page.on("requestfailed", (request) => {
        const error = request.failure()?.errorText;
        if (error === "net::ERR_ABORTED") cancelledRequests++;
        else failedRequests.push({ url: request.url(), error });
      });
      await page.routeWebSocket("**/*", () => {
        // The intercepted socket is kept in the Playwright context and is
        // never connected to a network server.
      });
      await installFixtures(
        page,
        networkViolations,
        unexpectedApiRequests,
        screen,
        theme,
      );
      const assets = [];
      const scripts = [];
      const editorRequests = [];
      page.on("response", (response) => {
        const url = new URL(response.url());
        if (
          response.ok() &&
          url.origin === baseUrl.origin &&
          /^\/assets\/[\w-]+\.js$/.test(url.pathname)
        )
          scripts.push(url.pathname);
      });
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith("/workspace-modules/")) assets.push(path);
        if (/^\/office(?:\/|$)/.test(path)) editorRequests.push(path);
      });
      const started = performance.now();
      const url = new URL(scenario.route, baseUrl);
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      await page
        .locator("main h1")
        .first()
        .waitFor({ state: "visible", timeout: 6000 })
        .catch(() => undefined);
      if (scenario.id === "booking-public-one-to-one") {
        const day = page.locator("[role=grid] button:not([disabled])").last();
        await day.waitFor({ state: "visible", timeout: 6000 });
        await day.click();
        await page.getByRole("button", { name: "10:00 AM" }).click();
      }
      if (scenario.id === "recording-sessions") {
        await page
          .getByText("Transcript", { exact: true })
          .click({ timeout: 6000 })
          .catch(() => undefined);
      }
      await page
        .waitForFunction(
          (texts) =>
            texts.every((text) => document.body.innerText.includes(text)),
          requiredContent[scenario.id],
          { timeout: 8000 },
        )
        .catch(() => undefined);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      if (scenario.id === "recordings") {
        await page.waitForFunction(
          () => document.querySelector("audio")?.readyState >= 1,
          null,
          { timeout: 6000 },
        );
      }
      const readyMs = Math.round(performance.now() - started);
      await page.waitForTimeout(1000);
      await page.evaluate(() => window.scrollTo(0, 0));
      const bodyText = await page.locator("body").innerText();
      const missingContent = requiredContent[scenario.id].filter(
        (text) => !bodyText.includes(text),
      );
      if (missingContent.length)
        consoleErrors.push(
          `Missing expected content: ${missingContent.join(", ")}`,
        );
      const screenshot = resolve(
        outputDir,
        `${scenario.id}-${viewport.id}.png`,
      );
      await page.screenshot({
        path: screenshot,
        fullPage: true,
        animations: "disabled",
      });
      const horizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      const audit = certify
        ? await (await import("./audit.mjs")).auditScreen(page)
        : undefined;
      if (audit && scenario.id === "office-suite") {
        audit.content = requiredContent[scenario.id].filter((text) =>
          bodyText.includes(text),
        );
        audit.officeSearch = await page
          .getByRole("textbox", { name: "Buscar documentos" })
          .isVisible();
      }
      const finalUrl = page.url();
      const h1 = await page.locator("main h1").allTextContents();
      if (audit) {
        try {
          const {
            keyboardAction,
            checkPhoneNavigation,
            checkTabletNavigation,
          } = await import("./audit.mjs");
          if (scenario.id === "my-day") {
            if (viewport.isMobile) await checkPhoneNavigation(page);
            else await checkTabletNavigation(page, Boolean(viewport.hasTouch));
          }
          audit.action = await keyboardAction(page, scenario.id);
        } catch (error) {
          consoleErrors.push(
            "Screen interaction failed: " + error.message.split("\n")[0],
          );
        }
      }
      manifest.captures.push({
        screen,
        theme,
        assets,
        scripts,
        editorRequests,
        readyMs,
        audit,
        scenario: scenario.id,
        route: scenario.route,
        finalUrl,
        expected: scenario.title,
        viewport: { width: viewport.width, height: viewport.height },
        screenshot,
        title: await page.title(),
        h1,
        horizontalOverflow,
        consoleErrors,
        failedResponses,
        failedRequests,
        cancelledRequests,
        networkViolations,
        unexpectedApiRequests,
      });
      console.log(`${scenario.id}/${viewport.id}: ${page.url()}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}

await writeFile(
  resolve(outputDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
const violations = manifest.captures.flatMap((capture) => [
  ...capture.consoleErrors.map(
    (error) => `${capture.scenario}/${capture.viewport.width}: ${error}`,
  ),
  ...capture.failedResponses.map(
    (failure) =>
      `${capture.scenario}/${capture.viewport.width}: HTTP ${failure.status} ${failure.url}`,
  ),
  ...capture.failedRequests.map(
    (failure) =>
      `${capture.scenario}/${capture.viewport.width}: request failed ${failure.url} (${failure.error})`,
  ),
  ...capture.networkViolations.map(
    (failure) => `${capture.scenario}/${capture.viewport.width}: ${failure}`,
  ),
  ...capture.unexpectedApiRequests.map(
    (failure) =>
      `${capture.scenario}/${capture.viewport.width}: no fixture for ${failure}`,
  ),
  ...(capture.horizontalOverflow
    ? [`${capture.scenario}/${capture.viewport.width}: horizontal overflow`]
    : []),
]);
console.log(
  `Saved ${manifest.captures.length} screenshots and manifest to ${outputDir}`,
);
if (violations.length) {
  console.error(
    `Visual capture found ${violations.length} issue(s):\n${violations.join("\n")}`,
  );
  process.exitCode = 1;
}
