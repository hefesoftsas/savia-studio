import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { REQUEST_TIMEOUT_MS } from "@/api/request-timeout";
import { StoreContextProvider, memoryStore, useSetLocale } from "ra-core";
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PublicBookingPage } from "./public-booking-page";
import * as captchaLoader from "../public-forms/public-form-submission";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const token = "public-token-1234567890123456";
const slot = {
  startsAt: "2026-10-05T14:00:00Z",
  endsAt: "2026-10-05T14:30:00Z",
};
const catalog = {
  id: "booking-page-identity",
  title: "Book a visit",
  description: "Choose a time",
  timeZone: "America/Bogota",
  cancellationMinutes: 120,
  horizonDays: 30,
  leadMinutes: 0,
  linkScope: { kind: "professional", professionalId: "pro-1" },
  fixedProfessionalId: "pro-1",
  fixedServiceId: null,
  services: [
    {
      id: "consult",
      name: "Consultation",
      description: "First visit",
      durationMinutes: 30,
      professionalIds: ["pro-1"],
    },
  ],
  professionals: [{ id: "pro-1", name: "Ari Ramirez" }],
};

function mountPage(pageToken = token, children?: ReactNode) {
  return render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        {children}
        <PublicBookingPage token={pageToken} />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
}

function availabilityResponse(availableSlot = slot) {
  return Response.json({
    data: {
      displayTimeZone: "America/Bogota",
      businessTimeZone: "America/Bogota",
      days: [{ date: "2026-10-05", slots: [availableSlot] }],
    },
  });
}

async function chooseAvailability() {
  await screen.findByRole("heading", { name: "Choose a day and time" });
  fireEvent.click(await screen.findByRole("button", { name: "9:00 AM" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

it.each(["expired-callback", "timeout-callback"] as const)(
  "can retry verification after %s while keeping booking details",
  async (event) => {
    const renderWidget = vi
      .fn<NonNullable<Window["turnstile"]>["render"]>()
      .mockReturnValueOnce("first-widget")
      .mockReturnValueOnce("second-widget");
    const remove = vi.fn();
    vi.stubGlobal("turnstile", {
      render: renderWidget,
      remove,
      reset: vi.fn(),
    });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "https://savia.test").pathname;
      if (path.endsWith("/availability")) return availabilityResponse();
      return Response.json({
        data: {
          ...catalog,
          captcha: { captchaProvider: "turnstile", siteKey: "test-site" },
        },
      });
    });
    mountPage();
    await chooseAvailability();
    const name = screen.getByLabelText("Your name");
    const email = screen.getByLabelText("Email");
    fireEvent.change(name, { target: { value: "Casey" } });
    fireEvent.change(email, { target: { value: "casey@example.test" } });
    const submit = screen.getByRole("button", { name: "Book appointment" });
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
    const options = renderWidget.mock.calls[0]![1];
    act(() => (options.callback as (proof: string) => void)("original-proof"));
    expect(submit).toBeEnabled();
    act(() => (options[event] as () => void)());
    expect(submit).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verification expired.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry verification" }));
    expect(name).toHaveValue("Casey");
    expect(email).toHaveValue("casey@example.test");
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(2));
    expect(remove).toHaveBeenCalledWith("first-widget");
    const freshOptions = renderWidget.mock.calls[1]![1];
    act(() =>
      (freshOptions.callback as (proof: string) => void)("fresh-proof"),
    );
    expect(submit).toBeEnabled();
  },
);

it.each(["server error", "incomplete catalog", "invalid time zone"])(
  "retries a public booking link in place after a response with %s",
  async (failure) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    let catalogReads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability")) return availabilityResponse();
        if (++catalogReads === 1) {
          if (failure === "server error")
            return new Response(null, { status: 503 });
          return Response.json({
            data: {
              ...catalog,
              services:
                failure === "incomplete catalog" ? undefined : catalog.services,
              timeZone:
                failure === "invalid time zone"
                  ? "Unavailable/Zone"
                  : catalog.timeZone,
              captcha: { captchaProvider: "disabled" },
            },
          });
        }
        return Response.json({
          data: {
            ...catalog,
            linkScope: undefined,
            fixedProfessionalId: undefined,
            fixedServiceId: undefined,
            horizonDays: undefined,
            leadMinutes: undefined,
            captcha: { captchaProvider: "disabled" },
          },
        });
      }),
    );

    mountPage();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Choose a day and time" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await chooseAvailability();
    expect(screen.getByLabelText("Your name")).toBeVisible();
    expect(catalogReads).toBe(2);
  },
);

