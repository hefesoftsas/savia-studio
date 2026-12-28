import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { RequestBoundary } from "./request-boundary";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./savia-request-provider", () => {
  loaded();
  return {
    SaviaRequestProvider({ children }: React.PropsWithChildren) {
      const [visits, setVisits] = useState(0);
      return (
        <>
          <button onClick={() => setVisits((n) => n + 1)}>{visits}</button>
          {children}
        </>
      );
    },
  };
});

it("defers the workspace until a request route and retains its state on exit", async () => {
  const parent = document.body.appendChild(document.createElement("div"));
  const root = createRoot(parent);
  let navigate!: ReturnType<typeof useNavigate>;
  function Shell() {
    navigate = useNavigate();
    return (
      <RequestBoundary>
        <main>Content</main>
      </RequestBoundary>
    );
  }
  try {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/office-suite"]}>
          <Shell />
        </MemoryRouter>,
      );
    });
    expect(parent.textContent).toBe("Content");
    await act(async () => navigate("/pages"));
    expect(loaded).not.toHaveBeenCalled();
    await act(async () => {
      navigate("/savia-request/docs");
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(loaded).toHaveBeenCalledTimes(1);
    await act(async () => parent.querySelector("button")!.click());
    await act(async () => navigate("/pages"));
    await act(async () => navigate("/savia-request"));
    expect(parent.querySelector("button")?.textContent).toBe("1");
  } finally {
    await act(async () => root.unmount());
    parent.remove();
  }
});
