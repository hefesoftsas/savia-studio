import { expect, test } from "@playwright/test";

test.use({ isMobile: true, hasTouch: true });

for (const [width, height] of [
  [384, 718],
  [320, 568],
]) {
  test(`sign-in and MFA fit the first mobile viewport at ${width}×${height}`, async ({
    page,
  }) => {
    for (const [url, form, label] of [
      ["/api/auth/login", "sign-in", "Continuar"],
      ["/api/auth/login?mode=sso-mfa", "verify-totp", "Verificar código"],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(url);
      const panel = page.locator(`[data-oauth-form="${form}"]`);
      const submit = panel.getByRole("button", { name: label, exact: true });
      await expect(submit).toBeEnabled();
      await expect(page.locator(".savia-brand-logo")).toBeInViewport({
        ratio: 1,
      });
      await expect(page.locator(".oauth-aside")).toBeHidden();
      await expect(submit).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => scrollY)).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight),
      ).toBeLessThanOrEqual(height);
      if (form === "verify-totp") {
        await expect(page.locator(".oauth-recovery summary")).toBeInViewport({
          ratio: 1,
        });
      }

      // Model the smaller layout viewport when Android raises its keyboard.
      // Do not click or fill first, as Playwright would scroll the form into view.
      await page.setViewportSize({ width, height: 350 });
      await expect(panel.locator("input").last()).toBeInViewport({ ratio: 1 });
      await expect(submit).toBeInViewport({ ratio: 1 });
    }
  });
}
