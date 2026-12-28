import { afterEach, expect, it, vi } from "vitest";
import { loadWorkspaceModule } from "./module-loader";

const release = { id: "custom.personal-pages", version: "2.5.0" };
const manifest = {
  ...release,
  apiVersion: 1,
  imports: [],
  assets: [{ name: "screen.js", sha256: "a".repeat(64) }],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head
    .querySelectorAll("[data-test-workspace]")
    .forEach((node) => node.remove());
});

it("provides the same React Admin hooks to previously installed modules", async () => {
  const { dependencies } = await import("virtual:savia-workspace-modules");
  const { useTranslate, StoreContext } = await import("ra-core");
  expect(await dependencies["ra-core"]()).toMatchObject({
    useTranslate,
    StoreContext,
  });
});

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
    "/workspace-modules/custom.personal-pages/2.5.0/manifest.json",
    { redirect: "error", credentials: "same-origin" },
  );
});

it("rejects malformed release metadata before requesting any asset", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const append = vi.spyOn(document.head, "append");
  for (const change of [
    { apiVersion: "1" },
    { version: "2.1" },
    { imports: ["react", null] },
    { assets: [{ name: "screen.js", sha256: "a".repeat(63) }] },
    { assets: [{ name: "screen.js", sha256: "x".repeat(64) }] },
    {
      assets: [
        ...manifest.assets,
        { name: "extra.css", sha256: "c".repeat(64) },
      ],
    },
  ]) {
    fetch.mockResolvedValueOnce(Response.json({ ...manifest, ...change }));
    await expect(loadWorkspaceModule(release)).rejects.toThrow();
  }
  expect(append).not.toHaveBeenCalled();
});

it("validates every dependency before starting any host import or asset", async () => {
  const { dependencies } = await import("virtual:savia-workspace-modules");
  const host = vi.spyOn(dependencies, "react");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        ...manifest,
        id: "custom.invalid-imports",
        version: "1.0.0",
        imports: ["react", "constructor"],
        assets: [
          ...manifest.assets,
          { name: "screen.css", sha256: "b".repeat(64) },
        ],
      }),
    ),
  );
  const append = vi.spyOn(document.head, "append");
  await expect(
    loadWorkspaceModule({ id: "custom.invalid-imports", version: "1.0.0" }),
  ).rejects.toThrow("Unsupported workspace module import");
  expect(host).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
});

it("starts verified assets alongside host imports and cleans up before retry", async () => {
  const { dependencies } = await import("virtual:savia-workspace-modules");
  let rejectHost!: (error: Error) => void;
  const pendingHost = new Promise((_, reject) => (rejectHost = reject));
  const host = vi
    .spyOn(dependencies, "react")
    .mockReturnValueOnce(pendingHost as ReturnType<typeof dependencies.react>)
    .mockResolvedValueOnce({ host: true } as unknown as Awaited<
      ReturnType<typeof dependencies.react>
    >);
  const coordinates = { id: "custom.test-loader", version: "1.0.0" };
  const descriptor = {
    ...manifest,
    ...coordinates,
    imports: ["react"],
    assets: [
      ...manifest.assets,
      { name: "screen.css", sha256: "b".repeat(64) },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation(() => Promise.resolve(Response.json(descriptor))),
  );
  const factory = vi.fn((require: (name: string) => unknown) => ({
    Page: require("react"),
  }));
  const scriptUrl = "/workspace-modules/custom.test-loader/1.0.0/screen.js";
  vi.doMock(scriptUrl, () => ({ createModule: factory }));
  const append = document.head.append.bind(document.head);
  const scripts: HTMLScriptElement[] = [];
  const styles: HTMLLinkElement[] = [];
  vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (
        node instanceof HTMLScriptElement ||
        node instanceof HTMLLinkElement
      ) {
        node.dataset.testWorkspace = "true";
        if (node instanceof HTMLScriptElement) scripts.push(node);
        else styles.push(node);
      }
    }
    append(...nodes);
  });
  const first = loadWorkspaceModule(coordinates);
  const failed = expect(first).rejects.toThrow("host failed");
  await vi.waitFor(() => expect(scripts).toHaveLength(1));
  expect(host).toHaveBeenCalledOnce();
  expect(styles).toHaveLength(1);
  expect(scripts[0].integrity).toMatch(/^sha256-/);
  expect(styles[0].integrity).toMatch(/^sha256-/);
  styles[0].dispatchEvent(new Event("load"));
  rejectHost(new Error("host failed"));
  await failed;
  expect(styles[0].isConnected).toBe(false);
  expect(factory).not.toHaveBeenCalled();
  scripts[0].dispatchEvent(new Event("error"));

  const retry = loadWorkspaceModule(coordinates);
  expect(loadWorkspaceModule(coordinates)).toBe(retry);
  await vi.waitFor(() => expect(scripts).toHaveLength(2));
  expect(styles).toHaveLength(2);
  styles[1].dispatchEvent(new Event("load"));
  scripts[1].dispatchEvent(new Event("load"));
  await expect(retry).resolves.toEqual({ Page: { host: true } });
  expect(factory).toHaveBeenCalledOnce();
  expect(styles[1].isConnected).toBe(true);
  expect(loadWorkspaceModule(coordinates)).toBe(retry);
  vi.doUnmock(scriptUrl);
});

