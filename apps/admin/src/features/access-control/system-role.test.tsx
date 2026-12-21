import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SystemRoleDetails } from "./system-role";
import { RoleEditor } from "./role-editor";
import type { VisibleAccessRole } from "./system-role";
afterEach(cleanup);
it("shows inherited authority and assigned users without editable permission controls", () => {
  const onSave = vi.fn();
  const onDelete = vi.fn();
  const role: VisibleAccessRole = {
    id: "builtin:tenant:0:platform_admin",
    scope: "tenant:0",
    name: "platform_admin",
    legacy_role: "platform_admin",
    label: "Platform administrator",
    description: "",
    enabled: true,
    protected: true,
    source: "system",
    assignedUsers: [
      { id: "admin", displayName: "Savia Admin", email: "admin@example.test" },
    ],
    grants: [],
  };
  render(
    <RoleEditor
      role={role}
      scope="tenant:0"
      revision={1}
      catalog={[]}
      onSave={onSave}
      onDelete={onDelete}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Platform administrator" }),
  ).toBeVisible();
  fireEvent.click(screen.getByText(/Assigned users/));
  expect(screen.getByText("admin@example.test")).toBeInTheDocument();
  expect(
    screen.getByText(/grants administration across the platform/),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Save role" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(onSave).not.toHaveBeenCalled();
  expect(onDelete).not.toHaveBeenCalled();
});

it("groups resource permissions and expands or collapses all details", () => {
  const role: VisibleAccessRole = {
    id: "builtin:tenant:0:platform_admin",
    scope: "tenant:0",
    name: "platform_admin",
    legacy_role: "platform_admin",
    label: "Platform administrator",
    description: "",
    enabled: true,
    protected: true,
    grants: ["read", "update"].map((action, index) => ({
      id: String(index),
      roleId: "admin",
      resource: "collection:customers",
      action: action as "read" | "update",
      fields: ["name"],
      predicate: { all: true },
    })),
  };
  render(<SystemRoleDetails role={role} />);
  expect(screen.getByRole("searchbox")).not.toBeVisible();
  fireEvent.click(screen.getByText(/Review permissions/));
  const detail = screen.getByText("customers").closest("details")!;
  expect(detail).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  expect(detail).toHaveAttribute("open");
  expect(screen.getByText("Read")).toBeVisible();
  expect(screen.getByText("Update")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(detail).not.toHaveAttribute("open");
});

it("finds an action and keeps both page and data grants for the matching resource", () => {
  const role: VisibleAccessRole = {
    id: "admin",
    scope: "tenant:0",
    name: "platform_admin",
    legacy_role: "platform_admin",
    label: "Admin",
    description: "",
    enabled: true,
    protected: true,
    grants: [
      "collection:customers",
      "page:customers",
      "collection:products",
    ].map((resource, i) => ({
      id: String(i),
      resource,
      roleId: "admin",
      action: i === 0 ? "update" : "read",
      predicate: { all: true },
      fields: [],
    })),
  };
  render(<SystemRoleDetails role={role} />);
  expect(screen.getByRole("searchbox")).not.toBeVisible();
  fireEvent.click(screen.getByText(/Review permissions/));
  expect(screen.getAllByText("customers")).toHaveLength(1);
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "UPDATE" } });
  expect(screen.queryByText("products")).toBeNull();
  fireEvent.click(screen.getByText("customers"));
  expect(screen.getByText("Read")).toBeVisible();
  expect(screen.getByText("Update")).toBeVisible();
  fireEvent.change(search, { target: { value: "missing" } });
  expect(screen.getByRole("button", { name: "Expand all" })).toBeDisabled();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByText("products")).toBeVisible();
});
