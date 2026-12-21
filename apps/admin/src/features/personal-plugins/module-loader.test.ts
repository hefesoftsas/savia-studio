import { afterEach, expect, it, vi } from "vitest";
import { loadWorkspaceModule } from "./module-loader";

const release = { id: "custom.personal-pages", version: "2.1.0" };
const manifest = {
  ...release,
  apiVersion: 1,
  imports: [],
  assets: [{ name: "screen.js", sha256: "a".repeat(64) }],
};

afterEach(() => vi.unstubAllGlobals());

it("rejects paths outside immutable release coordinates", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(() => loadWorkspaceModule({ ...release, id: "../other" })).toThrow();
  expect(() =>
    loadWorkspaceModule({ ...release, version: "../other" }),
  ).toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("checks identity and imports before loading code and permits a fresh retry", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...manifest, id: "custom.other" }))
    .mockResolvedValueOnce(
      Response.json({ ...manifest, imports: ["constructor"] }),
    );
  vi.stubGlobal("fetch", fetch);
  const first = loadWorkspaceModule(release);
  expect(loadWorkspaceModule(release)).toBe(first);
  await expect(first).rejects.toThrow("Invalid workspace module release");
  await expect(loadWorkspaceModule(release)).rejects.toThrow(
    "Unsupported workspace module import",
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledWith(
    "/workspace-modules/custom.personal-pages/2.1.0/manifest.json",
    { redirect: "error", credentials: "same-origin" },
  );
});

it("recovers a failed Office helper import without retrying the manifest", async () => {
  const { dependencies } = await import("virtual:savia-workspace-modules");
  const name = "@/features/office/office-api";
  const first = vi
    .spyOn(dependencies, name)
    .mockRejectedValueOnce(new TypeError("Network failure"));
  const office = { id: "custom.personal-office-suite", version: "2.0.0" };
  try {
    const module = await loadWorkspaceModule(office);
    expect(first).toHaveBeenCalledOnce();
    expect(module.OfficeSuitePage).toBeTypeOf("function");
  } finally {
    first.mockRestore();
  }
});
