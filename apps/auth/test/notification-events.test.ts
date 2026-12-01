import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import authWorker from "../src/index";
import {
  authNoticeBridgeAuthorized,
  ensureAuthNoticeSchema,
  readAuthNoticeEvents,
  ackAuthNoticeEvents,
} from "../src/notification-events";

const origin = "http://127.0.0.1:8787";

beforeAll(async () => {
  await authWorker.fetch(new Request(`${origin}/api/auth/ok`), env);
  await ensureAuthNoticeSchema(env.AUTH_DB);
  await env.AUTH_DB.exec("DELETE FROM auth_notice_events");
});

afterAll(async () => {
  await env.AUTH_DB.exec("DELETE FROM auth_notice_events").catch(
    () => undefined,
  );
});

describe("auth notice source events", () => {
  it("captures email verification transitions without secrets", async () => {
    await env.AUTH_DB.prepare(
      `INSERT INTO "user"(id,name,email,emailVerified,image,createdAt,updatedAt,role,twoFactorEnabled)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    )
      .bind(
        "u1",
        "Test",
        "test@example.test",
        0,
        null,
        "2026-09-20",
        "2026-09-20",
        "user",
        0,
      )
      .run();
    await env.AUTH_DB.prepare(`UPDATE "user" SET emailVerified=1 WHERE id=?`)
      .bind("u1")
      .run();
    const events = await readAuthNoticeEvents(env.AUTH_DB, null, 10);
    expect(events).toHaveLength(1);
    expect(events[0].subject).toBe("u1");
    expect(events[0].kind).toBe("email-verified");
    expect(JSON.stringify(events[0])).not.toContain("token");
    expect(await ackAuthNoticeEvents(env.AUTH_DB, [events[0].id])).toBe(1);
    expect(await readAuthNoticeEvents(env.AUTH_DB, null, 10)).toHaveLength(0);
    await env.AUTH_DB.prepare(`DELETE FROM "user" WHERE id=?`).bind("u1").run();
  });

  it("captures repeated security transitions when the user timestamp is unchanged", async () => {
    const subject = "unchanged-update-time";
    await env.AUTH_DB.prepare(
      `INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt,role,twoFactorEnabled)
       VALUES (?,'Test','unchanged-time@example.test',0,'2026-09-20','2026-09-20','user',0)`,
    )
      .bind(subject)
      .run();
    try {
      for (const enabled of [1, 1, 0, 1]) {
        await env.AUTH_DB.prepare(
          `UPDATE "user" SET emailVerified=?,twoFactorEnabled=? WHERE id=?`,
        )
          .bind(enabled, enabled, subject)
          .run();
      }
      const events = (await readAuthNoticeEvents(env.AUTH_DB, null, 10)).filter(
        (event) => event.subject === subject,
      );
      expect(events.map(({ kind }) => kind).sort()).toEqual([
        "email-verified",
        "email-verified",
        "two-factor-enabled",
        "two-factor-enabled",
      ]);
      expect(new Set(events.map(({ id }) => id)).size).toBe(4);
    } finally {
      await env.AUTH_DB.batch([
        env.AUTH_DB.prepare('DELETE FROM "user" WHERE id=?').bind(subject),
        env.AUTH_DB.prepare(
          "DELETE FROM auth_notice_events WHERE subject=?",
        ).bind(subject),
      ]);
    }
  });

  it("captures the first two-factor activation for a user with a null flag", async () => {
    const subject = "initial-null-mfa";
    await env.AUTH_DB.prepare(
      `INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt,role,twoFactorEnabled)
       VALUES (?,'Test','initial-null-mfa@example.test',0,'2026-09-20','2026-09-20','user',NULL)`,
    )
      .bind(subject)
      .run();
    try {
      await env.AUTH_DB.prepare(
        'UPDATE "user" SET twoFactorEnabled=1 WHERE id=?',
      )
        .bind(subject)
        .run();
      const events = await readAuthNoticeEvents(env.AUTH_DB, null, 10);
      expect(events.filter((event) => event.subject === subject)).toMatchObject(
        [{ kind: "two-factor-enabled" }],
      );
    } finally {
      await env.AUTH_DB.batch([
        env.AUTH_DB.prepare('DELETE FROM "user" WHERE id=?').bind(subject),
        env.AUTH_DB.prepare(
          "DELETE FROM auth_notice_events WHERE subject=?",
        ).bind(subject),
      ]);
    }
  });

  it("acknowledges one full page and leaves excess events pending", async () => {
    const ids = Array.from(
      { length: 101 },
      (_, index) => `full-ack-page-${String(index).padStart(3, "0")}`,
    );
    await env.AUTH_DB.batch(
      ids.map((id) =>
        env.AUTH_DB.prepare(
          "INSERT INTO auth_notice_events(id,subject,kind,created_at) VALUES (?,'notice-test','email-verified',1000)",
        ).bind(id),
      ),
    );
    try {
      expect(await ackAuthNoticeEvents(env.AUTH_DB, ids)).toBe(100);
      expect(await readAuthNoticeEvents(env.AUTH_DB, null, 100)).toMatchObject([
        { id: ids[100] },
      ]);
    } finally {
      await env.AUTH_DB.prepare(
        "DELETE FROM auth_notice_events WHERE subject='notice-test'",
      ).run();
    }
  });

  it("allows concurrent cold starts to install notice triggers", async () => {
    await env.AUTH_DB.prepare(
      `INSERT INTO auth_notice_events(id,subject,kind,created_at,expires_at,request_id)
       VALUES (?,?,?,?,?,?)`,
    )
      .bind(
        "concurrent-existing",
        "existing",
        "email-verified",
        123,
        null,
        null,
      )
      .run();
    await env.AUTH_DB.prepare(
      "DROP TRIGGER IF EXISTS auth_notice_email_verified",
    ).run();
    await env.AUTH_DB.prepare(
      "DROP TRIGGER IF EXISTS auth_notice_two_factor",
    ).run();

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => ensureAuthNoticeSchema(env.AUTH_DB)),
    );

    try {
      expect(results.filter((result) => result.status === "rejected")).toEqual(
        [],
      );
      const preserved = await readAuthNoticeEvents(env.AUTH_DB, null, 10);
      expect(
        preserved.some((event) => event.id === "concurrent-existing"),
      ).toBe(true);
      await env.AUTH_DB.prepare(
        `INSERT INTO "user"(id,name,email,emailVerified,image,createdAt,updatedAt,role,twoFactorEnabled)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
        .bind(
          "concurrent-u1",
          "Test",
          "concurrent@example.test",
          0,
          null,
          "2026-09-20",
          "2026-09-20",
          "user",
          0,
        )
        .run();
      await env.AUTH_DB.prepare(
        `UPDATE "user" SET emailVerified=1,twoFactorEnabled=1 WHERE id=?`,
      )
        .bind("concurrent-u1")
        .run();
      const events = await readAuthNoticeEvents(env.AUTH_DB, null, 10);
      const concurrentEvents = events.filter(
        (event) => event.subject === "concurrent-u1",
      );
      expect(concurrentEvents).toHaveLength(2);
      expect(concurrentEvents.map((event) => event.kind).sort()).toEqual([
        "email-verified",
        "two-factor-enabled",
      ]);
      await env.AUTH_DB.prepare(`DELETE FROM "user" WHERE id=?`)
        .bind("concurrent-u1")
        .run();
    } finally {
      await env.AUTH_DB.prepare(`DELETE FROM auth_notice_events WHERE id=?`)
        .bind("concurrent-existing")
        .run();
      await env.AUTH_DB.prepare(`DELETE FROM "user" WHERE id=?`)
        .bind("concurrent-u1")
        .run();
      await ensureAuthNoticeSchema(env.AUTH_DB);
    }
  });

  it("rejects unauthenticated bridge access", async () => {
    const denied = await authWorker.fetch(
      new Request(
        "https://savia-auth.internal/_internal/notification-events/read?limit=10",
      ),
      env,
    );
    expect(denied.status).toBe(403);
    const ackDenied = await authWorker.fetch(
      new Request(
        "https://savia-auth.internal/_internal/notification-events/ack",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: ["x"] }),
        },
      ),
      env,
    );
    expect(ackDenied.status).toBe(403);
  });

  it("authorizes the bridge only with the configured key", () => {
    const request = (key?: string) =>
      new Request(
        "https://savia-auth.internal/_internal/notification-events/read",
        {
          headers: key ? { "x-savia-bridge-key": key } : {},
        },
      );
    expect(authNoticeBridgeAuthorized(undefined, request("anything"))).toBe(
      false,
    );
    expect(authNoticeBridgeAuthorized("secret", request())).toBe(false);
    expect(authNoticeBridgeAuthorized("secret", request("wrong"))).toBe(false);
    expect(authNoticeBridgeAuthorized("secret", request("secret"))).toBe(true);
  });
});
