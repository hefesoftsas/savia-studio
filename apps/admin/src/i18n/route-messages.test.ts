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
