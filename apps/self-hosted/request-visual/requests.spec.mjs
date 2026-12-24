import { test, expect } from "@playwright/test";
const flow = {
  id: "consulta",
  name: "Consultar pedidos",
  folderPath: "Pedidos",
  description: "",
  versions: [],
  input: { codigo: "PED-205" },
  variables: [],
  steps: [
    {
      id: "pedido",
      name: "Consultar pedidos",
      method: "GET",
      url: "https://example.invalid/pedidos/{{codigo}}",
      bodyType: "none",
      headers: {},
      pre: "",
      post: "",
      body: "",
    },
  ],
};
const tenant = {
  id: "tenant:101",
  label: "Savia Demo",
  tenantId: 101,
  kind: "tenant",
  apiBasePath: "/v1/studio/101",
};
function fixture(path) {
  if (path.endsWith("/notifications/count")) return { data: { count: 0 } };
  if (path.endsWith("/api/flows")) return [flow];
  if (path.endsWith("/api/flows/consulta")) return flow;
  if (path.endsWith("/api/folders")) return ["Pedidos"];
  if (path.includes("/workspace/")) return { value: null };
  if (
    path.startsWith("/v1/savia-request/api/") &&
    !path.endsWith("/access-options")
  )
    return [];

  if (path.endsWith("access-options")) return { employees: [], roles: [] };
  if (path.endsWith("sidebar-navigation"))
    return {
      data: {
        version: 2,
        presetVersion: 2,
        blocks: Object.entries({
          operation: ["my-day", "studio"],
          productivity: [
            "plugin-studio",
            "savia-flows",
            "integrations",
            "virtual-employees",
            "provider-credentials",
            "domain-sources",
            "domain-operations",
          ],
          administration: ["users", "access-control", "tenant-branding"],
          management: ["tenants"],
        }).map(([id, items]) => ({
          kind: "builtin",
          id,
          items,
          collapsed: false,
        })),
      },
    };
  if (path.endsWith("bundle/status"))
    return { currentVersion: 1, installedVersion: 1, updateAvailable: false };
  if (path.endsWith("/appearance")) return { data: null };

  if (path.endsWith("/refresh"))
    return {
      access_token: "fixture-local",
      token_type: "Bearer",
      expires_in: 3600,
      scope: "openid savia.api.read savia.api.write",
    };
  if (path.endsWith("/identity/me"))
    return {
      data: {
        id: "demo",
        attributes: {
          displayName: "Andrea Demo",
          email: "demo@example.test",
          globalRoles: [],
        },
        relationships: {
          memberships: [
            {
              role: "tenant_admin",
              attributes: { isActive: true },
              relationships: { tenant: { id: 101 } },
            },
          ],
        },
      },
    };
  if (path.endsWith("get-session"))
    return { user: { id: "demo", name: "Andrea Demo", image: null } };
  if (path.endsWith("tenant-workspaces")) return { data: [tenant] };
  return { data: [] };
}

