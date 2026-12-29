import { expect, it } from "vitest";
import { createAppI18nProvider } from "@/lib/i18nProvider";
import { appLocales } from "./app-locale";
import { routePhrase } from "./route-messages";

it("loads administration copy on demand for existing and new providers", async () => {
  const key = "savia.users.tenantUsers";
  const spanish = createAppI18nProvider("es");
  const english = createAppI18nProvider("en");
  expect(spanish.translate("savia.account.myAccount")).toBe("Mi cuenta");
  expect(english.translate("savia.account.language")).toBe("Language");
  expect(spanish.translate(key, { _: "fallback" })).toBe("fallback");

  const { administrationMessagesByLocale } =
    await import("./locales/administration");
  expect(spanish.translate(key, { id: 7, _: "fallback" })).toBe(
    "Usuarios del tenant #7",
  );
  expect(english.translate(key, { id: 9 })).toBe("Users for tenant #9");
  await spanish.changeLocale("pt");
  expect(spanish.translate(key, { id: 8 })).toBe("Usuários do tenant #8");
  expect(english.translate(key, { id: 9 })).toBe("Users for tenant #9");
  expect(
    createAppI18nProvider("en").translate("savia.account.profile.avatarAlt", {
      name: "Ada",
    }),
  ).toBe("Profile picture of Ada");
  expect(spanish.translate("savia.users.unknown", { _: "fallback" })).toBe(
    "fallback",
  );

  function keys(group: object, prefix = "savia"): string[] {
    return Object.entries(group)
      .flatMap(([name, value]) => {
        const key = prefix + "." + name;
        return typeof value === "string" ? [key] : keys(value, key);
      })
      .sort();
  }
  const expected = keys(administrationMessagesByLocale.en);
  for (const locale of appLocales) {
    expect(keys(administrationMessagesByLocale[locale])).toEqual(expected);
    for (const key of expected) {
      const phrase = routePhrase(locale, key);
      expect(phrase?.trim(), key).toBeTruthy();
      const tokens = (text?: string) =>
        (text?.match(/%\{[^}]+\}/g) ?? []).sort();
      expect(tokens(phrase), key).toEqual(tokens(routePhrase("en", key)));
    }
  }
});

it("loads password and cookie settings copy with its own route in all locales", async () => {
  const provider = createAppI18nProvider("es");
  const password = "savia.passwordReset.newPassword";
  const cookies = "savia.consent.categoryAnalytics";
  expect(provider.translate(password, { _: "missing" })).toBe("missing");
  expect(provider.translate(cookies, { _: "missing" })).toBe("missing");
  expect(provider.translate("savia.consent.title")).toBe("Usamos cookies");

  await import("./locales/password-reset");
  expect(provider.translate(password)).toBe("Nueva contraseña");
  expect(provider.translate(cookies, { _: "missing" })).toBe("missing");
  await import("./locales/cookie-preferences");
  expect(provider.translate(cookies)).toBe("Cookies analíticas");
  await provider.changeLocale("pt");
  expect(provider.translate(password)).toBe("Nova senha");
  expect(provider.translate(cookies)).toBe("Cookies de análise");
  const english = createAppI18nProvider("en");
  expect(english.translate(password)).toBe("New password");
  expect(english.translate(cookies)).toBe("Analytics cookies");
});

it("keeps the bell usable before the notification inbox loads", async () => {
  const provider = createAppI18nProvider("es");
  const key = "savia.notificationInbox.adminTitle";
  expect(provider.translate("savia.notificationInbox.title")).toBe(
    "Notificaciones",
  );
  expect(provider.translate(key, { _: "missing" })).toBe("missing");
  await import("./locales/notification-inbox");
  expect(provider.translate(key)).toBe("Enviar mensaje de administración");
  await provider.changeLocale("pt");
  expect(provider.translate(key)).toBe("Enviar mensagem administrativa");
  expect(createAppI18nProvider("en").translate(key)).toBe(
    "Send administrator message",
  );
});

it("keeps the install banner available and registers preferences and install instructions on demand", async () => {
  const provider = createAppI18nProvider("es");
  const palette = "savia.appearance.paletteCurrent";
  const dialog = "savia.pwa.dialogTitle";
  expect(provider.translate("savia.pwa.installAppShort")).toBe("Instalar app");
  expect(routePhrase("es", palette)).toBeUndefined();
  expect(routePhrase("es", dialog)).toBeUndefined();
  await import("@/components/admin/appearance-panel");
  expect(provider.translate(palette, { name: "Mar" })).toBe(
    "Paleta actual: Mar",
  );
  expect(routePhrase("es", dialog)).toBeUndefined();
  await import("@/pwa/pwa-install-dialog");
  expect(provider.translate(dialog)).toBe("Instalar Savia en tu dispositivo");
  await provider.changeLocale("pt");
  expect(provider.translate("savia.appearance.title")).toBe("Aparência");
  expect(provider.translate(dialog)).toBe(
    "Instalar o Savia no seu dispositivo",
  );
  const english = createAppI18nProvider("en");
  expect(english.translate(palette, { name: "Sea" })).toBe(
    "Current palette: Sea",
  );
  expect(english.translate("savia.pwa.gotIt")).toBe("Got it");
});
