// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { makeOrgRequest } from "./utils";
import { createWorkflow, useWorkflows } from "./workflow-catalog";

const auth = vi.hoisted(() => ({ orgId: "" }));
vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({ organization: auth.orgId ? { id: auth.orgId } : null }),
}));
vi.mock("./utils", () => ({ makeOrgRequest: vi.fn() }));

it("drops the previous list while the next organization's read is pending", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  function List() {
    return (
      <>
        {useWorkflows()
          .workflows.map((item) => item.name)
          .join(",")}
      </>
    );
  }
  const read = vi.mocked(makeOrgRequest);
  read.mockResolvedValueOnce({ workflows: [{ name: "First" }] });
  let finish!: (value: unknown) => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  try {
    await act(async () => root.render(<List />));
    expect(read).not.toHaveBeenCalled();
    auth.orgId = "tenant:101";
    await act(async () => root.render(<List />));
    expect(host.textContent).toBe("First");
    auth.orgId = "tenant:202";
    await act(async () => root.render(<List />));
    expect(host.textContent).toBe("");
    expect(read.mock.calls).toEqual([
      ["tenant:101", "/workflows", ""],
      ["tenant:202", "/workflows", ""],
    ]);
    await act(async () => finish({ workflows: [{ name: "Second" }] }));
    expect(host.textContent).toBe("Second");
  } finally {
    await act(async () => root.unmount());
    auth.orgId = "";
    read.mockReset();
  }
});

it("posts creation once to the selected organization and propagates an unconfirmed save", async () => {
  const request = {
    name: "Example",
    trigger: "manual" as const,
    nodes: [],
    edges: [],
  };
  const post = vi.mocked(makeOrgRequest);
  post.mockRejectedValueOnce(new Error("Disconnected"));
  await expect(createWorkflow(request, "tenant:202")).rejects.toThrow(
    "Disconnected",
  );
  expect(post).toHaveBeenCalledExactlyOnceWith("tenant:202", "/workflows", "", {
    method: "POST",
    body: JSON.stringify(request),
  });
});
