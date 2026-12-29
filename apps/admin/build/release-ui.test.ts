import { expect, it } from "vitest";
import { dataOnlyReleaseUi } from "./emit-release-ui";
import type { releaseUi } from "../src/features/release-ui";

const ui: typeof releaseUi = {
  extensionScreens: [],
  extensionWidgets: [],
  extensionResultRenderers: [],
  objectLabels: [
    { name: "contacts", label: "Contactos", labels: { en: "Contacts" } },
  ],
};

it("keeps labels without pulling server-side release contributions into navigation", () => {
  const catalog = { ...ui, connectorActions: [{ id: "server-only" }] };
  expect(dataOnlyReleaseUi(catalog)).toEqual(ui);
});

it.each([
  "extensionScreens",
  "extensionWidgets",
  "extensionResultRenderers",
] as const)("keeps the source module when a release bundles %s", (key) => {
  const catalog = { ...ui, [key]: [{ render() {} }] };
  expect(dataOnlyReleaseUi(catalog)).toBeNull();
});
