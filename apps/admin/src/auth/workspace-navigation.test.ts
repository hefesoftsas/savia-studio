import { describe, expect, it } from "vitest";
import {
  callbackWorkspaceOrigin,
  workspaceRedirectUrl,
} from "./workspace-navigation";

describe("workspace navigation", () => {
  const callback = new URL(
    "https://savia-preview.hefesoft.com/auth/callback?code=private",
  );
  const member = new URL(
    "https://north.savia-preview.hefesoft.com/#/studio?tenantId=12",
  );
  const expectedHost = "south.savia-preview.hefesoft.com";

  it("accepts a canonical callback only inside its deployment", () => {
    expect(callbackWorkspaceOrigin(callback, "https://" + expectedHost)).toBe(
      "https://" + expectedHost,
    );
    expect(callbackWorkspaceOrigin(callback, callback.origin)).toBe(
      callback.origin,
    );
    expect(
      callbackWorkspaceOrigin(
        new URL("https://portal.example.test:8443/auth/callback"),
        "https://north.portal.example.test:8443",
      ),
    ).toBe("https://north.portal.example.test:8443");
  });

  it.each([
    "https://south.savia.hefesoft.com",
    "https://savia-preview.hefesoft.com.attacker.invalid",
    "https://user:pass@south.savia-preview.hefesoft.com",
    "https://south.savia-preview.hefesoft.com:8443",
    "https://south.savia-preview.hefesoft.com/path",
    "https://south.savia-preview.hefesoft.com#fragment",
    "http://south.savia-preview.hefesoft.com",
    "https://admin.savia-preview.hefesoft.com",
    "https://deep.south.savia-preview.hefesoft.com",
    "//south.savia-preview.hefesoft.com",
    "javascript:alert(1)",
  ])("rejects a callback destination of %s", (destination) => {
    expect(callbackWorkspaceOrigin(callback, destination)).toBeUndefined();
  });

  it("discards paths, query parameters and fragments from another workspace", () => {
    expect(workspaceRedirectUrl(member, { expectedHost })).toBe(
      "https://" + expectedHost + "/#/my-day",
    );
    expect(workspaceRedirectUrl(callback, { expectedHost })).toBe(
      "https://" + expectedHost + "/#/my-day",
    );
  });

  it("keeps the users page on return from impersonation", () => {
    expect(
      workspaceRedirectUrl(
        new URL("https://north.portal.example.test:8443/#/users"),
        {
          expectedHost: "portal.example.test",
          canonicalHost: "portal.example.test",
        },
      ),
    ).toBe("https://portal.example.test:8443/#/users");
  });

  it.each([
    undefined,
    member.hostname,
    "south.savia.hefesoft.com",
    "attacker.invalid",
    "https://" + expectedHost,
    expectedHost + "/path",
    expectedHost + ":123",
    "admin.savia-preview.hefesoft.com",
    "deep." + expectedHost,
  ])("ignores invalid or redundant workspace hints for %s", (host) => {
    expect(
      workspaceRedirectUrl(member, {
        expectedHost: host,
        canonicalHost: "attacker.invalid",
      }),
    ).toBeUndefined();
  });

  it("does not create dedicated domains for local or branch hosts", () => {
    for (const host of [
      "localhost",
      "127.0.0.1",
      "savia-branch.account.workers.dev",
    ]) {
      expect(
        workspaceRedirectUrl(new URL("https://" + host), {
          expectedHost: "north." + host,
          canonicalHost: host,
        }),
      ).toBeUndefined();
    }
  });
});