it("removes a pending stylesheet when the script fails", async () => {
  const coordinates = { id: "custom.failed-script", version: "1.0.0" };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        ...manifest,
        ...coordinates,
        assets: [
          ...manifest.assets,
          { name: "screen.css", sha256: "b".repeat(64) },
        ],
      }),
    ),
  );
  const append = document.head.append.bind(document.head);
  let script: HTMLScriptElement | undefined;
  let style: HTMLLinkElement | undefined;
  vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLScriptElement) script = node;
      if (node instanceof HTMLLinkElement) style = node;
    }
    append(...nodes);
  });
  const result = loadWorkspaceModule(coordinates);
  const failure = expect(result).rejects.toThrow(
    "Could not load workspace module script",
  );
  await vi.waitFor(() => expect(script).toBeDefined());
  expect(style?.isConnected).toBe(true);
  script!.dispatchEvent(new Event("error"));
  await failure;
  expect(style?.isConnected).toBe(false);
});

it("recovers a failed Office helper import without retrying the manifest", async () => {
  const { dependencies } = await import("virtual:savia-workspace-modules");
  const name = "@/features/office/office-api";
  const first = vi
    .spyOn(dependencies, name)
    .mockRejectedValueOnce(new TypeError("Network failure"));
  const office = { id: "custom.personal-office-suite", version: "2.1.0" };
  try {
    const module = await loadWorkspaceModule(office);
    expect(first).toHaveBeenCalledOnce();
    expect(module.OfficeSuitePage).toBeTypeOf("function");
  } finally {
    first.mockRestore();
  }
});

it.each(
  [
    [{ name: "screen.js", sha256: "g".repeat(64) }],
    [{ name: "screen.js", sha256: "a".repeat(63) }],
    [{ name: "other.js", sha256: "a".repeat(64) }],
    [null],
    [],
    [manifest.assets[0], manifest.assets[0]],
  ].map((assets) => [assets]),
)(
  "rejects malformed or ambiguous module assets before fetching code: %j",
  async (assets) => {
    const append = vi.spyOn(document.head, "append");
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json({ ...manifest, assets })),
      );
      await expect(loadWorkspaceModule(release)).rejects.toThrow(
        "Invalid workspace module release",
      );
      expect(append).not.toHaveBeenCalled();
    } finally {
      append.mockRestore();
    }
  },
);

