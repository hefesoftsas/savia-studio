import { readFileSync, readdirSync } from "node:fs";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { makeConfig } from "@savia/studio-shared/metadata";
import {
  addCivilDays,
  civilDateAt,
  isCivilDate,
  isTimeZone,
} from "@savia/studio-shared/civil-date";
import app from "../src/index";
import { runAutomations } from "../src/operations";
import { migrationStatements } from "./migration-statements";

let platform: Awaited<
  ReturnType<
    typeof getPlatformProxy<{
      DB: D1Database;
      FILES: R2Bucket;
      POC_LOCAL: string;
    }>
  >
>;
async function request(path: string, method = "GET", data?: unknown) {
  return app.request(
    "http://localhost/api" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    },
    platform.env,
  );
}
async function json(path: string, method = "GET", data?: unknown) {
  const response = await request(path, method, data);
  const body: any = await response.json();
  expect(response.status, JSON.stringify(body)).toBeLessThan(300);
  return body;
}
let record: any;
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync("migrations/" + name, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  }
  await json("/bootstrap", "POST");
  await json("/objects", "POST", {
    name: "date_test",
    label: "Date test",
    config: makeConfig({ title: { type: "Textbox", label: "Title" } }),
  });
  record = (await json("/records/date_test", "POST", { title: "Example" }))
    .data;
}, 30000);
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await platform?.dispose();
});

it("validates civil dates and handles local midnight and daylight saving", () => {
  expect(civilDateAt(new Date("2026-12-29T04:59:59Z"), "America/Bogota")).toBe(
    "2026-12-28",
  );
  expect(civilDateAt(new Date("2026-12-29T05:00:00Z"), "America/Bogota")).toBe(
    "2026-12-29",
  );
  expect(civilDateAt(new Date("2026-12-28T22:59:59Z"), "Europe/Madrid")).toBe(
    "2026-12-28",
  );
  expect(civilDateAt(new Date("2026-12-28T23:00:00Z"), "Europe/Madrid")).toBe(
    "2026-12-29",
  );
  expect(civilDateAt(new Date("2026-12-29T01:00:00Z"), "America/Bogota")).toBe(
    "2026-12-28",
  );
  expect(civilDateAt(new Date("2026-12-28T23:30:00Z"), "Europe/Madrid")).toBe(
    "2026-12-29",
  );
  expect(civilDateAt(new Date("2026-03-28T22:59:59Z"), "Europe/Madrid")).toBe(
    "2026-03-28",
  );
  expect(civilDateAt(new Date("2026-03-28T23:00:00Z"), "Europe/Madrid")).toBe(
    "2026-03-29",
  );
  expect(civilDateAt(new Date("2026-03-29T01:00:00Z"), "Europe/Madrid")).toBe(
    "2026-03-29",
  );
  expect(addCivilDays("2026-03-29", 1)).toBe("2026-03-30");
  expect(addCivilDays("2026-10-25", 1)).toBe("2026-10-26");
  expect(addCivilDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(isCivilDate("2026-02-30")).toBe(false);
  expect(isCivilDate("2026-12-29T00:00:00Z")).toBe(false);
  expect(isTimeZone("Not/AZone")).toBe(false);
  expect(() => addCivilDays("2026-02-30", 1)).toThrow();
});

it("filters and counts against the requested civil day, with UTC for legacy callers", async () => {
  await json("/tasks", "POST", {
    object_name: "date_test",
    record_id: record.id,
    title: "Due",
    owner: "",
    due_at: "2026-12-28",
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T01:00:00Z"));
  const bogota = await json(
    "/tasks?record=" + record.id + "&status=overdue&timeZone=America%2FBogota",
  );
  expect(bogota.total).toBe(0);
  const utc = await json("/tasks?record=" + record.id + "&status=overdue");
  expect(utc.total).toBe(1);
  vi.setSystemTime(new Date("2026-12-28T23:30:00Z"));
  const madrid = await json(
    "/tasks?record=" + record.id + "&status=overdue&timeZone=Europe%2FMadrid",
  );
  expect(madrid.total).toBe(1);
  const madridAll = await json(
    "/tasks?record=" + record.id + "&timeZone=Europe%2FMadrid",
  );
  expect(madridAll.overdue).toBeGreaterThanOrEqual(1);
  const utcAll = await json("/tasks?record=" + record.id);
  expect(utcAll.total).toBe(1);
  expect((await request("/tasks?timeZone=Not%2FAZone")).status).toBe(422);
  expect(
    (
      await request("/tasks", "POST", {
        object_name: "date_test",
        record_id: record.id,
        title: "Invalid",
        due_at: "2026-02-30",
      })
    ).status,
  ).toBe(422);
});

it("adds automation due days to the civil date and retains UTC without context", async () => {
  await json("/automations", "POST", {
    name: "Follow up",
    object_name: "date_test",
    config: { field: "title", value: "Go", title: "Follow up", dueDays: 1 },
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T23:30:00Z"));
  const before = { ...record, title: "Example" };
  await runAutomations(
    platform.env.DB,
    "demo",
    "date_test",
    before,
    { ...record, title: "Go", _version: 2 },
    { timeZone: "Europe/Madrid" },
  );
  await runAutomations(platform.env.DB, "demo", "date_test", before, {
    ...record,
    title: "Go",
    _version: 3,
  });
  const tasks = (await json("/tasks?record=" + record.id)).data as {
    title: string;
    due_at: string;
  }[];
  expect(
    tasks
      .filter((task) => task.title === "Follow up")
      .map((task) => task.due_at)
      .sort(),
  ).toEqual(["2026-12-29", "2026-12-30"]);
});