for (const width of [390, 820, 1024, 1440])
  test.describe("Requests " + width, () => {
    const tablet = width === 820 || width === 1024;
    const touch = width === 390 || width === 820;
    test.use({
      viewport: {
        width,
        height: width === 390 ? 844 : width === 1024 ? 768 : 1000,
      },
      hasTouch: touch,
    });
    test("toolbar, keyboard navigation and local diagnostics", async ({
      page,
      baseURL,
    }) => {
      const errors = [];
      const scenarios = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.routeWebSocket("**/*", (socket) => {
        /* Keep realtime traffic in the test process. */
      });
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== baseURL) return route.abort();
        if (
          url.pathname.endsWith("/flows/consulta/runs") &&
          route.request().method() === "POST"
        ) {
          const payload = route.request().postDataJSON();
          scenarios.push(payload);
          const status = payload.scenario?.status;
          const failed = status === "timeout" || status >= 400;
          return route.fulfill({
            json: {
              status: failed ? "failed" : "success",
              steps: [
                {
                  stepId: "pedido",
                  scenarioApplied: true,
                  httpStatus: typeof status === "number" ? status : 200,
                  durationMs: 12,
                },
              ],
            },
          });
        }
        if (/^\/(v1|api|auth)\//.test(url.pathname))
          return route.fulfill({ json: fixture(url.pathname) });
        return route.continue();
      });
      await page.goto("/#/savia-request?tenantId=101&flow=consulta&step=0", {
        waitUntil: "domcontentloaded",
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      await expect(button("Ejecutar simulación")).toBeVisible();
      for (const name of ["Solo esenciales", "Ahora no"])
        if (await button(name).first().isVisible())
          await button(name).first().click();
      const toolbar = page
        .locator("header")
        .filter({ has: button("Más acciones del flow") })
        .last();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const more = button("Más acciones del flow");
      if (width === 390 || tablet) {
        const title = toolbar.getByRole("textbox", { name: "Nombre del flow" });
        await expect(title).toBeVisible();
        expect((await title.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          (dark) => document.documentElement.classList.toggle("dark", dark),
          theme === "dark",
        );
        if (tablet) {
          await expect(page.locator(".workspace-tablet-rail")).toBeVisible();
          const bar = await toolbar.boundingBox();
          expect(bar.x).toBeGreaterThanOrEqual(100);
          expect(bar.x + bar.width).toBeLessThanOrEqual(width + 1);
          for (const control of [
            more,
            button("Ejecutar simulación"),
            page.getByLabel("Modo de ejecución"),
          ]) {
            const box = await control.boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          }
        } else {
          await expect(toolbar).toHaveScreenshot(
            "toolbar-" + width + "-" + theme + ".png",
          );
        }
        expect(
          await page.evaluate(() =>
            Math.max(
              document.documentElement.scrollWidth - innerWidth,
              ...Array.from(
                document.querySelectorAll("main"),
                (el) => el.scrollWidth - el.clientWidth,
              ),
            ),
          ),
        ).toBeLessThanOrEqual(1);
        if (touch) await more.tap();
        else await more.press("Enter");
        await expect(
          page.getByRole("menuitem", { name: "Duplicar" }),
        ).toBeVisible();
        const menu = page.getByRole("menu");
        if (tablet) {
          const bounds = await menu.boundingBox();
          expect(bounds.x).toBeGreaterThanOrEqual(0);
          expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
          expect(bounds.y + bounds.height).toBeLessThanOrEqual(
            page.viewportSize().height + 1,
          );
          const items = await menu
            .getByRole("menuitem")
            .evaluateAll((elements) =>
              elements.map((item) => item.offsetHeight),
            );
          expect(Math.min(...items)).toBeGreaterThanOrEqual(44);
        } else {
          await expect(menu).toHaveScreenshot(
            "actions-" + width + "-" + theme + ".png",
          );
        }
        const contrast = await menu.evaluate((el) => {
          const ctx = document.createElement("canvas").getContext("2d");
          const luminance = (color) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).map(
              (channel) => {
                const x = channel / 255;
                return x <= 0.04045
                  ? x / 12.92
                  : Math.pow((x + 0.055) / 1.055, 2.4);
              },
            );
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          return [...el.querySelectorAll('[role="menuitem"]')].map((item) => {
            const style = getComputedStyle(item);
            const fg = luminance(style.color),
              bg = luminance(
                style.backgroundColor === "rgba(0, 0, 0, 0)"
                  ? getComputedStyle(el).backgroundColor
                  : style.backgroundColor,
              );
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          });
        });
        expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
        await page.keyboard.press("Escape");
        await expect(more).toBeFocused();
        await more.blur();
      }
      await page.getByLabel("Modo de ejecución").selectOption("live");
      await expect(button("Ejecutar real")).toBeDisabled();
      await page.getByRole("tab", { name: "Historial" }).click();
      await button("Editar paso 1").click();
      await expect(page.getByRole("tab", { name: /Pasos/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await page.getByLabel("Modo de ejecución").selectOption("mock");
      await expect(button("Ejecutar simulación")).toBeEnabled();
      const tab = (name) => page.getByRole("tab", { name, exact: true });
      await tab("Ejecutar").click();
      await page.getByLabel("Modo de ejecución").selectOption("live");
      await page
        .getByText(/Programación y workflows/)
        .first()
        .click();
      await expect(button("Programar envíos reales")).toBeDisabled();
      await page.getByLabel("Modo de ejecución").selectOption("mock");
      await page.getByText("Laboratorio de API", { exact: true }).click();
      await button("Ejecutar 8 pruebas").click();
      await expect(page.getByText("8 de 8 pruebas correctas")).toBeVisible();
      expect(scenarios).toHaveLength(8);
      for (const payload of scenarios)
        expect(payload).toMatchObject({
          mode: "mock",
          environment: "test",
          debugThrough: 1,
        });
      await button("Limpiar resultados").click();
      await expect(page.getByText("8 de 8 pruebas correctas")).toHaveCount(0);
      await tab("Colección").click();
      await page
        .getByRole("checkbox", { name: "Consultar pedidos", exact: true })
        .check();
      await page
        .getByLabel("Dataset de prueba", { exact: true })
        .setInputFiles({
          name: "invalid.json",
          mimeType: "application/json",
          buffer: Buffer.from("{"),
        });
      await expect(button("Quitar dataset")).toBeVisible();
      await expect(button("Simular lote (1)")).toBeDisabled();
      await button("Quitar dataset").click();
      await expect(button("Simular lote (1)")).toBeEnabled();
      expect(scenarios).toHaveLength(8);
      await button("Ejemplo de mapeo de dependencias").click();
      await expect(page.getByRole("tooltip")).toContainText("targetInput");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await button("Ayuda del dataset").click();
      await expect(page.getByRole("tooltip")).toContainText("500 filas");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      const chooser = page.waitForEvent("filechooser");
      await button("Cargar dataset").click();
      await (
        await chooser
      ).setFiles({
        name: "pedidos.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify([
            ...Array(5).fill({ codigo: "PED-100" }),
            { otra: "PED-200" },
          ]),
        ),
      });
      await expect(
        page.getByRole("columnheader", { name: "otra" }),
      ).toBeVisible();
      await expect(button("Cambiar dataset")).toBeVisible();
      await button("Filas siguientes").click();
      await expect(
        page.getByText("Fila 6 de 6", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("PED-200", { exact: true })).toBeVisible();
      await expect(button("Filas siguientes")).toBeDisabled();
      await expect(page.getByText("Sin cambio", { exact: true })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await button("Filas anteriores").click();
      await expect(button("Filas anteriores")).toBeDisabled();
      await button("Quitar dataset").click();
      await expect(button("Simular lote (1)")).toBeEnabled();
      expect(errors).toEqual([]);
    });
  });
