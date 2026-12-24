import { describe, expect, it, vi } from "vitest";
import { renderOAuthSurface } from "../src/login-ui";
import { oauthPageResponse } from "../src/oauth-pages";

const managed = [
  "sign-in",
  "sso-discover",
  "request-password-reset",
  "send-verification-email",
  "verify-totp",
  "verify-backup-code",
  "enable-totp",
  "verify-enrollment",
  "consent",
];

describe("OAuth form readiness", () => {
  it("blocks native submission while the authentication script is loading", () => {
    const pages = [
      renderOAuthSurface("login", { tenantSlug: "team", emailAvailable: true }),
      renderOAuthSurface("enroll"),
      renderOAuthSurface("consent"),
    ];
    const forms = pages.flatMap((html) => [
      ...html.matchAll(
        /<form\b[^>]*data-oauth-form="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g,
      ),
    ]);
    expect(forms.map(([, kind]) => kind).sort()).toEqual([...managed].sort());
    for (const [, kind, content] of forms) {
      const submits = content.match(/<button\b[^>]*type="submit"[^>]*>/g);
      expect(submits, kind).toHaveLength(1);
      expect(submits?.[0], kind).toContain('disabled=""');
    }
  });

  it.each(["microsoft-verification", "chatgpt-verification"] as const)(
    "keeps native %s submissions available without JavaScript",
    (screen) => {
      const html = renderOAuthSurface(screen, {
        verification: { id: "intent", email: "member@example.test" },
      });
      const button = html.match(/<button\b[^>]*type="submit"[^>]*>/)?.[0];
      expect(button).toBeDefined();
      expect(button).not.toMatch(/\sdisabled(?:[\s=>])/);
    },
  );

  it("binds each submit listener before enabling the form, even while the animation is pending", async () => {
    const page = (path: string) =>
      oauthPageResponse(
        new Request("https://example.test/api/auth/" + path),
      )!.text();
    const html = await page("login");
    expect(html).toContain('src="/login/lottie-light.min.js" async');
    const animationScript = { addEventListener: vi.fn() };
    const forms = managed.map((oauthForm) => {
      const button = { disabled: true };
      return {
        dataset: { oauthForm },
        button,
        querySelector: (selector: string) =>
          selector === 'button[type="submit"]' ? button : null,
        addEventListener: vi.fn((event: string) => {
          expect(event).toBe("submit");
          expect(button.disabled, oauthForm).toBe(true);
        }),
      };
    });
    const document = {
      querySelector: (selector: string) => {
        if (selector === "[data-oauth-login-animation]") return {};
        if (selector === "[data-oauth-animation-script]")
          return animationScript;
        return null;
      },
      querySelectorAll: (selector: string) =>
        selector === "[data-oauth-form]" ? forms : [],
    };
    new Function("document", "window", await page("oauth-ui.js"))(document, {
      location: { search: "" },
    });
    for (const form of forms) {
      expect(form.addEventListener).toHaveBeenCalledOnce();
      expect(form.button.disabled).toBe(false);
    }
    expect(animationScript.addEventListener).toHaveBeenCalledWith(
      "load",
      expect.any(Function),
      { once: true },
    );
  });
});
