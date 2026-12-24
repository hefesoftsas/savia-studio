import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StoreContextProvider, memoryStore } from "ra-core";
import { Outlet, createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import { beginLogout } from "@/auth/logout-progress";
import { createMeetingSlot, MeetingHost } from "./meeting-host";
import { CompanionRecordingsPage } from "./recordings-page";
import {
  CompanionSessionsClient,
  type RecordingSession,
} from "./sessions-client";
import type { MeetingCaptureOptions } from "./meeting-capture";

const capture = vi.hoisted(() => ({
  open: vi.fn(),
  check: vi.fn(),
  supported: vi.fn(() => true),
}));
vi.mock("./meeting-capture", () => ({
  startMeetingCapture: capture.open,
  startMeetingCheck: capture.check,
  meetingSupported: capture.supported,
}));
const original = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
const restore = (name: string, descriptor?: PropertyDescriptor) => {
  if (descriptor) Object.defineProperty(navigator, name, descriptor);
  else Reflect.deleteProperty(navigator, name);
};
afterEach(() => {
  cleanup();
  restore("mediaDevices", original);
  restore("locks", locks);
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const id = "b5be2c72-b40a-462d-ab0f-10282dcb0aa1";
const base = "/v1/companion/sessions";
const chunk = {
  source: "microphone",
  sequence: 0,
  format: "ogg",
  bytes: 2048,
  startSeconds: 0,
  durationSeconds: 8,
  sha256: "a".repeat(64),
} as const;
const row: RecordingSession = {
  id,
  name: "Client review",
  webSource: "tab",
  createdAt: "2026-03-01T12:00:00Z",
  state: "uploading",
  chunks: [chunk],
  durationSeconds: null,
  job: {
    status: "idle",
    totalChunks: 0,
    completedChunks: 0,
    language: "auto",
    transcripts: {},
    summary: null,
  },
};
const button = (name: string) => screen.getByRole("button", { name });
const input = (value: string) =>
  document.querySelector<HTMLInputElement>('input[value="' + value + '"]')!;

function setup({
  failed = false,
  route = "/companion-recordings?tab=meeting",
  draft = false,
  ready = false,
  queued = false,
} = {}) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getDisplayMedia: vi.fn(),
      enumerateDevices: vi.fn(async () => [
        { deviceId: "external", kind: "audioinput", label: "Desk microphone" },
      ]),
    },
  });
  let state = ready
    ? { ...row, state: "ready" as const, durationSeconds: 8 }
    : row;
  const runId = "3ce35d11-6607-48bb-8d6a-cf47b3dab28d";
  const startRun = () => {
    state = {
      ...state,
      job: { ...state.job, runId, status: "queued", totalChunks: 1 },
    };
    return state;
  };
  if (queued) startRun();
  let unavailable = failed;
  const api = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/companion/meeting-drafts") {
        if (unavailable)
          throw new ApiClientError(
            403,
            "WORKSPACE_REQUIRED",
            "Missing workspace",
          );
        return {
          tenantId: 42,
          drafts: draft
            ? [{ id, name: row.name, createdAt: row.createdAt, through: 8 }]
            : [],
          cursor: null,
        };
      }
      if (path === base) return { sessions: [], cursor: null };
      if (path === base + "/" + id) return state;
      if (path === "/v1/companion/recordings")
        return { recordings: [], cursor: null };
      throw new Error("Unexpected GET " + path);
    }),
    request: vi.fn(async (path: string, options: RequestInit) => {
      if (
        !path.endsWith("/advance") ||
        JSON.parse(String(options.body)).runId !== runId
      )
        throw new Error("Unexpected step");
      if (state.job.completedChunks === 0) {
        state = {
          ...state,
          job: { ...state.job, status: "summarizing", completedChunks: 1 },
        };
      } else {
        state = {
          ...state,
          job: {
            ...state.job,
            status: "complete",
            summary: {
              summary: "The review was completed.",
              decisions: [],
              actions: [
                {
                  description: "Confirm the changes",
                  owner: null,
                  dueDate: null,
                },
              ],
              openQuestions: [],
            },
          },
        };
      }
      return {
        runId,
        status: state.job.status,
        totalChunks: 1,
        completedChunks: 1,
        busy: false,
      };
    }),
    post: vi.fn(async (path: string, body: Record<string, unknown>) => {
      if (path.endsWith("/notes")) return startRun();
      if (path === base)
        return { ...row, id: body.id, webSource: body.webSource, chunks: [] };
      if (path.endsWith("/finalize")) {
        state = {
          ...state,
          id: path.split("/").at(-2)!,
          durationSeconds: 8,
          state: "ready",
          recovered: body.recover === true ? true : undefined,
        };
        return state;
      }
      if (path.endsWith("/markers")) return { id: body.id };
      throw new Error("Unexpected POST " + path);
    }),
  };
  const handle = {
    stop: vi.fn().mockResolvedValue(8),
    elapsedSeconds: () => 8,
    cancel: vi.fn(),
    setPaused: vi.fn(),
  };
  const test = {
    cancel: vi.fn(),
    startRecording: vi.fn().mockResolvedValue(handle),
  };
  capture.open.mockResolvedValue(handle);
  capture.check.mockResolvedValue(test);
  const slot = createMeetingSlot();
  const services = {
    apiClient: api as unknown as ApiClient,
    meetingSlot: slot,
  };
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <>
            <MeetingHost slot={slot} tenantId={42} />
            <Outlet />
          </>
        ),
        children: [
          {
            path: "companion-recordings",
            element: <CompanionRecordingsPage services={services} />,
          },
          { path: "another", element: <h1>Workspace</h1> },
        ],
      },
    ],
    { initialEntries: [route] },
  );
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StoreContextProvider>,
  );
  return {
    api,
    router,
    slot,
    handle,
    test,
    user: userEvent.setup(),
    enable: () => {
      unavailable = false;
    },
  };
}

