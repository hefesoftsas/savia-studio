import { Hono } from "hono";
import { MESSAGE_MATCHER_IS_ALREADY_BUILT } from "hono/router";
import { describe, expect, it } from "vitest";
import { createStudioApp } from "../src/index";

describe("Studio route matching", () => {
  for (const scoped of [false, true]) {
    it(`keeps the default Hono match order and parameters for ${scoped ? "restricted" : "admin"} requests`, () => {
      const app = createStudioApp("tenant:101", {
        principalId: "reader",
        seedObjects: [],
        accessPolicy: scoped
          ? {
              scope: "tenant:101",
              principalId: "reader",
              grants: [],
              revision: 1,
            }
          : undefined,
      });
      // Replay this build's exact registrations, including optional hosted
      // modules, into Hono's default matcher. Neither router runs handlers.
      const reference = new Hono().router;
      const probes = new Map<string, Set<string>>();
      function probe(method: string, path: string) {
        const cases = probes.get(method) ?? new Set<string>();
        cases.add(path);
        probes.set(method, cases);
      }
      for (const route of app.routes) {
        reference.add(route.method, route.path, [route.handler, route]);
        const method = route.method === "ALL" ? "GET" : route.method;
        const path = route.path
          .replace(/:([A-Za-z0-9_]+)\??/g, (_, key) => "value-" + key)
          .replace(/\*/g, "extra/path");
        probe(method, path);
        probe(method, path + "/");
        probe("OPTIONS", path);
      }
      probe("GET", "/api/objects");
      probe("GET", "/api/records/notes/note%2F1");
      probe("POST", "/api/extensions/custom.tasks/actions/action-1");
      probe("GET", "/api/plugin-store/custom.tasks/entry");
      probe("GET", "/api/unknown-page");
      probe("GET", "/outside-studio");
      for (const [method, paths] of probes) {
        for (const path of paths) {
          expect(app.router.match(method, path), method + " " + path).toEqual(
            reference.match(method, path),
          );
        }
      }
      expect(() => app.get("/late", (c) => c.text("late"))).toThrow(
        MESSAGE_MATCHER_IS_ALREADY_BUILT,
      );
    });
  }
});