it.each([
  {
    missing: "confirmed status",
    response: {
      reservation: { ...slot, status: "pending" },
      managementUrl: "https://savia.test/manage/private-token",
    },
  },
  {
    missing: "management link",
    response: { reservation: { ...slot, status: "confirmed" } },
  },
])(
  "retries an incomplete booking confirmation missing $missing with the same request",
  async ({ response }) => {
    const posts: Array<{ key: string | null; body: string }> = [];
    const managementUrl = "http://localhost:5173/public/bookings/manage/test";
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability")) return availabilityResponse();
        if (path.endsWith("/reservations")) {
          posts.push({
            key: new Headers(init?.headers).get("Idempotency-Key"),
            body: String(init?.body),
          });
          return Response.json({
            data:
              posts.length === 1
                ? response
                : {
                    reservation: { ...slot, status: "confirmed" },
                    managementUrl,
                  },
          });
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      },
    );

    mountPage();
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your booking could not be confirmed. Retry with the same request.",
    );
    expect(screen.getByLabelText("Email")).toHaveValue("casey@example.test");
    expect(
      screen.queryByRole("heading", { name: "Appointment confirmed" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry booking" }));
    expect(
      await screen.findByRole("heading", { name: "Appointment confirmed" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Manage or cancel this appointment" }),
    ).toHaveAttribute("href", managementUrl);
    expect(posts).toHaveLength(2);
    expect(posts[0]?.key).toBeTruthy();
    expect(posts[1]).toEqual(posts[0]);
  },
);

it.each([404, 410])(
  "rechecks booking options when availability reports %s",
  async (status) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    let catalogReads = 0;
    const requestedServices: Array<string | null> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://savia.test");
        if (url.pathname.endsWith("/availability")) {
          const service = url.searchParams.get("serviceId");
          requestedServices.push(service);
          return requestedServices.length === 1 || service === "replacement"
            ? availabilityResponse()
            : new Response(null, { status });
        }
        if (++catalogReads > 1 && status === 410)
          return new Response(null, { status });
        return Response.json({
          data: {
            ...catalog,
            services:
              catalogReads === 1
                ? catalog.services
                : [
                    {
                      ...catalog.services[0],
                      id: "replacement",
                      name: "Updated consultation",
                    },
                  ],
            captcha: { captchaProvider: "disabled" },
          },
        });
      }),
    );

    mountPage();
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

    if (status === 410) {
      expect(
        await screen.findByText(/This booking link is no longer available/),
      ).toBeVisible();
      expect(requestedServices).toEqual(["consult", "consult"]);
    } else {
      expect(await screen.findByText(/Updated consultation/)).toBeVisible();
      await chooseAvailability();
      expect(screen.getByLabelText("Your name")).toHaveValue("Casey");
      expect(requestedServices).toEqual(["consult", "consult", "replacement"]);
    }
    expect(catalogReads).toBe(2);
  },
);

it.each([false, true])("honors Retry-After (stalled: %s)", async (stalled) => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
  const load = vi.fn(async (input: string) => {
    if (input.includes("/availability?")) return availabilityResponse();
    return Response.json({
      data: { ...catalog, captcha: { captchaProvider: "disabled" } },
    });
  });
  const limited = new Response(null, {
    status: 429,
    headers: { "Retry-After": "30" },
  });
  if (stalled) {
    vi.spyOn(limited, "json").mockImplementation(() => new Promise(() => {}));
  }
  load.mockResolvedValueOnce(limited);
  vi.stubGlobal("fetch", load);

  await act(async () => {
    mountPage();
  });
  const elapsed = stalled ? REQUEST_TIMEOUT_MS : 0;
  await act(() => vi.advanceTimersByTimeAsync(elapsed));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Too many booking requests. Try again after",
  );
  const retry = screen.getByRole("button", { name: "Retry" });
  expect(retry).toBeDisabled();
  act(() => vi.advanceTimersByTime(29_999 - elapsed));
  fireEvent.click(retry);
  expect(load).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1));
  expect(retry).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Retry to load booking settings.",
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.click(retry);
  });
  expect(screen.getByRole("button", { name: "9:00 AM" })).toBeEnabled();
  expect(load.mock.calls.map(([path]) => path)).toEqual([
    `/api/public/bookings/${token}`,
    `/api/public/bookings/${token}`,
    expect.stringContaining("/availability?"),
  ]);
});

it.each(["headers", "body"])(
  "retries the booking link after a timeout waiting for %s",
  async (stage) => {
    vi.useFakeTimers();
    const now = new Date("2026-10-03T12:00:00Z");
    vi.setSystemTime(now);
    const stalled = new Promise<never>(() => {});
    const request = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (String(input).includes("/availability?"))
          return availabilityResponse();
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      },
    );
    request.mockImplementationOnce(() =>
      stage === "headers"
        ? stalled
        : Promise.resolve(
            Object.assign(new Response(), { json: () => stalled }),
          ),
    );
    vi.stubGlobal("fetch", request);

    mountPage();
    await act(() => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS));
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(screen.getByRole("alert")).toBeVisible();

    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await chooseAvailability();
    expect(screen.getByLabelText("Your name")).toBeVisible();
    expect(request.mock.calls[1][0]).toBe(request.mock.calls[0][0]);
  },
);