it("checks workspace, clears consent on input changes and keeps testing private", async () => {
  const h = setup({ failed: true });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "active workspace",
  );
  const consent = screen.getByRole("checkbox");
  await h.user.click(consent);
  expect(button("Start recording")).toBeDisabled();
  h.enable();
  await h.user.click(button("Check again"));
  await waitFor(() => expect(button("Start recording")).toBeEnabled());
  expect(input("tab")).toBeChecked();
  await h.user.click(input("system"));
  expect(consent).not.toBeChecked();
  await h.user.click(consent);
  await h.user.selectOptions(screen.getByRole("combobox"), "external");
  expect(consent).not.toBeChecked();
  await h.user.click(button("Test audio"));
  expect(capture.check).toHaveBeenCalledWith(
    expect.objectContaining({ source: "system", microphoneId: "external" }),
  );
  expect(screen.getAllByRole("meter")).toHaveLength(2);
  expect(h.api.post).not.toHaveBeenCalled();
  await act(() => h.router.navigate("/another"));
  expect(h.test.cancel).toHaveBeenCalled();
  expect(screen.queryByRole("timer")).toBeNull();
  expect(h.api.post).not.toHaveBeenCalled();
});

it("promotes the audio check, survives navigation and stops safely on workspace change", async () => {
  const h = setup();
  await h.user.click(button("Test audio"));
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(button("Start recording"));
  await screen.findByRole("timer");
  expect(h.test.startRecording).toHaveBeenCalledOnce();
  expect(capture.open).not.toHaveBeenCalled();
  const options = hOptions(capture.check);
  act(() => options.onTick(19));
  await act(() => h.router.navigate("/another"));
  expect(button("Back to meeting")).toHaveTextContent("00:00:19");
  await h.user.click(button("Mark this moment"));
  await h.user.click(button("Pause recording"));
  expect(h.handle.setPaused).toHaveBeenCalledWith(true);
  await h.user.click(button("Back to meeting"));
  expect(button("Resume recording")).toBeVisible();
  expect(screen.getByRole("listitem")).toHaveTextContent("Important");
  expect(h.api.post).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(new Event("savia:active-tenant-changed"));
  });
  expect(options.signal.aborted).toBe(true);
  expect(h.handle.cancel).toHaveBeenCalled();
  expect(h.slot.snapshot()).toBeNull();
  expect(await screen.findByRole("checkbox")).not.toBeChecked();
});

function hOptions(mock: typeof capture.check) {
  return mock.mock.calls[0][0] as MeetingCaptureOptions;
}

