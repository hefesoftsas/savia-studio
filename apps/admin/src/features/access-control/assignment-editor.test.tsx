import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { AssignmentEditor } from "./assignment-editor";
import type {
  AccessControlClient,
  AccessRole,
} from "@/api/access-control-client";

afterEach(cleanup);
it("saves multiple custom roles without editing the protected role", async () => {
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 3 });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds: [] }),
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  const roles = [
    { id: "a", label: "Reader", enabled: true, protected: false },
    { id: "b", label: "Editor", enabled: true, protected: false },
    { id: "builtin", label: "Protected", enabled: true, protected: true },
  ] as AccessRole[];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "u" } });
  const reader = await screen.findByLabelText("Reader");
  await vi.waitFor(() => expect(reader).not.toBeDisabled());
  fireEvent.click(reader);
  fireEvent.click(screen.getByLabelText("Editor"));
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await screen.findByText("Roles saved.");
  expect(replaceAssignments).toHaveBeenCalledWith({
    scope: "tenant:101",
    principalId: "u",
    roleIds: ["a", "b"],
    expectedRevision: 2,
  });
  expect(screen.queryByLabelText("Protected")).toBeNull();
});

it.each(["success", "failure"] as const)(
  "keeps another member's assignments locked until their own read finishes after a %s",
  async (outcome) => {
    let finishFirstSave!: () => void;
    let finishSecondRead!: () => void;
    const replaceAssignments = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finishFirstSave = () => {
              if (outcome === "success") resolve({ revision: 3 });
              else reject(new Error("First member save failed"));
            };
          }),
      )
      .mockResolvedValue({ revision: 24 });
    const client = {
      getMembers: async () => [
        { id: "first", displayName: "Ada", email: "ada@example.test" },
        { id: "second", displayName: "Sam", email: "sam@example.test" },
      ],
      getAssignments: vi
        .fn()
        .mockResolvedValueOnce({ revision: 2, roleIds: ["reader"] })
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishSecondRead = () =>
                resolve({ revision: 23, roleIds: ["editor"] });
            }),
        ),
      getEffective: async () => ({ grants: [] }),
      replaceAssignments,
    } as unknown as AccessControlClient;
    const onSaved = vi.fn();
    const roles = [
      { id: "reader", label: "Reader", enabled: true, protected: false },
      { id: "editor", label: "Editor", enabled: true, protected: false },
    ] as AccessRole[];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AssignmentEditor
          scope="tenant:101"
          client={client}
          roles={roles}
          onSaved={onSaved}
        />
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Sam — sam@example.test" });
    fireEvent.change(screen.getByLabelText("User"), {
      target: { value: "first" },
    });
    const reader = await screen.findByLabelText("Reader");
    await vi.waitFor(() => expect(reader).toBeChecked());
    fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
    expect(replaceAssignments).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("User"), {
      target: { value: "second" },
    });
    await vi.waitFor(() =>
      expect(client.getAssignments).toHaveBeenCalledWith(
        "tenant:101",
        "second",
      ),
    );

    await act(async () => finishFirstSave());

    expect(reader).toBeDisabled();
    expect(screen.queryByText("Roles saved.")).toBeNull();
    expect(screen.queryByText("First member save failed")).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(outcome === "success" ? 1 : 0);

    await act(async () => finishSecondRead());
    expect(reader).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Editor" })).toBeChecked();
    fireEvent.click(reader);
    fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
    await screen.findByText("Roles saved.");
    expect(replaceAssignments).toHaveBeenLastCalledWith({
      scope: "tenant:101",
      principalId: "second",
      roleIds: ["editor", "reader"],
      expectedRevision: 23,
    });
  },
);

it("allows changing a full role selection without sending more than 100 roles", async () => {
  const roles = Array.from({ length: 101 }, (_, index) => ({
    id: `role-${index}`,
    label: `Role ${index}`,
    enabled: true,
    protected: false,
  })) as AccessRole[];
  const roleIds = roles.slice(0, 100).map(({ id }) => id);
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 3 });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds }),
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "u" } });
  const previous = await screen.findByRole("checkbox", { name: "Role 99" });
  await vi.waitFor(() => expect(previous).toBeChecked());
  const extra = screen.getByRole("checkbox", { name: "Role 100" });
  expect(extra).toBeDisabled();
  expect(screen.getByText(/up to 100 custom roles/)).toBeVisible();
  fireEvent.click(previous);
  expect(extra).not.toBeDisabled();
  fireEvent.click(extra);
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await screen.findByText("Roles saved.");
  expect(replaceAssignments).toHaveBeenCalledWith({
    scope: "tenant:101",
    principalId: "u",
    roleIds: [...roleIds.slice(0, 99), "role-100"],
    expectedRevision: 2,
  });
});