it("does not carry contact details into another public booking link", async () => {
  const nextToken = "another-public-token-1234567890";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://savia.test");
      if (url.pathname.endsWith("/availability")) return availabilityResponse();
      return Response.json({
        data: {
          ...catalog,
          title: url.pathname.endsWith(encodeURIComponent(nextToken))
            ? "Another link"
            : "Original link",
          captcha: { captchaProvider: "disabled" },
        },
      });
    }),
  );

  const page = mountPage();
  await chooseAvailability();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey Example" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });

  page.rerender(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        <PublicBookingPage token={nextToken} />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  await chooseAvailability();

  expect(screen.getByLabelText("Your name")).toHaveValue("");
  expect(screen.getByLabelText("Email")).toHaveValue("");
});

it("starts a personal one-service link at inline availability and never asks for a professional", async () => {
  const requested: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://savia.test");
      requested.push(url);
      if (url.pathname.endsWith("/availability")) return availabilityResponse();
      return Response.json({
        data: { ...catalog, captcha: { captchaProvider: "disabled" } },
      });
    }),
  );
  mountPage();

  expect(
    await screen.findByRole("heading", { name: "Choose a day and time" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Booking with Ari Ramirez")).toBeInTheDocument();
  expect(screen.queryByLabelText("Professional")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  expect(document.querySelector('input[type="date"]')).toBeNull();
  expect(document.querySelectorAll("select")).toHaveLength(1); // Display time zone only.
  expect(
    await screen.findByRole("button", { name: "9:00 AM" }),
  ).toBeInTheDocument();
  expect(
    requested.some(
      (url) => url.searchParams.get("from") && url.searchParams.get("to"),
    ),
  ).toBe(true);
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
});

it("uses an accurately numbered service step for a multi-service personal link", async () => {
  const multiCatalog = {
    ...catalog,
    services: [
      ...catalog.services,
      {
        id: "follow-up",
        name: "Follow-up",
        description: "Review progress and agree on next steps.",
        durationMinutes: 20,
        professionalIds: ["pro-1"],
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://savia.test");
      if (url.pathname.endsWith("/availability")) return availabilityResponse();
      return Response.json({
        data: { ...multiCatalog, captcha: { captchaProvider: "disabled" } },
      });
    }),
  );
  mountPage();

  await screen.findByRole("heading", { name: "Choose your appointment" });
  expect(screen.getByText("1 / 3")).toBeInTheDocument();
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Service");
  expect(
    screen.getByText("Review progress and agree on next steps."),
  ).toBeInTheDocument();
  expect(screen.getByText("Booking with Ari Ramirez")).toBeInTheDocument();
  expect(screen.queryByLabelText("Professional")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: /Follow-up/ }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(
    await screen.findByRole("heading", { name: "Choose a day and time" }),
  ).toBeInTheDocument();
  expect(screen.getByText("2 / 3")).toBeInTheDocument();
});

it.each([false, true])(
  "keeps the request key and confirmation language when retrying equivalent details (edited: %s)",
  async (editDetails) => {
    function SwitchLanguage() {
      const setLocale = useSetLocale();
      return <button onClick={() => setLocale("es")}>Spanish</button>;
    }
    const posts: Array<{ headers: Headers; body: Record<string, unknown> }> =
      [];
    let failFirst = true;
    let returnedOffsetFormat = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "https://savia.test");
        if (url.pathname.endsWith("/availability"))
          return availabilityResponse(
            returnedOffsetFormat
              ? { ...slot, startsAt: slot.startsAt.replace(/Z$/, "+00:00") }
              : slot,
          );
        if (url.pathname.endsWith("/reservations")) {
          posts.push({
            headers: new Headers(init?.headers),
            body: JSON.parse(String(init?.body)),
          });
          if (failFirst) {
            failFirst = false;
            return Response.json(
              { error: { message: "Try again" } },
              { status: 503 },
            );
          }
          return Response.json({
            data: {
              reservation: {
                ...slot,
                status: "confirmed",
                conference: {
                  provider: "google_meet",
                  joinUrl: "https://meet.google.com/abc-defg-hij",
                  status: "ready",
                },
              },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      }),
    );
    mountPage(token, <SwitchLanguage />);
    await screen.findByRole("heading", { name: "Book a visit" });
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Retry with the same request",
    );
    if (editDetails) {
      returnedOffsetFormat = true;
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      const next = screen.getByRole("button", { name: "Continue" });
      await waitFor(() => expect(next).toBeEnabled());
      fireEvent.click(next);
      fireEvent.change(screen.getByLabelText("Your name"), {
        target: { value: " Casey " },
      });
      fireEvent.change(screen.getByLabelText("Email"), {
        target: { value: "Casey@Example.TEST" },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Spanish" }));
    expect(await screen.findByLabelText("Tu nombre")).toHaveValue(
      editDetails ? " Casey " : "Casey",
    );
    expect(screen.getByLabelText("Correo electrónico")).toHaveValue(
      editDetails ? "Casey@Example.TEST" : "casey@example.test",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: editDetails ? "Reservar cita" : "Reintentar reserva",
      }),
    );
    await screen.findByText("Cita confirmada");
    expect(screen.getByRole("link", { name: /Google Meet/ })).toHaveAttribute(
      "href",
      "https://meet.google.com/abc-defg-hij",
    );

    expect(posts).toHaveLength(2);
    expect(posts[0].headers.get("Idempotency-Key")).toBeTruthy();
    expect(posts[1].headers.get("Idempotency-Key")).toBe(
      posts[0].headers.get("Idempotency-Key"),
    );
    expect(posts[0].body).toEqual(
      expect.objectContaining({
        serviceId: "consult",
        professionalId: "pro-1",
        customerName: "Casey",
        customerEmail: "casey@example.test",
        customerLocale: "en",
      }),
    );
    expect(posts[1].body.customerLocale).toBe("en");
  },
);

it.each(["confirmed", "cancelled"] as const)(
  "shows the current stored appointment after retrying a booking that is now %s",
  async (status) => {
    let attempt = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability")) return availabilityResponse();
        if (path.endsWith("/reservations")) {
          if (++attempt === 1) return new Response(null, { status: 503 });
          return Response.json({
            data: {
              reservation: {
                startsAt: "2026-10-07T16:00:00Z",
                endsAt: "2026-10-07T16:30:00Z",
                status,
                conference: {
                  provider: "google_meet",
                  joinUrl: "https://meet.google.com/abc-defg-hij",
                  status: "ready",
                },
              },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      }),
    );
    mountPage();
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Retry booking" }),
    );
    expect(
      await screen.findByRole("heading", { name: `Appointment ${status}` }),
    ).toBeVisible();
    expect(
      screen.getByText(/Wednesday, October 7, 2026.*11:00 AM/),
    ).toBeVisible();
    if (status === "cancelled")
      expect(screen.queryByRole("link", { name: /Google Meet/ })).toBeNull();
  },
);

it.each(["unavailable", "updated"])(
  "rechecks the booking link after submission rejects the old selection (%s)",
  async (outcome) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    let catalogReads = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "https://savia.test").pathname;
      if (path.endsWith("/availability")) return availabilityResponse();
      if (path.endsWith("/reservations"))
        return new Response(null, { status: 404 });
      catalogReads++;
      if (catalogReads > 1 && outcome === "unavailable")
        return new Response(null, { status: 404 });
      return Response.json({
        data: {
          ...catalog,
          services:
            catalogReads === 1
              ? catalog.services
              : [
                  {
                    ...catalog.services[0],
                    id: "replacement",
                    name: "New Service",
                  },
                ],
          captcha: { captchaProvider: "disabled" },
        },
      });
    });
    vi.stubGlobal("fetch", fetcher);

    mountPage();
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));

    if (outcome === "unavailable") {
      await screen.findByText(
        "This booking link is no longer available. Ask the booking owner for a new link.",
      );
      expect(
        screen.queryByRole("button", { name: /retry booking/i }),
      ).toBeNull();
    } else {
      await screen.findByText(/New Service/);
      await chooseAvailability();
      expect(screen.getByLabelText("Your name")).toHaveValue("Casey");
      expect(screen.getByLabelText("Email")).toHaveValue("casey@example.test");
    }
    expect(catalogReads).toBe(2);
  },
);