it("pins uploads to the checked workspace and never starts processing on stop", async () => {
  const h = setup();
  vi.spyOn(
    CompanionSessionsClient.prototype,
    "uploadSegment",
  ).mockResolvedValue(chunk);
  await h.user.click(input("microphone"));
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(button("Start recording"));
  expect(h.api.post).not.toHaveBeenCalled();
  const options = hOptions(capture.open);
  act(() => options.onSegment({ ...chunk, bytes: new Uint8Array(2048) }));
  expect(h.api.post).toHaveBeenCalledWith(
    base,
    expect.objectContaining({
      consent: true,
      expectedTenantId: 42,
      webSource: "microphone",
      sources: ["microphone"],
    }),
    expect.anything(),
  );
  await h.user.click(button("Stop recording"));
  expect(
    await screen.findByRole("heading", { name: "Meeting saved" }),
  ).toBeVisible();
  expect(h.api.post.mock.calls.map(([path]) => path.split("/").at(-1))).toEqual(
    ["sessions", "finalize"],
  );
  expect(options.signal.aborted).toBe(true);
});

it("clears the recorder if logout starts away from the plugin", async () => {
  const h = setup();
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(button("Start recording"));
  await act(() => h.router.navigate("/another"));
  expect(button("Stop recording")).toBeVisible();
  let end!: ReturnType<typeof beginLogout>;
  act(() => {
    end = beginLogout();
  });
  try {
    expect(h.slot.snapshot()).toBeNull();
    expect(h.handle.cancel).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
  } finally {
    act(() => end());
  }
});

it("opens a linked draft outside the first page and confirms recovery of its exact snapshot", async () => {
  const h = setup({ draft: true });
  const link = await screen.findByRole("button", { name: /Client review/ });
  expect(link).toHaveTextContent("00:00:08");
  await h.user.click(link);
  const recover = await screen.findByRole("button", { name: "Recover audio" });
  expect(h.router.state.location.search).toContain("session=" + id);
  await h.user.click(recover);
  expect(h.api.post).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("00:00:08");
  await h.user.click(
    within(dialog).getByRole("button", { name: "Recover audio" }),
  );
  expect(
    await screen.findByRole("button", { name: "Play meeting" }),
  ).toBeVisible();
  expect(h.api.post).toHaveBeenCalledWith(
    base + "/" + id + "/finalize",
    { expectedChunks: 1, durationSeconds: 8, recover: true },
    expect.anything(),
  );
  expect(screen.queryByText("Companion Runner")).toBeNull();
  expect(screen.getByText(/Recovered audio/)).toBeVisible();
});

it("prevents recovery while another tab is recording", async () => {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _name: string,
        _options: unknown,
        run: (lock: null) => Promise<void>,
      ) => run(null),
    },
  });
  const h = setup({
    route: "/companion-recordings?tab=sessions&session=" + id,
  });
  await h.user.click(
    await screen.findByRole("button", { name: "Recover audio" }),
  );
  await h.user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Recover audio",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("still open");
  expect(h.api.post).not.toHaveBeenCalled();
});

it.each([true, false])(
  "advances only a user-approved meeting run, previously queued=%s",
  async (queued) => {
    const h = setup({
      route: "/companion-recordings?tab=sessions&session=" + id,
      ready: true,
      queued,
    });
    const command = await screen.findByRole("button", {
      name: queued ? "Continue processing" : "Generate transcript and summary",
    });
    expect(h.api.request).not.toHaveBeenCalled();
    expect(h.api.post).not.toHaveBeenCalled();
    await h.user.click(command);
    expect(
      await screen.findByText(
        "The review was completed.",
        {},
        { timeout: 3500 },
      ),
    ).toBeVisible();
    expect(screen.getByText("Confirm the changes")).toBeVisible();
    expect(h.api.post).toHaveBeenCalledTimes(queued ? 0 : 1);
    expect(h.api.request).toHaveBeenCalledTimes(2);
    for (const [path, init] of h.api.request.mock.calls) {
      expect(path).toBe(base + "/" + id + "/advance");
      expect(JSON.parse(String(init.body))).toMatchObject({ consent: true });
      expect(init.method).toBe("POST");
    }
  },
);
it("stops advancing after a lost response and offers an explicit resume", async () => {
  const h = setup({
    route: "/companion-recordings?tab=sessions&session=" + id,
    ready: true,
    queued: true,
  });
  h.api.request.mockRejectedValueOnce(new Error("offline"));
  await h.user.click(
    await screen.findByRole("button", { name: "Continue processing" }),
  );
  await screen.findByRole("alert");
  expect(h.api.request).toHaveBeenCalledTimes(1);
  expect(button("Continue processing")).toBeEnabled();
  await h.user.click(button("Continue processing"));
  await screen.findByText("The review was completed.", {}, { timeout: 3500 });
  expect(h.api.request).toHaveBeenCalledTimes(3);
  expect(h.api.post).not.toHaveBeenCalled();
});
