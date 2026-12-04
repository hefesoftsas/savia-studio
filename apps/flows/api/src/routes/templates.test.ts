import { env } from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { Bindings, ApiContext } from "../context";
import templates from "./templates";

describe("workflow template catalog", () => {
  const app = new Hono<ApiContext>().route("/templates", templates);
  const localBindings = {
    ...(env as unknown as Bindings),
    SAVIA_FLOWS_LOCAL_ONLY: "true",
  } as Bindings;

  it("does not list image or audio Workers AI templates in strict local mode", async () => {
    const response = await app.request("/templates", {}, localBindings);
    const body = (await response.json()) as {
      templates: Array<{ id: string }>;
    };
    const ids = new Set(body.templates.map((template) => template.id));

    expect(response.status).toBe(200);
    expect(ids.has("image-generation")).toBe(false);
    expect(ids.has("speech-to-text")).toBe(false);
    expect(ids.has("text-formatter")).toBe(true);
  });

  it("does not serve a hidden template by direct id", async () => {
    const response = await app.request(
      "/templates/image-generation",
      {},
      localBindings,
    );

    expect(response.status).toBe(404);
  });
});