it.each([
  {
    code: "BOOKING_DAILY_LIMIT",
    delay: 43_200_000,
    message: "The daily booking limit was reached.",
  },
  {
    code: "BOOKING_RATE_LIMIT",
    delay: 30_000,
    message: "Too many booking requests.",
  },
])(
  "keeps the booking pending until the $code deadline",
  async ({ code, delay, message }) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    const retryAt = new Date(Date.now() + delay);
    const posts: Array<{ key: string | null; body: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability")) return availabilityResponse();
        if (path.endsWith("/reservations")) {
          posts.push({
            key: new Headers(init?.headers).get("Idempotency-Key"),
            body: String(init?.body),
          });
          if (posts.length === 1)
            return Response.json(
              { error: { code } },
              {
                status: 429,
                headers: { "Retry-After": retryAt.toUTCString() },
              },
            );
          return Response.json({
            data: {
              reservation: { ...slot, status: "confirmed" },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      }),
    );
    await act(async () => {
      mountPage();
    });
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent(
      new Intl.DateTimeFormat("en-US", {
        dateStyle: "short",
        timeStyle: "medium",
      }).format(retryAt),
    );
    expect(screen.getByLabelText("Email")).toHaveValue("casey@example.test");
    const retry = screen.getByRole("button", { name: "Retry booking" });
    expect(retry).toBeDisabled();
    act(() => vi.advanceTimersByTime(delay - 1));
    fireEvent.submit(retry.closest("form")!);
    expect(posts).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(retry).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(posts).toHaveLength(1);
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(
      screen.getByRole("heading", { name: "Appointment confirmed" }),
    ).toBeVisible();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
  },
);

it("recovers the original reservation after a rate-limited retry from the calendar", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
  const posts: Array<{ key: string | null; body: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "https://savia.test").pathname;
      if (path.endsWith("/availability")) {
        return posts.length
          ? Response.json({ data: { days: [] } })
          : availabilityResponse();
      }
      if (path.endsWith("/reservations")) {
        posts.push({
          key: new Headers(init?.headers).get("Idempotency-Key"),
          body: String(init?.body),
        });
        if (posts.length === 1) return new Response(null, { status: 503 });
        if (posts.length === 2)
          return new Response(null, {
            status: 429,
            headers: { "Retry-After": "30" },
          });
        return Response.json({
          data: {
            reservation: { ...slot, status: "confirmed" },
            managementUrl: "https://savia.test/manage/private-token",
          },
        });
      }
      return Response.json({
        data: { ...catalog, captcha: { captchaProvider: "disabled" } },
      });
    }),
  );

  mountPage();
  await chooseAvailability();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await screen.findByText("No availability in this month.");
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
  const retry = screen.getByRole("button", { name: "Retry previous booking" });
  await act(async () => {
    fireEvent.click(retry);
  });
  expect(
    screen.getByRole("button", { name: "Retry previous booking" }),
  ).toBeDisabled();
  act(() => vi.advanceTimersByTime(30_000));
  expect(posts).toHaveLength(2);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Retry previous booking" }),
    );
  });
  expect(
    screen.getByRole("heading", { name: "Appointment confirmed" }),
  ).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0], posts[0]]);
});

