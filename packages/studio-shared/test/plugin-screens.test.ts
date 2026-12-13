import { expect, it } from "vitest";
import {
  parseStudioPluginPath,
  pluginScreenKey,
  sidebarPageItemPattern,
  studioPluginHref,
} from "../src/plugin-screens";

it("builds a tenant-scoped Studio URL for a nested plugin path", () => {
  const page = { pluginId: "custom.invoices", path: "reports/monthly" };
  const href = new URL(studioPluginHref(14, page), "http://localhost");
  expect(href.searchParams.get("tenantId")).toBe("14");
  expect(parseStudioPluginPath(href.pathname)).toEqual(page);
  expect(parseStudioPluginPath(`${href.pathname}/`)).toBeNull();
  expect(
    parseStudioPluginPath("/studio/plugins/custom.invoices/%2F"),
  ).toBeNull();
});

it("keeps named sidebar entries distinct from collection names and other plugins", () => {
  const billing = pluginScreenKey("custom.billing", "overview");
  const support = pluginScreenKey("custom.support", "overview");
  expect(billing).not.toBe(support);
  expect(sidebarPageItemPattern.test(`page:14:${billing}`)).toBe(true);
  expect(sidebarPageItemPattern.test("page:14:overview")).toBe(true);
  expect(sidebarPageItemPattern.test(`page:14:${billing}:extra`)).toBe(false);
});
