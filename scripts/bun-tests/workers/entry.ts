// Test-only controls around the real API Durable Objects.
import { env } from "cloudflare:workers";
import { d1Control } from "./d1-control";
import { RealtimeHub as RealRealtimeHub } from "../../../apps/api/src/realtime/hub";
import { WhatsappDispatcher as RealWhatsappDispatcher } from "../../../apps/api/src/whatsapp/dispatcher";
export { BackupCoordinator } from "../../../packages/backup-gate/index.mjs";

// WhatsApp dispatcher tests use a fixed clock in both the test and workerd.
if ((env as any).SAVIA_TEST_FIXED_DATE) {
  const RealDate = Date;
  const fixed = Date.parse("2030-01-01T00:00:00.000Z");
  globalThis.Date = class extends RealDate {
    constructor(...args: any[]) {
      super(args.length ? args[0] : fixed);
      if (args.length > 1) return Reflect.construct(RealDate, args, new.target);
    }
    static now() {
      return fixed;
    }
  } as DateConstructor;
}

const testPath = "/__savia_test";

export class RealtimeHub extends RealRealtimeHub {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== testPath) return super.fetch(request);
    const { action } = (await request.json()) as { action: string };
    if (action === "auto-response") {
      const pair = this.ctx.getWebSocketAutoResponse();
      return Response.json(
        pair ? { request: pair.request, response: pair.response } : null,
      );
    }
    if (action === "seed-expired-tickets") {
      for (let i = 0; i < 200; i++)
        this.ctx.storage.sql.exec(
          "INSERT INTO realtime_tickets VALUES (?, ?, ?, ?)",
          `expired-${i}`,
          "old",
          '["records"]',
          0,
        );
      return Response.json(true);
    }
    if (action === "count-expired-tickets") {
      return Response.json(
        this.ctx.storage.sql
          .exec<{ count: number }>(
            "SELECT count(*) AS count FROM realtime_tickets WHERE expires = 0",
          )
          .one().count,
      );
    }
    return new Response("Unknown test action", { status: 400 });
  }
}

export class WhatsappDispatcher extends RealWhatsappDispatcher {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== testPath) return super.fetch(request);
    const input = (await request.json()) as {
      action: string;
      mode?: string;
      scope?: { connectionId: string; contact: string };
    };
    if (input.action === "alarm")
      return Response.json(await this.ctx.storage.getAlarm());
    if (input.action === "state")
      return Response.json({
        scope: await this.ctx.storage.get("scope"),
        revision: await this.ctx.storage.get("revision"),
        alarm: await this.ctx.storage.getAlarm(),
      });
    if (input.action !== "run-alarm")
      return new Response("Unknown test action", { status: 400 });
    const original = (this as any).processBatch;
    (this as any).processBatch = async () => {
      if (input.mode === "wake" || input.mode === "wake-fail")
        await super.fetch(
          new Request("https://whatsapp-dispatch.internal/wake", {
            method: "POST",
            body: JSON.stringify(input.scope),
          }),
        );
      if (input.mode === "fail" || input.mode === "wake-fail")
        throw new Error("database unavailable");
      return input.mode !== "retry";
    };
    try {
      await this.alarm();
      return Response.json(await this.ctx.storage.getAlarm());
    } finally {
      (this as any).processBatch = original;
    }
  }
}

export default {
  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/__savia_test/d1")
      return d1Control(request);
    if (new URL(request.url).pathname === "/__savia_test/intl") {
      const { locale, options, instant } = (await request.json()) as {
        locale: string;
        options: Intl.DateTimeFormatOptions;
        instant: number;
      };
      return Response.json(
        new Intl.DateTimeFormat(locale, options).formatToParts(instant),
      );
    }
    return new Response("Not found", { status: 404 });
  },
};