it.each(["review", "calendar"])(
  "resolves an unconfirmed booking before submitting different details from the %s step",
  async (step) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    const alternativeSlot = {
      startsAt: "2026-10-05T15:00:00Z",
      endsAt: "2026-10-05T15:30:00Z",
    };
    const posts: Array<{ key: string | null; body: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability"))
          return availabilityResponse(posts.length ? alternativeSlot : slot);
        if (path.endsWith("/reservations")) {
          posts.push({
            key: new Headers(init?.headers).get("Idempotency-Key"),
            body: String(init?.body),
          });
          if (posts.length === 1) return new Response(null, { status: 503 });
          return Response.json({
            data: {
              reservation: { ...slot, status: "confirmed" },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      }),
    );

    mountPage();
    await chooseAvailability();
    const email = screen.getByLabelText("Email");
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(email, { target: { value: "casey@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    await screen.findByRole("alert");

    if (step === "review") {
      fireEvent.change(email, { target: { value: "other@example.test" } });
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Go back to retry the previous booking with its original contact details.",
      );
      expect(
        screen.getByRole("button", { name: "Retry booking" }),
      ).toBeDisabled();
      fireEvent.submit(email.closest("form")!);
      expect(posts).toHaveLength(1);
    }
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    if (step === "calendar") {
      fireEvent.click(await screen.findByRole("button", { name: "10:00 AM" }));
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Retry previous booking" }),
    );

    expect(await screen.findByText("Appointment confirmed")).toBeVisible();
    expect(posts).toEqual([posts[0], posts[0]]);
  },
);

it("renews verification for the original request when retrying from a calendar with no slots", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
  const proofs: Array<(proof: string) => void> = [];
  const turnstile: NonNullable<Window["turnstile"]> = {
    render: vi.fn((_element, options) => {
      proofs.push(options.callback);
      return `widget-${proofs.length}`;
    }),
    remove: vi.fn(),
    reset: vi.fn(),
  };
  const posts: Array<{ key: string | null; body: Record<string, unknown> }> =
    [];
  let allowFreshWidget!: () => void;
  const freshWidgetReady = new Promise<void>((resolve) => {
    allowFreshWidget = resolve;
  });
  const loadCaptcha = vi
    .spyOn(captchaLoader, "loadCaptcha")
    .mockImplementation(async () => {
      if (posts.length === 2) await freshWidgetReady;
      return turnstile;
    });
  onTestFinished(() => {
    allowFreshWidget();
    loadCaptcha.mockRestore();
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), "https://savia.test").pathname;
      if (path.endsWith("/availability")) {
        return posts.length
          ? Response.json({ data: { days: [] } })
          : availabilityResponse();
      }
      if (path.endsWith("/reservations")) {
        posts.push({
          key: new Headers(init?.headers).get("Idempotency-Key"),
          body: JSON.parse(String(init?.body)),
        });
        if (posts.length === 1) return new Response(null, { status: 503 });
        if (posts.length === 2) return new Response(null, { status: 403 });
        return Response.json({
          data: {
            reservation: { ...slot, status: "confirmed" },
            managementUrl: "https://savia.test/manage/private-token",
          },
        });
      }
      return Response.json({
        data: {
          ...catalog,
          captcha: { captchaProvider: "turnstile", siteKey: "site-key" },
        },
      });
    }),
  );

  mountPage();
  await chooseAvailability();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });
  await waitFor(() => expect(proofs).toHaveLength(1));
  act(() => proofs[0]("first-proof"));
  fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
  await screen.findByText(
    "Your booking could not be confirmed. Retry with the same request.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await screen.findByText("No availability in this month.");
  const previousWidgetCount = proofs.length;
  fireEvent.click(
    screen.getByRole("button", { name: "Retry previous booking" }),
  );

  await screen.findByText("Complete verification again to retry your booking.");
  const retry = screen.getByRole("button", { name: "Retry previous booking" });
  expect(retry).toBeDisabled();
  fireEvent.click(retry);
  expect(posts).toHaveLength(2);

  await act(async () => allowFreshWidget());
  expect(proofs).toHaveLength(previousWidgetCount + 1);
  act(() => proofs[previousWidgetCount]("fresh-proof"));
  expect(retry).toBeEnabled();
  fireEvent.click(retry);

  expect(await screen.findByText("Appointment confirmed")).toBeVisible();
  expect(posts[0].key).toBeTruthy();
  expect(posts).toEqual([
    posts[0],
    posts[0],
    {
      key: posts[0].key,
      body: { ...posts[0].body, captchaToken: "fresh-proof" },
    },
  ]);
});

