import { I18nContextProvider } from "ra-core";
import {
  act,
  cleanup,
  fireEvent,
  render as renderUi,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QuoteLinkManager } from "./quote-link-manager";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T13:00:00.000Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const row = {
  id: "quote-link-1",
  quoteId: "quote-42",
  url: "https://savia.example/public/quotes/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  createdAt: "2026-10-01T12:00:00.000Z",
  expiresAt: "2026-10-08T12:00:00.000Z",
  revokedAt: null,
};

it("lists, opens, copies, and marks a quote link revoked only after the API acknowledges it", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...row, revokedAt: "2026-10-07T12:00:00.000Z" }],
      }),
    );
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  render(<QuoteLinkManager tenantId={7} request={request} />);

  fireEvent.click(screen.getByText("Shared quote results"));
  expect(
    await screen.findByRole("link", { name: /open quote link/i }),
  ).toHaveAttribute("href", row.url);
  expect(screen.getByText(/expires/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /copy quote link/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(row.url));
  fireEvent.click(screen.getByRole("button", { name: /revoke link/i }));

  expect((await screen.findAllByText("Revoked")).length).toBeGreaterThanOrEqual(
    1,
  );
  await waitFor(() =>
    expect(request.mock.calls).toEqual([
      ["/api/tenants/7/quote-links", { signal: expect.any(AbortSignal) }],
      ["/api/tenants/7/quote-links/quote-link-1", { method: "DELETE" }],
      ["/api/tenants/7/quote-links", { signal: expect.any(AbortSignal) }],
    ]),
  );
});

it("does not mark a quote link revoked when the delete request fails", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(new Response("{}", { status: 500 }));
  render(<QuoteLinkManager tenantId={7} request={request} />);
  fireEvent.click(screen.getByText("Shared quote results"));
  expect(
    await screen.findByRole("button", { name: /revoke link/i }),
  ).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: /revoke link/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /revocation could not be confirmed/i,
  );
  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /revoke link/i })).toBeEnabled();
  expect(request).toHaveBeenCalledTimes(2);
});

it("keeps the confirmed revocation visible and offers a retry when refreshing fails", async () => {
  let finishRefresh!: (response: Response) => void;
  const refresh = new Promise<Response>((resolve) => {
    finishRefresh = resolve;
  });
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockReturnValueOnce(refresh)
    .mockResolvedValueOnce(Response.json({ items: [row] }));
  render(<QuoteLinkManager tenantId={7} request={request} />);

  fireEvent.click(screen.getByText("Shared quote results"));
  fireEvent.click(await screen.findByRole("button", { name: "Revoke link" }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  expect(screen.getByRole("button", { name: "Revoke link" })).toBeDisabled();
  expect(screen.getByText(row.url)).toBeVisible();

  await act(async () => finishRefresh(new Response(null, { status: 503 })));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Quote links could not be loaded.",
  );
  expect(screen.getByText(row.url)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(request).toHaveBeenCalledTimes(4);
  expect(screen.getByRole("button", { name: "Revoke link" })).toBeDisabled();
});

it.each([401, 403, 404])(
  "discards previously loaded quote links when a refresh returns %s",
  async (status) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ items: [row] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status }));
    render(<QuoteLinkManager tenantId={7} request={request} />);

    fireEvent.click(screen.getByText("Shared quote results"));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Quote links could not be loaded.",
    );
    expect(screen.queryByText(row.url)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open quote link" })).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  },
);

it("revalidates loaded quote links after the panel is reopened", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...row, revokedAt: "2026-10-07T12:00:00.000Z" }],
      }),
    );
  render(<QuoteLinkManager tenantId={7} request={request} />);
  const summary = screen.getByText("Shared quote results");

  fireEvent.click(summary);
  await screen.findByText("Active");
  fireEvent.click(summary);
  await waitFor(() => expect(summary.closest("details")?.open).toBe(false));
  const details = summary.closest("details")!;
  await act(async () => {
    details.dispatchEvent(new Event("toggle"));
  });
  fireEvent.click(summary);

  expect(await screen.findByText("Revoked")).toBeVisible();
  expect(request).toHaveBeenCalledTimes(2);
});

it("updates quote link expiration without reopening the panel", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-10-07T13:00:00.000Z"));
  const request = vi.fn().mockResolvedValueOnce(
    Response.json({
      items: [{ ...row, expiresAt: "2026-10-07T13:00:01.000Z" }],
    }),
  );
  const { container } = render(
    <QuoteLinkManager tenantId={7} request={request} />,
  );
  await act(async () => {
    const details = container.querySelector("details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  expect(screen.getByText("Active")).toBeVisible();
  expect(screen.getByRole("button", { name: "Revoke link" })).toBeEnabled();

  await act(async () => vi.advanceTimersByTimeAsync(1000));

  expect(screen.getByText("Expired")).toBeVisible();
  expect(screen.getByRole("button", { name: "Revoke link" })).toBeDisabled();
});

it("drops loaded links and ignores a pending refresh when revocation access is denied", async () => {
  let finishRefresh!: (response: Response) => void;
  const refresh = new Promise<Response>((resolve) => {
    finishRefresh = resolve;
  });
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockReturnValueOnce(refresh)
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<QuoteLinkManager tenantId={7} request={request} />);
  const summary = screen.getByText("Shared quote results");

  fireEvent.click(summary);
  await screen.findByText("Active");
  fireEvent.click(summary);
  await act(async () => {
    summary.closest("details")!.dispatchEvent(new Event("toggle"));
  });
  fireEvent.click(summary);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));

  expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => finishRefresh(Response.json({ items: [row] })));
  expect(screen.queryByText(row.url)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy quote link" })).toBeNull();
});

function render(ui: ReactElement) {
  return renderUi(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nContextProvider
        value={{
          translate: (key: string) => key,
          changeLocale: async () => {},
          getLocale: () => "en",
        }}
      >
        {children}
      </I18nContextProvider>
    ),
  });
}

it("does not make an unrecognized URL clickable", async () => {
  const request = vi.fn().mockResolvedValueOnce(
    Response.json({
      items: [{ ...row, url: "https://elsewhere.example/private" }],
    }),
  );
  render(<QuoteLinkManager tenantId={7} request={request} />);
  fireEvent.click(screen.getByText("Shared quote results"));
  expect(await screen.findByText("Active")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /open quote link/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /copy quote link/i }),
  ).not.toBeInTheDocument();
});

it("removes the previous tenant's loaded links before opening a new tenant", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [row] }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  const view = render(<QuoteLinkManager tenantId={7} request={request} />);
  fireEvent.click(screen.getByText("Shared quote results"));
  await screen.findByRole("link", { name: /open quote link/i });
  view.rerender(<QuoteLinkManager tenantId={8} request={request} />);
  expect(
    screen.queryByRole("link", { name: /open quote link/i }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Shared quote results"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("/api/tenants/8/quote-links", {
      signal: expect.any(AbortSignal),
    }),
  );
  expect(
    screen.queryByRole("link", { name: /open quote link/i }),
  ).not.toBeInTheDocument();
});
