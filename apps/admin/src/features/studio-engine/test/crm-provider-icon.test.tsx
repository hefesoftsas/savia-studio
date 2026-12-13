// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CrmProviderIcon, crmProviderLabel } from "../crm-provider";

const load = vi.hoisted(() => vi.fn());
vi.mock("../crm-provider-logo", () => {
  load();
  return {
    default: ({ provider }: { provider: string }) => (
      <svg data-testid={provider} />
    ),
  };
});

afterEach(cleanup);

it("keeps CRM labels independent from the logos and loads the current provider on demand", async () => {
  expect(crmProviderLabel("hubspot")).toBe("HubSpot");
  expect(load).not.toHaveBeenCalled();
  const { container, rerender } = render(
    <CrmProviderIcon provider="hubspot" className="size-4" />,
  );
  expect(
    container
      .querySelector('svg[aria-hidden="true"]')
      ?.classList.contains("size-4"),
  ).toBe(true);
  await screen.findByTestId("hubspot");
  rerender(<CrmProviderIcon provider="zoho" />);
  expect(screen.getByTestId("zoho")).toBeTruthy();
  expect(load).toHaveBeenCalledOnce();
});