it("defers reloading stale booking options while the calendar read limit is active", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
  let attempts = 0;
  let catalogReads = 0;
  let respondToAvailability!: (response: Response) => void;
  let respondToRetry!: (response: Response) => void;
  const pendingAvailability = new Promise<Response>((resolve) => {
    respondToAvailability = resolve;
  });
  const pendingRetry = new Promise<Response>((resolve) => {
    respondToRetry = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "https://savia.test").pathname;
      if (path.endsWith("/availability"))
        return attempts === 1 ? pendingAvailability : availabilityResponse();
      if (path.endsWith("/reservations"))
        return ++attempts === 1
          ? new Response(null, { status: 503 })
          : pendingRetry;
      catalogReads += 1;
      return Response.json({
        data: { ...catalog, captcha: { captchaProvider: "disabled" } },
      });
    }),
  );

  await act(async () => {
    mountPage();
  });
  fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Retry previous booking" }),
  );
  await act(async () => {
    respondToAvailability(
      new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
    );
  });
  await act(async () => {
    respondToRetry(new Response(null, { status: 404 }));
  });
  expect(catalogReads).toBe(1);
  const retry = screen.getByRole("button", { name: "Retry" });
  expect(retry).toBeDisabled();
  act(() => vi.advanceTimersByTime(30_000));
  expect(retry).toBeEnabled();
  expect(catalogReads).toBe(1);
  await act(async () => {
    fireEvent.click(retry);
  });
  fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByLabelText("Your name")).toHaveValue("Casey");
  expect(screen.getByLabelText("Email")).toHaveValue("casey@example.test");
  expect(catalogReads).toBe(2);
  expect(attempts).toBe(2);
});