it("uses the compiled screen only for the matching immutable release", async () => {
  const { bundled } = await import("virtual:savia-workspace-modules");
  const screen = { PagesPage: () => null };
  const load = vi.fn().mockResolvedValue(screen);
  const signature = JSON.stringify([manifest, "PagesPage"]);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ...manifest,
        assets: [{ name: "screen.js", sha256: "b".repeat(64) }],
      }),
    )
    .mockResolvedValueOnce(Response.json(manifest));
  vi.stubGlobal("fetch", fetch);
  bundled[signature] = load;
  const append = vi
    .spyOn(document.head, "append")
    .mockImplementation((element) => {
      if (element instanceof HTMLScriptElement)
        queueMicrotask(() => element.dispatchEvent(new Event("error")));
    });
  try {
    await expect(loadWorkspaceModule(release, "PagesPage")).rejects.toThrow(
      "Could not load workspace module script",
    );
    const script = append.mock.calls[0]![0] as HTMLScriptElement;
    expect(script.integrity).toBe(
      "sha256-" + btoa(String.fromCharCode(0xbb).repeat(32)),
    );
    expect(script.src).toContain(
      `/workspace-modules/custom.personal-pages/${release.version}/screen.js`,
    );
    expect(load).not.toHaveBeenCalled();
    await expect(loadWorkspaceModule(release, "PagesPage")).resolves.toBe(
      screen,
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
  } finally {
    append.mockRestore();
    delete bundled[signature];
  }
});

it("uses the same verified Office release after a failed native import", async () => {
  const { bundled } = await import("virtual:savia-workspace-modules");
  const office = { id: "custom.personal-office-suite", version: "2.1.2" };
  const descriptor = { ...manifest, ...office };
  const signature = JSON.stringify([descriptor, "OfficeSuitePage"]);
  const load = vi.fn().mockRejectedValue(new TypeError("Network error"));
  const fetch = vi.fn().mockResolvedValue(Response.json(descriptor));
  vi.stubGlobal("fetch", fetch);
  bundled[signature] = load;
  const append = vi
    .spyOn(document.head, "append")
    .mockImplementation((element) => {
      if (element instanceof HTMLScriptElement)
        queueMicrotask(() => element.dispatchEvent(new Event("error")));
    });
  try {
    await expect(
      loadWorkspaceModule(office, "OfficeSuitePage"),
    ).rejects.toThrow("Could not load workspace module script");
    expect(load).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const script = append.mock.calls[0]![0] as HTMLScriptElement;
    expect(script.integrity).toBe(
      "sha256-" + btoa(String.fromCharCode(0xaa).repeat(32)),
    );
    expect(script.src).toContain(
      "/workspace-modules/custom.personal-office-suite/2.1.2/screen.js",
    );
  } finally {
    append.mockRestore();
    delete bundled[signature];
  }
});

it("shares one release check without evaluating other compiled screens", async () => {
  const { bundled } = await import("virtual:savia-workspace-modules");
  const release = { id: "custom.personal-pages", version: "2.1.1" };
  const descriptor = { ...manifest, ...release };
  const sidebar = JSON.stringify([descriptor, "PagesSidebar"]);
  const page = JSON.stringify([descriptor, "PagesPage"]);
  const simple = { PagesSidebar: () => null };
  const document = { PagesPage: () => null };
  const sidebarLoader = vi.fn().mockResolvedValue(simple);
  const pageLoader = vi.fn().mockResolvedValue(document);
  const fetch = vi.fn().mockResolvedValue(Response.json(descriptor));
  vi.stubGlobal("fetch", fetch);
  bundled[sidebar] = sidebarLoader;
  bundled[page] = pageLoader;
  try {
    const first = loadWorkspaceModule(release, "PagesSidebar");
    expect(loadWorkspaceModule(release, "PagesSidebar")).toBe(first);
    await expect(first).resolves.toBe(simple);
    expect(pageLoader).not.toHaveBeenCalled();
    await expect(loadWorkspaceModule(release, "PagesPage")).resolves.toBe(
      document,
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(sidebarLoader).toHaveBeenCalledOnce();
    expect(pageLoader).toHaveBeenCalledOnce();
  } finally {
    delete bundled[sidebar];
    delete bundled[page];
  }
});

it("rejects ambiguous dependency and asset lists before executing any code", async () => {
  const coordinates = { ...release, version: "2.1.9" };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ...manifest,
        ...coordinates,
        imports: ["react", "react"],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ...manifest,
        ...coordinates,
        assets: [...manifest.assets, ...manifest.assets],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const append = vi.spyOn(document.head, "append");
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(
        loadWorkspaceModule(coordinates, "AnotherSlot"),
      ).rejects.toThrow("Invalid workspace module release");
    }
    expect(append).not.toHaveBeenCalled();
  } finally {
    append.mockRestore();
  }
});
