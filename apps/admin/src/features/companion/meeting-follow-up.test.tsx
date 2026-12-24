import { useState } from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { MeetingFollowUp } from "./meeting-follow-up";
import type {
  CompanionSessionsClient,
  MeetingTask,
  RecordingSession,
} from "./sessions-client";

afterEach(cleanup);

const initial = {
  id: "session",
  markers: [
    { id: "m1", kind: "task", atSeconds: 44, text: "Send the report" },
    { id: "m2", kind: "decision", atSeconds: 65, text: "Proceed" },
  ],
  tasks: [],
  job: {
    runId: "run",
    summary: {
      actions: [
        { description: "Review budget", owner: "Alex", dueDate: "2026-12-30" },
      ],
    },
  },
} as unknown as RecordingSession;

function mount() {
  const seek = vi.fn();
  const create = vi.fn(
    async (_id: string, input: Omit<MeetingTask, "id" | "completed">) => ({
      ...input,
      id: "task1",
      completed: false,
    }),
  );
  const complete = vi.fn(
    async (_session: string, id: string, completed: boolean) => ({
      id,
      completed,
    }),
  );
  const client = {
    createTask: create,
    completeTask: complete,
  } as unknown as CompanionSessionsClient;
  function View() {
    const [tasks, setTasks] = useState<MeetingTask[]>([]);
    return (
      <MeetingFollowUp
        session={{ ...initial, tasks }}
        client={client}
        onTasksChange={setTasks}
        onSeek={seek}
      />
    );
  }
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <QueryClientProvider client={new QueryClient()}>
        <View />
      </QueryClientProvider>
    </StoreContextProvider>,
  );
  return { seek, create, complete, user: userEvent.setup() };
}

it("seeks to markers and creates only after reviewing title and date", async () => {
  const h = mount();
  await h.user.click(
    screen.getByRole("button", { name: "Play from 00:00:44" }),
  );
  expect(h.seek).toHaveBeenCalledWith(44);
  await h.user.click(
    screen.getAllByRole("button", { name: "Review as task" })[1],
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Review private task" }),
  );
  expect(dialog.getByLabelText("Task title")).toHaveValue("Review budget");
  expect(dialog.getByLabelText("Due date (optional)")).toHaveValue(
    "2026-12-30",
  );
  expect(h.create).not.toHaveBeenCalled();
  await h.user.clear(dialog.getByLabelText("Task title"));
  await h.user.type(dialog.getByLabelText("Task title"), "Review final budget");
  await h.user.click(dialog.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(h.create).toHaveBeenCalledOnce());
  expect(h.create.mock.calls[0].slice(0, 2)).toEqual([
    "session",
    {
      origin: "action:run:0",
      title: "Review final budget",
      dueDate: "2026-12-30",
    },
  ]);
  const checkbox = await screen.findByRole("checkbox", {
    name: /Mark as complete · Review final budget/,
  });
  await h.user.click(checkbox);
  await screen.findByRole("checkbox", {
    name: /Reopen task · Review final budget/,
  });
  expect(h.complete.mock.calls[0].slice(0, 3)).toEqual([
    "session",
    "task1",
    true,
  ]);
  await h.user.click(screen.getByRole("checkbox", { name: /Reopen task/ }));
  await screen.findByRole("checkbox", { name: /Mark as complete/ });
});

it("cancels marker review without writing", async () => {
  const h = mount();
  await h.user.click(
    screen.getAllByRole("button", { name: "Review as task" })[0],
  );
  expect(screen.getByLabelText("Task title")).toHaveValue("Send the report");
  await h.user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(h.create).not.toHaveBeenCalled();
});