it("shows no confirmation from a booking request made on a different public link", async () => {
  const nextToken = "another-public-token-1234567890";
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://savia.test");
    if (url.pathname.endsWith("/availability")) return availabilityResponse();
    if (url.pathname.endsWith("/reservations")) return pending;
    return Response.json({
      data: {
        ...catalog,
        title: url.pathname.endsWith(nextToken)
          ? "Another link"
          : "Original link",
        captcha: { captchaProvider: "disabled" },
      },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  const page = mountPage();
  await chooseAvailability();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
  expect(
    fetcher.mock.calls.some(([path]) => String(path).endsWith("/reservations")),
  ).toBe(true);

  page.rerender(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        <PublicBookingPage token={nextToken} />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  expect(
    await screen.findByRole("heading", { name: "Another link" }),
  ).toBeVisible();
  await act(async () =>
    finish(
      Response.json({
        data: {
          reservation: { ...slot, status: "confirmed" },
          managementUrl: "https://savia.test/manage/previous-link",
        },
      }),
    ),
  );
  expect(screen.getByRole("heading", { name: "Another link" })).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Manage or cancel this appointment" }),
  ).toBeNull();
});

it.each([
  {
    conflict: "JSON",
    message:
      "That time conflicts with another meeting or appointment. Choose another available time.",
  },
  {
    conflict: "empty",
    message: "That time is no longer available. Choose another available time.",
  },
])(
  "preserves contact details and reloads availability after a $conflict slot conflict",
  async ({ conflict, message }) => {
    const captchaOptions: Array<Record<string, unknown>> = [];
    const posts: Array<Record<string, unknown>> = [];
    let rangeRequests = 0;
    let widgetId = 0;
    window.turnstile = {
      render: vi.fn(
        (_element: HTMLElement, options: Record<string, unknown>) => {
          captchaOptions.push(options);
          widgetId += 1;
          return `widget-${widgetId}`;
        },
      ),
      remove: vi.fn(),
      reset: vi.fn(),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "https://savia.test");
        if (url.pathname.endsWith("/availability")) {
          rangeRequests += 1;
          return availabilityResponse();
        }
        if (url.pathname.endsWith("/reservations")) {
          posts.push(JSON.parse(String(init?.body)));
          if (posts.length === 1)
            return conflict === "empty"
              ? new Response(null, { status: 409 })
              : Response.json(
                  {
                    error: {
                      code: "BOOKING_TIME_CONFLICT",
                      message: "Slot conflicts with a meeting",
                    },
                  },
                  { status: 409 },
                );
          return Response.json({
            data: {
              reservation: { ...slot, status: "confirmed" },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: {
            ...catalog,
            captcha: { captchaProvider: "turnstile", siteKey: "site-key" },
          },
        });
      }),
    );
    mountPage();
    await screen.findByRole("heading", { name: "Book a visit" });
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    await waitFor(() => expect(captchaOptions).toHaveLength(1));
    act(() =>
      (captchaOptions[0].callback as (proof: string) => void)("first-proof"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(rangeRequests).toBeGreaterThan(1));
    expect(window.turnstile.remove).toHaveBeenCalledWith("widget-1");
    fireEvent.click(await screen.findByRole("button", { name: "9:00 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("Your name")).toHaveValue("Casey");
    await waitFor(() => expect(captchaOptions).toHaveLength(2));
    act(() =>
      (captchaOptions[1].callback as (proof: string) => void)("fresh-proof"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    await screen.findByText("Appointment confirmed");
    expect(posts).toHaveLength(2);
    expect(posts[0].captchaToken).toBe("first-proof");
    expect(posts[1].captchaToken).toBe("fresh-proof");
  },
);

it.each([
  {
    status: 403,
    code: undefined,
    message: "Complete verification again to retry your booking.",
  },
  {
    status: 429,
    code: "BOOKING_DAILY_LIMIT",
    message: "The daily booking limit was reached.",
  },
  {
    status: 503,
    code: undefined,
    message:
      "Your booking could not be confirmed. Retry with the same request.",
  },
])(
  "refreshes consumed verification after a $status submission response",
  async ({ status, code, message }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    const callbacks: Array<(proof: string) => void> = [];
    window.turnstile = {
      render: vi.fn((_element, options) => {
        callbacks.push(options.callback);
        return `widget-${callbacks.length}`;
      }),
      remove: vi.fn(),
      reset: vi.fn(),
    };
    const posts: Array<{ key: string | null; proof: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), "https://savia.test").pathname;
        if (path.endsWith("/availability")) return availabilityResponse();
        if (path.endsWith("/reservations")) {
          posts.push({
            key: new Headers(init?.headers).get("Idempotency-Key"),
            proof: JSON.parse(String(init?.body)).captchaToken,
          });
          if (posts.length === 1)
            return Response.json({ error: { code } }, { status });
          return Response.json({
            data: {
              reservation: { ...slot, status: "confirmed" },
              managementUrl: "https://savia.test/manage/private-token",
            },
          });
        }
        return Response.json({
          data: {
            ...catalog,
            captcha: { captchaProvider: "turnstile", siteKey: "site-key" },
          },
        });
      }),
    );
    mountPage();
    await chooseAvailability();
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Casey" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "casey@example.test" },
    });
    await waitFor(() => expect(callbacks).toHaveLength(1));
    act(() => callbacks[0]("consumed-proof"));
    fireEvent.click(screen.getByRole("button", { name: "Book appointment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    const retry = screen.getByRole("button", { name: "Retry booking" });
    expect(retry).toBeDisabled();
    await waitFor(() => expect(callbacks).toHaveLength(2));
    act(() => callbacks[1]("fresh-proof"));
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    await screen.findByText("Appointment confirmed");
    expect(posts).toEqual([
      { key: expect.any(String), proof: "consumed-proof" },
      { key: posts[0].key, proof: "fresh-proof" },
    ]);
  },
);

it.each(["calendar", "language"])(
  "requires fresh verification after remounting the CAPTCHA through %s",
  async (reason) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    function SwitchLanguage() {
      const setLocale = useSetLocale();
      return <button onClick={() => setLocale("es")}>Spanish</button>;
    }
    const verify: Array<(proof: string) => void> = [];
    const remove = vi.fn();
    vi.stubGlobal("turnstile", {
      render: vi.fn(
        (
          _element: HTMLElement,
          options: { callback: (proof: string) => void },
        ) => {
          verify.push(options.callback);
          return `widget-${verify.length}`;
        },
      ),
      remove,
      reset: vi.fn(),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://savia.test");
        if (url.pathname.endsWith("/availability"))
          return availabilityResponse();
        return Response.json({
          data: {
            ...catalog,
            captcha: { captchaProvider: "turnstile", siteKey: "site-key" },
          },
        });
      }),
    );
    mountPage(token, <SwitchLanguage />);
    await chooseAvailability();
    await waitFor(() => expect(verify).toHaveLength(1));
    act(() => verify[0]("previous-proof"));
    expect(
      screen.getByRole("button", { name: "Book appointment" }),
    ).toBeEnabled();

    if (reason === "calendar") {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      const next = screen.getByRole("button", { name: "Continue" });
      await waitFor(() => expect(next).toBeEnabled());
      fireEvent.click(next);
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Spanish" }));
    }
    const submit = await screen.findByRole("button", {
      name: reason === "calendar" ? "Book appointment" : "Reservar cita",
    });
    await waitFor(() => expect(verify).toHaveLength(2));
    expect(remove).toHaveBeenCalledWith("widget-1");
    expect(submit).toBeDisabled();

    act(() => verify[0]("late-proof"));
    expect(submit).toBeDisabled();
    act(() => verify[1]("fresh-proof"));
    expect(submit).toBeEnabled();
  },
);

it("retries CAPTCHA setup without losing the booking details or submitting early", async () => {
  let verify: ((proof: string) => void) | undefined;
  const renderCaptcha = vi
    .fn(
      (
        _element: HTMLElement,
        options: { callback: (proof: string) => void },
      ) => {
        verify = options.callback;
        return "recovered-widget";
      },
    )
    .mockImplementationOnce(() => {
      throw new Error("CAPTCHA did not load");
    });
  vi.stubGlobal("turnstile", {
    render: renderCaptcha,
    remove: vi.fn(),
    reset: vi.fn(),
  });
  const book = vi.fn((_input?: RequestInit) =>
    Response.json({
      data: {
        reservation: { ...slot, status: "confirmed" },
        managementUrl: "https://savia.test/manage/demo",
      },
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://savia.test");
      if (url.pathname.endsWith("/availability")) return availabilityResponse();
      if (url.pathname.endsWith("/reservations")) return book(init);
      return Response.json({
        data: {
          ...catalog,
          captcha: { captchaProvider: "turnstile", siteKey: "site-key" },
        },
      });
    }),
  );
  mountPage();
  await chooseAvailability();
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Casey" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "casey@example.test" },
  });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Verification could not load",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry verification" }));
  await waitFor(() => expect(renderCaptcha).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Your name")).toHaveValue("Casey");
  expect(screen.getByLabelText("Email")).toHaveValue("casey@example.test");
  const submit = screen.getByRole("button", { name: "Book appointment" });
  expect(submit).toBeDisabled();
  expect(book).not.toHaveBeenCalled();

  act(() => verify?.("fresh-proof"));
  fireEvent.click(submit);
  await screen.findByText("Appointment confirmed");
  expect(book).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(book.mock.calls[0][0]?.body))).toMatchObject({
    captchaToken: "fresh-proof",
    startsAt: slot.startsAt,
    customerName: "Casey",
    customerEmail: "casey@example.test",
  });
});

it.each([true, false])(
  "waits to check the selected time again after availability fails (still available: %s)",
  async (availableAfterRetry) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    let failAvailability = false;
    let retried = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://savia.test");
        if (url.pathname.endsWith("/availability")) {
          if (failAvailability) return new Response(null, { status: 503 });
          if (retried && !availableAfterRetry)
            return Response.json({
              data: {
                displayTimeZone: catalog.timeZone,
                businessTimeZone: catalog.timeZone,
                days: [{ date: "2026-10-05", slots: [] }],
              },
            });
          return availabilityResponse();
        }
        return Response.json({
          data: { ...catalog, captcha: { captchaProvider: "disabled" } },
        });
      }),
    );
    mountPage();
    await chooseAvailability();
    failAvailability = true;
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Available times could not be loaded.",
    );
    const next = screen.getByRole("button", { name: "Continue" });
    expect(next).toBeDisabled();
    failAvailability = false;
    retried = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    if (availableAfterRetry) {
      await waitFor(() => expect(next).toBeEnabled());
      fireEvent.click(next);
      expect(
        screen.getByRole("button", { name: "Book appointment" }),
      ).toBeEnabled();
    } else {
      await screen.findByText("No availability in this month.");
      expect(next).toBeDisabled();
    }
  },
);
