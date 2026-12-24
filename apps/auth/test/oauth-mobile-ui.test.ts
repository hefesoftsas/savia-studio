import { describe, expect, it } from "vitest";
import { oauthPageResponse } from "../src/oauth-pages";
import { renderOAuthSurface } from "../src/login-ui";

describe("phone account surfaces", () => {
  it("serves a safe-area viewport and responsive account styles", async () => {
    const login = await oauthPageResponse(
      new Request("https://example.test/api/auth/login"),
      { emailAvailable: true },
    )!.text();
    const css = await oauthPageResponse(
      new Request("https://example.test/api/auth/oauth-ui.css"),
    )!.text();
    expect(login).toContain(
      "width=device-width, initial-scale=1, viewport-fit=cover",
    );
    expect(css).toContain("@media (max-width: 600px)");
    expect(css).toContain("@media (max-width: 1199px), (pointer: coarse)");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(css).toContain(
      '[data-slot="input"] { font-size: 1rem; height: 3rem;',
    );
    expect(css).toContain(
      ".oauth-password-toggle { height: 44px; width: 44px;",
    );
  });

  it("preserves recovery and password controls on the mobile surfaces", () => {
    const login = renderOAuthSurface("login", {
      emailAvailable: true,
      tenantSlug: "example",
    });
    const recovery = renderOAuthSurface("login", {
      emailAvailable: true,
      initialPanel: "forgot",
    });
    expect(login).toContain('autoComplete="current-password"');
    expect(login).toContain('aria-controls="password"');
    expect(login).toContain('data-oauth-show="forgot"');
    expect(login).toContain("Usar mi cuenta de trabajo");
    expect(recovery).toContain('data-oauth-form="request-password-reset"');
    expect(recovery).toContain('data-oauth-show="login"');
  });
});
