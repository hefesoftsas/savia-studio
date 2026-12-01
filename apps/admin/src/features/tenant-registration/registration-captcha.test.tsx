import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StoreContextProvider, memoryStore } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { RegistrationCaptcha } from "./registration-captcha";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("clears the old proof when changing the verification widget language", async () => {
  const renderWidget = vi
    .fn<NonNullable<Window["turnstile"]>["render"]>()
    .mockReturnValueOnce("old-widget")
    .mockReturnValueOnce("new-widget");
  const remove = vi.fn();
  vi.stubGlobal("turnstile", { render: renderWidget, remove, reset: vi.fn() });
  const store = memoryStore({ locale: "en" });
  const onToken = vi.fn();
  const onError = vi.fn();
  render(
    <StoreContextProvider value={store}>
      <AppLocaleProvider>
        <RegistrationCaptcha
          provider="turnstile"
          tenantId={4}
          siteKey="test-site"
          onToken={onToken}
          onError={onError}
        />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
  const oldCallback = renderWidget.mock.calls[0]![1].callback as (
    token: string,
  ) => void;
  act(() => oldCallback("previous-proof"));
  expect(onToken).toHaveBeenLastCalledWith("previous-proof");

  act(() => store.setItem("locale", "es"));
  await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(2));
  expect(remove).toHaveBeenCalledWith("old-widget");
  expect(onToken).toHaveBeenLastCalledWith("");
  act(() => oldCallback("late-proof"));
  expect(onToken).toHaveBeenLastCalledWith("");

  const newCallback = renderWidget.mock.calls[1]![1].callback as (
    token: string,
  ) => void;
  act(() => newCallback("current-proof"));
  expect(onToken).toHaveBeenLastCalledWith("current-proof");

  const currentWidget = renderWidget.mock.calls[1]![1];
  act(() => (currentWidget["expired-callback"] as () => void)());
  expect(onToken).toHaveBeenLastCalledWith("");
  expect(onError).toHaveBeenLastCalledWith("expired");

  act(() => (currentWidget["timeout-callback"] as () => void)());
  expect(onError).toHaveBeenCalledTimes(2);
  expect(onError).toHaveBeenLastCalledWith("expired");
});

it("reports expired ALTCHA verification and clears its proof", async () => {
  if (!customElements.get("altcha-widget"))
    customElements.define("altcha-widget", class extends HTMLElement {});
  const onToken = vi.fn();
  const onError = vi.fn();
  const { container } = render(
    <RegistrationCaptcha
      provider="altcha"
      tenantId={4}
      onToken={onToken}
      onError={onError}
    />,
  );
  const widget = await waitFor(() => {
    const element = container.querySelector("altcha-widget");
    expect(element).not.toBeNull();
    return element!;
  });
  act(() =>
    widget.dispatchEvent(
      new CustomEvent("verified", { detail: { payload: "proof" } }),
    ),
  );
  expect(onToken).toHaveBeenLastCalledWith("proof");

  act(() =>
    widget.dispatchEvent(
      new CustomEvent("statechange", { detail: { state: "expired" } }),
    ),
  );
  expect(onToken).toHaveBeenLastCalledWith("");
  expect(onError).toHaveBeenCalledExactlyOnceWith("expired");
});
