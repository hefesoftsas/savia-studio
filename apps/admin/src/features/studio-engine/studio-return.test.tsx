import { cleanup, screen, waitFor } from "@testing-library/react";
import { render } from "./test/locale-test-render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import Root from "./app";
import { getListObjectsQueryKey } from "./generated/studio";
import { setStudioRuntime } from "./runtime";
import {
  clearStudioQueryCache,
  getStudioQueryClient,
  isStudioBootstrapped,
  setStudioQueryOwner,
  studioCacheOwner,
} from "./studio-query-cache";

const OWNER = studioCacheOwner("test-env", "user-1");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function bootstrapTransport(calls: string[]) {
  return async (path: string) => {
    calls.push(path);
    if (path.endsWith("/bootstrap")) return Response.json({});
    return Response.json({ error: "no" }, { status: 500 });
  };
}

beforeEach(() => {
  clearStudioQueryCache();
  setStudioQueryOwner(OWNER);
});

afterEach(() => {
  cleanup();
  clearStudioQueryCache();
  setStudioRuntime({ embedded: false });
  vi.restoreAllMocks();
});

describe("Studio regreso al mismo dominio", () => {
  it("blocks a revoked replica before rendering cached objects", () => {
    const client = getStudioQueryClient("tenant:0", OWNER);
    client.setQueryData(getListObjectsQueryKey(), {
      data: [{ name: "contacts", label: "Former contacts" }],
    });
    const transport = vi.fn();
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      transport,
      localWorkspace: {
        authorizationErrorOnOpen: "Revoked",
        store: { subscribeQueryChanges: () => () => {} },
      } as never,
    });
    render(
      <Root
        embedded
        queryClient={client}
        search="object=contacts&view=records"
      />,
    );
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText("Former contacts")).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it("shows local records after access is validated while bootstrap is still pending", async () => {
    const access = deferred<"ready">();
    const bootstrap = deferred<Response>();
    const prepareCachedRecords = vi.fn(() => access.promise);
    const object = {
      name: "contacts",
      label: "Contacts",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
    };
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/bootstrap") return bootstrap.promise;
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path.startsWith("/api/records/contacts?"))
        return Response.json({
          data: [{ id: "r1", name: "Cached contact" }],
          total: 1,
        });
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      transport,
      localWorkspace: {
        prepareCachedRecords,
        store: { subscribeQueryChanges: () => () => {} },
      } as never,
    });
    const client = getStudioQueryClient("tenant:0", OWNER);
    render(
      <Root
        embedded
        queryClient={client}
        search="object=contacts&view=records"
      />,
    );

    await waitFor(() =>
      expect(prepareCachedRecords).toHaveBeenCalledWith("contacts"),
    );
    expect(screen.queryByText("Cached contact")).toBeNull();
    access.resolve("ready");
    expect(await screen.findByText("Cached contact")).toBeVisible();
    expect(isStudioBootstrapped("tenant:0", OWNER)).toBe(false);
    bootstrap.resolve(Response.json({ ok: true }));
    await waitFor(() =>
      expect(isStudioBootstrapped("tenant:0", OWNER)).toBe(true),
    );
  });

  it("drops retained workspace queries after the replica is invalidated", async () => {
    const bootstrap = deferred<Response>();
    const client = getStudioQueryClient("tenant:0", OWNER);
    const queryKey = getListObjectsQueryKey();
    client.setQueryData(queryKey, {
      data: [
        {
          name: "old-collection",
          label: "Previously visible collection",
          description: "",
          config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
        },
      ],
    });
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/bootstrap") return bootstrap.promise;
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      transport,
      localWorkspace: {
        prepareCachedRecords: async () => "invalidated",
        store: { subscribeQueryChanges: () => () => {} },
      } as never,
    });
    render(
      <Root
        embedded
        queryClient={client}
        search="object=contacts&view=records"
      />,
    );

    await waitFor(() =>
      expect(transport).toHaveBeenCalledWith("/api/bootstrap", {
        method: "POST",
      }),
    );
    expect(client.getQueryData(queryKey)).toBeUndefined();
    expect(transport.mock.calls.some(([path]) => path === "/api/objects")).toBe(
      false,
    );
    bootstrap.resolve(Response.json({}));
    await waitFor(() =>
      expect(
        transport.mock.calls.some(([path]) => path === "/api/objects"),
      ).toBe(true),
    );
  });

  it("reutiliza el cliente conservado y no repite /bootstrap", async () => {
    const calls: string[] = [];
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      businessSetupEnabled: false,
      transport: bootstrapTransport(calls),
    });
    const shared = getStudioQueryClient("tenant:0", OWNER);
    shared.setQueryData(["probe"], { v: 1 });

    const first = render(<Root embedded queryClient={shared} />);
    await waitFor(() =>
      expect(calls.filter((path) => path.endsWith("/bootstrap"))).toHaveLength(
        1,
      ),
    );
    expect(isStudioBootstrapped("tenant:0", OWNER)).toBe(true);
    first.unmount();
    // Al salir no se vacía el cliente compartido.
    expect(shared.getQueryData(["probe"])).toEqual({ v: 1 });

    render(<Root embedded queryClient={shared} />);
    // Da tiempo a un posible segundo bootstrap antes de afirmar.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((path) => path.endsWith("/bootstrap"))).toHaveLength(1);
    expect(shared.getQueryData(["probe"])).toEqual({ v: 1 });
  });

  it("cierra la suscripción al espacio local al salir", async () => {
    const calls: string[] = [];
    const unsubscribe = vi.fn();
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      businessSetupEnabled: false,
      transport: bootstrapTransport(calls),
      localWorkspace: {
        store: { subscribeQueryChanges: () => unsubscribe },
      } as never,
    });
    const shared = getStudioQueryClient("tenant:0", OWNER);
    const mounted = render(<Root embedded queryClient={shared} />);
    await waitFor(() =>
      expect(calls.filter((path) => path.endsWith("/bootstrap"))).toHaveLength(
        1,
      ),
    );
    mounted.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    // El cliente conservado sigue intacto tras cerrar suscripciones.
    expect(shared.getQueryData(["probe"])).toBeUndefined();
  });
});
