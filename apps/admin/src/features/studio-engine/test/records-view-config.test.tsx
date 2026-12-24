// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React from "react";
import { useStore } from "ra-core";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import Root from "../app";
import { getStudioRuntime, setStudioRuntime } from "../runtime";
import { getSessionGeneration } from "@/auth/session-scope";
import * as mobileHooks from "@/hooks/use-mobile";
import { createStudioQueryClient } from "../studio-query-cache";
import { getListObjectsQueryKey } from "../generated/studio";
import { makeConfig } from "@savia/studio-shared/metadata";
import type { ScreenMenuLayout } from "@savia/studio-shared/screen-menu-layout";
import { toast } from "sonner";
import { openLocalStore } from "@/local-data/store";
import { createLocalTransport } from "@/local-data/transport";

// Studio route changes can wait for data and a Suspense boundary before the
// destination is interactive. These assertions check behavior, not latency.
const studioViewWait = { timeout: 5000 };

async function findViewConfigPanel() {
  // The pending dialog can be dismissed before the drawer code arrives.
  await screen.findByRole(
    "button",
    { name: "Cerrar configuración" },
    studioViewWait,
  );
  return screen.getByRole("dialog", { name: "Configurar vista" });
}

afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  setStudioRuntime({ embedded: false });
});

const agencyProfiles = {
  name: "agency_profiles",
  label: "Perfiles de agencia",
  description: "",
  config: makeConfig({
    displayName: { type: "Textbox", label: "organization · displayName" },
    shortName: { type: "Textbox", label: "organization · shortName" },
    email: { type: "Textbox", label: "channels · email" },
    internalId: { type: "Textbox", label: "administration · id" },
  }),
};
const sourceAgencyProfiles = {
  ...agencyProfiles,
  config: {
    ...agencyProfiles.config,
    studio: {
      collection: {
        sourceId: "agency-network",
        resource: "agency-profiles",
        kind: "domain" as const,
        domain: "agency-network",
        collection: "agency-profiles",
        capabilities: {
          list: true,
          read: true,
          create: true,
          update: true,
          delete: false,
          schema: false,
          customFields: false,
          filter: true,
          sort: true,
        },
      },
    },
  },
};
const studioAgencyProfiles = {
  ...sourceAgencyProfiles,
  config: {
    ...sourceAgencyProfiles.config,
    studio: {
      ...sourceAgencyProfiles.config.studio,
      collection: {
        ...sourceAgencyProfiles.config.studio!.collection!,
        kind: "crm" as const,
      },
    },
  },
};

const hubspotContacts = {
  name: "hubspot_contacts",
  label: "Contactos",
  description: "",
  count: 0,
  config: {
    ...makeConfig({ firstname: { type: "Textbox", label: "Nombre" } }),
    studio: {
      collection: {
        ...studioAgencyProfiles.config.studio.collection,
        kind: "crm" as const,
        sourceId: "hubspot",
        resource: "contacts",
        capabilities: {
          ...studioAgencyProfiles.config.studio.collection.capabilities,
          search: true,
          filter: false,
          sort: false,
        },
      },
    },
  },
};

it.each(["table", "editor"])(
  "confirms an offline save and queues deletion of an unversioned record from the %s",
  async (surface) => {
    // Load the lazy editor and table before the test waits for their controls.
    await Promise.all([
      import("../collection-record-form"),
      import("../records"),
    ]);
    const object = {
      name: "local_records",
      label: "Registros locales",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    };
    const store = await openLocalStore(crypto.randomUUID());
    const success = vi.spyOn(toast, "success");
    const error = vi.spyOn(toast, "error");
    const offline = vi
      .spyOn(window.navigator, "onLine", "get")
      .mockReturnValue(false);
    try {
      await store.refreshManifest([
        {
          name: object.name,
          object,
          capability: "read-write",
          schemaVersion: 1,
        },
      ]);
      await store.applyPull(object.name, {
        documents: [],
        hasMore: false,
        cursor: "seed",
      });
      const network = vi.fn(async (path: string) => {
        if (path.startsWith(`/api/records/${object.name}`))
          throw new Error("Fixture record requests must be served locally");
        if (path === "/api/objects") return Response.json({ data: [object] });
        if (path === "/api/bootstrap") return Response.json({ ok: true });
        return Response.json({ data: [], total: 0 });
      });
      const syncNow = vi.fn(async () => {});
      const transport = createLocalTransport(store, network, syncNow);
      setStudioRuntime({
        embedded: true,
        businessSetupEnabled: false,
        apiBasePath: "/v1/studio/999",
        transport,
        localWorkspace: {
          scope: store.scope,
          store,
          transport,
          syncNow,
          requestSync: vi.fn(),
          resolveBundle: vi.fn(),
          close: vi.fn(),
        },
      });
      const client = createStudioQueryClient();
      const root = (search: string) => (
        <Root embedded search={search} queryClient={client} />
      );
      const view = render(root(`object=${object.name}&view=create`));
      fireEvent.input(await screen.findByLabelText("Nombre"), {
        target: { value: "Registro de prueba" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
      await waitFor(() => expect(success).toHaveBeenCalled());
      expect
        .soft(success)
        .toHaveBeenCalledWith(
          "Guardado en este dispositivo · sincronización pendiente",
        );
      const [created] = await store.db.outbox.toArray();
      expect(created).toMatchObject({
        action: "create",
        data: { name: "Registro de prueba" },
      });
      expect(
        (await store.get(object.name, created.id))?._version,
      ).toBeUndefined();

      if (surface === "table") {
        fireEvent.click(
          await screen.findByRole(
            "button",
            { name: "Eliminar Registro de prueba" },
            studioViewWait,
          ),
        );
        const confirm = await screen.findByRole("dialog", {
          name: "Eliminar Registro de prueba",
        });
        fireEvent.click(
          within(confirm).getByRole("button", { name: "Mover a papelera" }),
        );
      } else {
        view.rerender(
          root(`object=${object.name}&view=edit&record=${created.id}`),
        );
        fireEvent.click(
          await screen.findByRole("button", { name: "Mover a papelera" }),
        );
        await screen.findByText("¿Mover este registro a la papelera?");
        fireEvent.click(
          screen.getByRole("button", { name: "Mover a papelera" }),
        );
      }
      await waitFor(() =>
        expect(success).toHaveBeenCalledWith(
          "Movido a la papelera en este dispositivo · sincronización pendiente",
        ),
      );
      const mutations = await store.db.outbox.orderBy("sequence").toArray();
      expect(mutations.map(({ action, id }) => [action, id])).toEqual([
        ["create", created.id],
        ["delete", created.id],
      ]);
      expect((await store.get(object.name, created.id))?.deleted_at).toEqual(
        expect.any(String),
      );
      if (surface === "table") {
        fireEvent.click(
          await screen.findByRole("button", { name: "Papelera" }),
        );
        fireEvent.click(
          await screen.findByRole("button", {
            name: "Restaurar Registro de prueba",
          }),
        );
        const confirm = await screen.findByRole("dialog", {
          name: "Restaurar Registro de prueba",
        });
        fireEvent.click(
          within(confirm).getByRole("button", { name: "Restaurar" }),
        );
        await waitFor(() =>
          expect(error).toHaveBeenCalledWith(
            "Hay cambios locales pendientes. Sincroniza o resuelve los conflictos antes de restaurar.",
          ),
        );
        expect(await store.db.outbox.orderBy("sequence").toArray()).toEqual(
          mutations,
        );
      }
      expect(
        network.mock.calls.filter(([path]) =>
          path.startsWith(`/api/records/${object.name}`),
        ),
      ).toEqual([]);
    } finally {
      cleanup();
      offline.mockRestore();
      success.mockRestore();
      error.mockRestore();
      await store.destroy();
    }
  },
);

it("keeps configuration entry in the view controls instead of duplicating it in the record header", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [] });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const records = await screen.findByRole(
    "region",
    { name: "Registros de Perfiles de agencia" },
    { timeout: 5000 },
  );
  expect(
    screen.getByRole("button", { name: "Configurar vista" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Configurar" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Nuevo" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Nuevo registro" }),
  ).not.toBeInTheDocument();
  expect(within(records).getByText("Savia")).toBeVisible();
  expect(
    screen.queryByRole("checkbox", { name: "Seleccionar página" }),
  ).not.toBeInTheDocument();
});

it.each(["modal", "page"] as const)(
  "keeps a pending record edit open on %s dismissal until the save settles",
  async (surface) => {
    let finishSave!: (response: Response) => void;
    const pendingSave = new Promise<Response>((resolve) => {
      finishSave = resolve;
    });
    const save = vi.fn();
    const success = vi
      .spyOn(toast, "success")
      .mockImplementation(() => "saved");
    const object = {
      ...agencyProfiles,
      ...(surface === "page"
        ? {
            config: {
              ...agencyProfiles.config,
              studio: {
                ...agencyProfiles.config.studio,
                screen: { editMode: "page" as const },
              },
            },
          }
        : {}),
    };
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path, init) => {
        if (path === "/api/objects") return Response.json({ data: [object] });
        if (path === "/api/views/agency_profiles")
          return Response.json({ data: [], default: null });
        if (path === "/api/records/agency_profiles/1") {
          if (init?.method === "PATCH") {
            save();
            return pendingSave;
          }
          return Response.json({
            data: { id: "1", displayName: "Original", _version: 1 },
          });
        }
        if (path.startsWith("/api/records/agency_profiles?"))
          return Response.json({
            data: [{ id: "1", displayName: "Original", _version: 1 }],
            total: 1,
          });
        return Response.json({ data: {} });
      },
    });

    try {
      render(
        <Root
          embedded
          search="object=agency_profiles&view=edit&record=1"
          queryClient={createStudioQueryClient()}
        />,
      );
      const name = await screen.findByLabelText(/displayName/i);
      fireEvent.change(name, { target: { value: "Edited" } });
      fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());

      if (surface === "modal") {
        fireEvent.keyDown(document, { key: "Escape" });
        expect(screen.getByRole("dialog")).toBeVisible();
        expect(screen.getByRole("button", { name: /cerrar/i })).toBeDisabled();
      } else {
        const back = screen.getByRole("button", { name: /Volver a/ });
        expect(back).toBeDisabled();
        fireEvent.click(back);
        expect(screen.getByLabelText(/displayName/i)).toHaveValue("Edited");
      }

      await act(async () => {
        finishSave(
          Response.json({
            data: { id: "1", displayName: "Edited", _version: 2 },
          }),
        );
      });
      await waitFor(() =>
        expect(success).toHaveBeenCalledWith("Cambios guardados"),
      );
      if (surface === "modal")
        await waitFor(() =>
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
        );
      else
        await waitFor(() =>
          expect(
            screen.queryByLabelText(/displayName/i),
          ).not.toBeInTheDocument(),
        );
    } finally {
      finishSave(
        Response.json({
          data: { id: "1", displayName: "Edited", _version: 2 },
        }),
      );
      success.mockRestore();
    }
  },
);

it.each([false, true])(
  "keeps a draft through a version conflict and reapplies only edited fields (overlap: %s)",
  async (overlap) => {
    let stored = {
      id: "1",
      name: "Original title",
      displayName: "Original name",
      email: "original@example.test",
      _version: 1,
    };
    const patches: Record<string, unknown>[] = [];
    const concurrentEdit = () => {
      stored = {
        ...stored,
        name: "Server title",
        displayName: overlap ? "Server name" : stored.displayName,
        email: "server@example.test",
        _version: 2,
      };
    };
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path, init) => {
        if (path === "/api/objects")
          return Response.json({ data: [agencyProfiles] });
        if (path === "/api/views/agency_profiles")
          return Response.json({ data: [], default: null });
        if (path === "/api/records/agency_profiles/1") {
          if (init?.method !== "PATCH") return Response.json({ data: stored });
          const patch = JSON.parse(String(init.body));
          patches.push(patch);
          if (patches.length === 1 && !overlap) concurrentEdit();
          if (patches.length === 2 && overlap) {
            stored = {
              ...stored,
              displayName: "Newer server name",
              email: "newer@example.test",
              _version: 3,
            };
          }
          if (patch._version !== stored._version)
            return Response.json(
              { error: "Version conflict" },
              { status: 409 },
            );
          stored = { ...stored, ...patch, _version: stored._version + 1 };
          return Response.json({ data: stored });
        }
        if (path.startsWith("/api/records/agency_profiles?"))
          return Response.json({ data: [stored], total: 1 });
        return Response.json({ data: {} });
      },
    });

    const queryClient = createStudioQueryClient();
    render(
      <Root
        embedded
        search="object=agency_profiles&view=edit&record=1"
        queryClient={queryClient}
      />,
    );
    const name = await screen.findByLabelText(/displayName/i);
    fireEvent.change(name, { target: { value: "My draft" } });
    if (overlap) {
      concurrentEdit();
      act(() => {
        queryClient.setQueryData(["open-record", "agency_profiles", "1"], {
          data: stored,
        });
      });
      await screen.findByRole("dialog", { name: "Server title" });
    }
    fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));

    expect(await screen.findByText("server@example.test")).toBeVisible();
    if (overlap) expect(screen.getByText("Server name")).toBeVisible();
    expect(name).toHaveValue("My draft");
    expect(patches).toHaveLength(1);
    expect(patches[0]?._version).toBe(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Guardar mis cambios" }),
    );
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ displayName: "My draft", _version: 2 });
    if (overlap) {
      expect(await screen.findByText("Newer server name")).toBeVisible();
      expect(name).toHaveValue("My draft");
      fireEvent.click(
        screen.getByRole("button", { name: "Guardar mis cambios" }),
      );
      await waitFor(() => expect(patches).toHaveLength(3));
      expect(patches[2]).toEqual({ displayName: "My draft", _version: 3 });
    }
    expect(stored).toMatchObject({
      displayName: "My draft",
      email: overlap ? "newer@example.test" : "server@example.test",
      _version: overlap ? 4 : 3,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
);

it("confirms an interrupted record save and associates its queued attachment without another write", async () => {
  const object = {
    ...agencyProfiles,
    config: makeConfig({
      ...agencyProfiles.config.fields,
      evidence: { type: "R2Attachment", label: "Evidence" },
    }),
  };
  let stored = {
    id: "1",
    displayName: "Original name",
    email: "original@example.test",
    _version: 1,
  };
  const patch = vi.fn();
  const upload = vi.fn();
  const attach = vi.fn();
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path, init) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path === "/api/views/agency_profiles")
        return Response.json({ data: [], default: null });
      if (
        path === "/api/file-drafts/agency_profiles" &&
        init?.method === "POST"
      ) {
        upload(init.body);
        return Response.json({
          data: {
            id: "draft-1",
            name: "evidence.pdf",
            mime: "application/pdf",
            size: 8,
            field: "evidence",
            version: 1,
            expiresAt: "2099-01-01T00:00:00Z",
          },
        });
      }
      if (
        path === "/api/file-drafts/draft-1/attach" &&
        init?.method === "POST"
      ) {
        attach(JSON.parse(String(init.body)));
        return Response.json({ data: { id: "draft-1" } });
      }
      if (
        path.startsWith("/api/file-drafts/") ||
        path.startsWith("/api/files/")
      )
        return Response.json({ data: [] });
      if (path === "/api/records/agency_profiles/1") {
        if (init?.method !== "PATCH") return Response.json({ data: stored });
        const input = JSON.parse(String(init.body));
        patch(input);
        stored = {
          ...stored,
          displayName: input.displayName,
          email: "saved-on-server@example.test",
          _version: stored._version + 1,
        };
        return Response.json({ error: "Request timed out" }, { status: 408 });
      }
      if (path.startsWith("/api/records/agency_profiles?"))
        return Response.json({ data: [stored], total: 1 });
      return Response.json({ data: {} });
    },
  });

  render(
    <Root
      embedded
      search="object=agency_profiles&view=edit&record=1"
      queryClient={createStudioQueryClient()}
    />,
  );
  fireEvent.change(await screen.findByLabelText(/displayName/i), {
    target: { value: "Saved draft" },
  });
  fireEvent.change(await screen.findByTestId("file-picker-input"), {
    target: {
      files: [
        new File(["evidence"], "evidence.pdf", { type: "application/pdf" }),
      ],
    },
  });
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Guardar registro" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(patch).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledOnce();
  expect(attach).toHaveBeenCalledExactlyOnceWith({ recordId: "1", version: 1 });
  expect(stored).toMatchObject({
    displayName: "Saved draft",
    email: "saved-on-server@example.test",
    _version: 2,
  });
});

it("uses the saved column selection on the first commit after returning", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({
        data: [],
        defaultRevision: "v1",
        default: {
          config: {
            columns: ["displayName"],
            columnAliases: { displayName: "Saved label" },
          },
        },
      });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "one",
            displayName: "Visible profile",
            email: "hidden@example.test",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  const queryClient = createStudioQueryClient();
  const page = (
    <Root
      embedded
      queryClient={queryClient}
      search="object=agency_profiles&view=records"
    />
  );
  const first = render(page);
  await screen.findByText("Visible profile");
  await within(screen.getByRole("table")).findByText("Saved label");
  first.unmount();
  const commits: string[] = [];
  render(
    <React.Profiler
      id="return"
      onRender={() => {
        const table = document.querySelector(".records-table table");
        if (table) commits.push(table.textContent ?? "");
      }}
    >
      {page}
    </React.Profiler>,
  );
  await screen.findByText("Visible profile");
  expect(commits[0]).toContain("Saved label");
  expect(commits.join(" ")).not.toContain("hidden@example.test");
  expect(
    transport.mock.calls.filter(
      ([path]) => path === "/api/views/agency_profiles",
    ),
  ).toHaveLength(1);
});

it("updates row action labels on locale changes without losing selection or scroll", async () => {
  function LocaleSwitch() {
    const [, setLocale] = useStore<string>("locale");
    return <button onClick={() => setLocale("en")}>Switch to English</button>;
  }
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [{ id: "agency-1", displayName: "Savia" }],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  render(
    <>
      <LocaleSwitch />
      <Root
        embedded
        queryClient={createStudioQueryClient()}
        search="object=agency_profiles&view=records"
      />
    </>,
  );
  const action = await screen.findByRole(
    "button",
    { name: "Eliminar Savia" },
    studioViewWait,
  );
  const checkbox = within(action.closest("tr")!).getByRole("checkbox");
  fireEvent.click(checkbox);
  expect(checkbox).toBeChecked();
  const viewport = action.closest('[data-slot="table-container"]')!;
  viewport.scrollTop = 100;
  fireEvent.click(screen.getByText("Switch to English"));
  await waitFor(() => expect(action).toHaveAccessibleName("Delete Savia"));
  expect(action).toBeVisible();
  expect(checkbox).toBeChecked();
  expect(viewport.scrollTop).toBe(100);
  expect(
    transport.mock.calls.filter(([path]) =>
      path.startsWith("/api/records/agency_profiles"),
    ),
  ).toHaveLength(1);
});

it("updates a selected row and its action label after a same-size refresh", async () => {
  let displayName = "Original profile";
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [{ id: "agency-1", displayName }],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  const queryClient = createStudioQueryClient();
  render(
    <Root
      embedded
      queryClient={queryClient}
      search="object=agency_profiles&view=records"
    />,
  );
  const original = await screen.findByText(displayName);
  const row = original.closest("tr")!;
  const open = within(row).getByRole("button", {
    name: "Abrir Original profile",
  });
  expect(open.parentElement?.tagName).toBe("TD");
  const checkbox = within(row).getByRole("checkbox");
  fireEvent.click(checkbox);
  expect(checkbox).toBeChecked();
  displayName = "Updated profile";
  await act(async () => {
    await queryClient.invalidateQueries({
      queryKey: ["agency_profiles", "getList"],
    });
  });
  expect(await screen.findByText(displayName)).toBeVisible();
  expect(screen.queryByText("Original profile")).toBeNull();
  expect(open).toHaveAccessibleName("Abrir Updated profile");
  expect(
    within(row).getByRole("button", { name: "Eliminar Updated profile" }),
  ).toBeVisible();
  expect(checkbox).toBeChecked();
});

it("retains the loaded record table when a same-scope refresh fails transiently", async () => {
  let recordReads = 0;
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles")) {
      recordReads += 1;
      if (recordReads > 1) throw new Error("Temporary record refresh failure");
      return Response.json({
        data: [{ id: "agency-1", displayName: "Savia" }],
        total: 1,
      });
    }
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  const queryClient = createStudioQueryClient();

  render(
    <Root
      embedded
      queryClient={queryClient}
      search="object=agency_profiles&view=records"
    />,
  );
  expect(await screen.findByText("Savia")).toBeVisible();
  expect(recordReads).toBe(1);

  void queryClient.invalidateQueries({ refetchType: "active" });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Temporary record refresh failure",
  );
  await waitFor(() => expect(recordReads).toBe(2));
  expect(screen.getByText("Savia")).toBeVisible();
});

it("hides cached record rows after a same-scope 403 refresh", async () => {
  let recordReads = 0;
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles")) {
      recordReads += 1;
      if (recordReads > 1)
        return Response.json(
          { message: "Permission revoked" },
          { status: 403 },
        );
      return Response.json({
        data: [{ id: "agency-1", displayName: "Savia" }],
        total: 1,
      });
    }
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  const queryClient = createStudioQueryClient();

  render(
    <Root
      embedded
      queryClient={queryClient}
      search="object=agency_profiles&view=records"
    />,
  );
  expect(await screen.findByText("Savia")).toBeVisible();
  expect(recordReads).toBe(1);

  void queryClient.invalidateQueries({ refetchType: "active" });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /403|forbidden|permission/i,
  );
  await waitFor(() => expect(recordReads).toBe(2));
  await waitFor(() =>
    expect(screen.queryByText("Savia")).not.toBeInTheDocument(),
  );
});

it("shows CRM as the first icon-only records column", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [studioAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
            _crmLinks: [
              {
                provider: "hubspot",
                label: "Contacto en HubSpot",
                url: "https://app.hubspot.com/contacts/51969008/record/0-1/247951049777",
              },
            ],
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  expect(within(records).getByText("Savia")).toBeVisible();
  const headers = within(records).getAllByRole("columnheader");
  expect(headers[0]).toHaveTextContent("CRM");
  const originLink = within(records).getByRole("link", {
    name: "Contacto en HubSpot",
  });
  expect(originLink.querySelector("svg")).not.toBeNull();
  expect(originLink.querySelector("span")).toBeNull();
});

it("lets CRM users hide the integration column from the table designer", async () => {
  let revision = 1;
  let savedConfig: Record<string, unknown> | null = {
    columns: [
      "__crm_integration",
      "displayName",
      "shortName",
      "email",
      "internalId",
    ],
    columnOrder: [
      "__crm_integration",
      "displayName",
      "shortName",
      "email",
      "internalId",
    ],
    columnAliases: {},
  };
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [studioAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({
        data: [],
        default: savedConfig ? { config: savedConfig } : null,
        defaultRevision: String(revision),
      });
    if (
      path === "/api/views/agency_profiles/default" &&
      init?.method === "PUT"
    ) {
      savedConfig = JSON.parse(String(init.body)).config;
      return Response.json({
        data: { config: savedConfig, revision: String(++revision) },
      });
    }
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
            _crmLinks: [
              {
                provider: "hubspot",
                label: "Contacto en HubSpot",
                url: "https://app.hubspot.com/contacts/51969008/record/0-1/247951049777",
              },
            ],
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );
  const panel = await findViewConfigPanel();
  const visibility = within(panel).getByRole("switch", {
    name: "Visible CRM",
  });
  expect(visibility).toHaveAttribute("aria-checked", "true");
  fireEvent.click(visibility);
  expect(visibility).toHaveAttribute("aria-checked", "false");

  fireEvent.click(
    within(panel).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() =>
    expect(savedConfig?.columns).not.toContain("__crm_integration"),
  );
});

it("opens a stale record URL through the collection currently visible", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [] });
    if (path === "/api/records/agency_profiles/12")
      return Response.json({
        data: {
          id: "12",
          displayName: "Agencia Norte",
          shortName: "AN",
          email: "norte@savia.test",
          internalId: "profile-12",
        },
      });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "12",
            displayName: "Agencia Norte",
            shortName: "AN",
            email: "norte@savia.test",
            internalId: "profile-12",
          },
        ],
        total: 1,
      });
    if (path === "/api/records/clientes/12")
      return Response.json(
        { error: "El registro no existe." },
        { status: 404 },
      );
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=clientes&view=records&record=12" />);

  expect(await screen.findByText("Agencia Norte")).toBeVisible();
  await waitFor(() =>
    expect(
      transport.mock.calls.some(
        ([path]) => path === "/api/records/agency_profiles/12",
      ),
    ).toBe(true),
  );
  expect(
    screen.queryByRole("heading", { name: "Registro no disponible" }),
  ).not.toBeInTheDocument();
});

it("opens a record link with punctuation without changing its identifier", async () => {
  const object = { ...agencyProfiles, name: "orders", label: "Orders" };
  const record = { id: "order#2026", displayName: "Order from Pages" };
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (path === "/api/records/orders/order%232026")
      return Response.json({ data: record });
    if (path.startsWith("/api/record-detail/orders/order%232026?"))
      return Response.json({ data: { record, relations: [] } });
    if (path.startsWith("/api/records/orders/"))
      return Response.json({ error: "Record not found" }, { status: 404 });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({ embedded: true, tenantId: 24, transport });
  const search = new URLSearchParams({ object: "orders", record: record.id });
  render(<Root embedded search={search.toString()} />);

  expect(
    await screen.findByText("Order from Pages", {}, studioViewWait),
  ).toBeVisible();
  expect(
    transport.mock.calls.some(([path]) =>
      path.startsWith("/api/record-detail/orders/order%232026?"),
    ),
  ).toBe(true);
});

it("does not open the same record ID in another collection when the linked collection is unavailable", async () => {
  const object = { ...agencyProfiles, name: "orders", label: "Orders" };
  const navigate = vi.fn();
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (path === "/api/records/orders/12")
      return Response.json({
        data: { id: "12", displayName: "Unrelated order" },
      });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({ embedded: true, tenantId: 24, transport, navigate });
  render(<Root embedded search="object=missing&view=records&record=12" />);

  expect(
    await screen.findByRole("heading", { name: "Registro no disponible" }),
  ).toBeVisible();
  expect(
    transport.mock.calls.some(([path]) => path === "/api/records/orders/12"),
  ).toBe(false);
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Volver a la lista" }));
  expect(navigate).toHaveBeenCalledWith("object=orders&view=records", false);
});

it.each(["records", "create", "designer", "remove-screen"])(
  "keeps a missing collection link out of unrelated collections in %s",
  async (view) => {
    const other = {
      ...agencyProfiles,
      name: "orders",
      label: "Unrelated orders",
    };
    const navigate = vi.fn();
    const transport = vi.fn(async (path: string) =>
      Response.json({ data: path === "/api/objects" ? [other] : [], total: 0 }),
    );
    setStudioRuntime({ embedded: true, tenantId: 24, transport, navigate });
    render(<Root embedded search={`object=missing&view=${view}`} />);

    expect(
      await screen.findByRole("heading", { name: "Colección no disponible" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: /Unrelated orders/ }),
    ).not.toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(
      transport.mock.calls.some(([path]) =>
        path.startsWith("/api/records/orders"),
      ),
    ).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Gestionar pantallas" }),
    );
    expect(navigate).toHaveBeenNthCalledWith(1, "view=screens", false);
  },
);

it("does not infer a collection for a record link with no collection identifier", async () => {
  const other = {
    ...agencyProfiles,
    name: "clientes",
    label: "Unrelated contacts",
  };
  const navigate = vi.fn();
  const transport = vi.fn(async (path: string) =>
    Response.json({ data: path === "/api/objects" ? [other] : [], total: 0 }),
  );
  setStudioRuntime({ embedded: true, tenantId: 24, transport, navigate });
  render(<Root embedded search="view=records&record=12" />);

  expect(
    await screen.findByRole("heading", { name: "Registro no disponible" }),
  ).toBeVisible();
  expect(
    transport.mock.calls.some(([path]) =>
      path.startsWith("/api/records/clientes"),
    ),
  ).toBe(false);
  expect(navigate).not.toHaveBeenCalled();
});

it.each([
  {
    status: 409,
    code: "HUBSPOT_CONNECTION_UNAVAILABLE",
    object: hubspotContacts,
  },
  { status: 410, code: "RECORD_GONE", object: agencyProfiles },
])(
  "discards a cached record after a definitive $status response",
  async ({ status, code, object }) => {
    const collection = object.name;
    const queryClient = createStudioQueryClient();
    const queryKey = ["open-record", collection, "12"];
    const detailKey = ["record-detail", collection, "12", 1];
    const apiBasePath = "/v1/studio/24";
    const relationScope = [apiBasePath, 24, collection, "12"];
    const metadataKey = ["record-links", "meta", ...relationScope, 1];
    const savedLinksPage = ["record-links", ...relationScope, 2, "all"];
    queryClient.setQueryData(savedLinksPage, { data: [] });
    const currentRecord = {
      id: "12",
      firstname: "Previous record",
      name: "Previous record",
    };
    const freshRecord = {
      id: "12",
      firstname: "Current record",
      name: "Current record",
    };
    const recordRequest = vi
      .fn()
      .mockImplementationOnce(() => Response.json({ data: currentRecord }))
      .mockImplementationOnce(() =>
        Response.json(
          { error: { code, message: "Record unavailable" } },
          { status },
        ),
      )
      .mockImplementationOnce(() =>
        Response.json({ error: "Temporary read failure" }, { status: 503 }),
      )
      .mockImplementationOnce(() => Response.json({ data: freshRecord }));
    const readDetails = vi.fn(() => {
      const record =
        recordRequest.mock.calls.length === 1 ? currentRecord : freshRecord;
      return Response.json({ data: { record, relations: [] } });
    });
    if (object === hubspotContacts)
      queryClient.setQueryData(detailKey, {
        data: {
          record: { ...currentRecord, firstname: "Older record" },
          relations: [],
        },
      });
    setStudioRuntime({
      embedded: true,
      apiBasePath,
      tenantId: 24,
      transport: async (path) => {
        if (path === "/api/objects") return Response.json({ data: [object] });
        if (path === `/api/records/${collection}/12`) return recordRequest();
        if (path.startsWith(`/api/record-detail/${collection}/12?`))
          return readDetails();
        return Response.json({ data: [], total: 0 });
      },
    });
    render(
      <Root
        embedded
        search={`object=${collection}&view=records&record=12`}
        queryClient={queryClient}
      />,
    );
    expect(
      await screen.findByRole("heading", { name: "Previous record" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(queryClient.getQueryData(metadataKey)).toBeDefined(),
    );
    if (object === hubspotContacts) expect(readDetails).not.toHaveBeenCalled();
    else
      await waitFor(() =>
        expect(queryClient.getQueryData(detailKey)).toBeDefined(),
      );
    const refresh = () =>
      act(async () => queryClient.invalidateQueries({ queryKey }));
    await refresh();
    expect(await screen.findByText("Record unavailable")).toBeVisible();
    expect(screen.queryAllByText("Previous record")).toHaveLength(0);
    expect(queryClient.getQueryData(queryKey)).toBeUndefined();
    expect(queryClient.getQueryData(detailKey)).toBeUndefined();
    expect(queryClient.getQueryData(metadataKey)).toBeUndefined();
    expect(queryClient.getQueryData(savedLinksPage)).toBeUndefined();
    await refresh();
    expect(await screen.findByText("Temporary read failure")).toBeVisible();
    expect(screen.queryAllByText("Previous record")).toHaveLength(0);
    await refresh();
    expect(
      await screen.findByRole("heading", { name: "Current record" }),
    ).toBeVisible();
    if (object === hubspotContacts) expect(readDetails).not.toHaveBeenCalled();
  },
);

it("retries catalog verification without changing a saved record link", async () => {
  const object = { ...agencyProfiles, name: "orders", label: "Orders" };
  const record = { id: "12", displayName: "Linked order" };
  const navigate = vi.fn();
  let catalogReads = 0;
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") {
      if (++catalogReads === 1)
        return Response.json({ error: "Catalog unavailable" }, { status: 503 });
      return Response.json({ data: [object] });
    }
    if (path === "/api/records/orders/12")
      return Response.json({ data: record });
    if (path.startsWith("/api/record-detail/orders/12?"))
      return Response.json({ data: { record, relations: [] } });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({ embedded: true, tenantId: 24, transport, navigate });
  render(<Root embedded search="object=orders&view=records&record=12" />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Catalog unavailable",
  );
  expect(
    transport.mock.calls.some(([path]) => path === "/api/records/orders/12"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Linked order")).toBeVisible();
  expect(catalogReads).toBe(2);
  expect(navigate).not.toHaveBeenCalled();
});

it("replaces a stale collection name in an embedded record URL", async () => {
  const navigate = vi.fn();
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [] });
    if (path === "/api/records/agency_profiles/12")
      return Response.json({
        data: {
          id: "12",
          displayName: "Agencia Norte",
          shortName: "AN",
          email: "norte@savia.test",
          internalId: "profile-12",
        },
      });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: [], total: 0 });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
    navigate,
  });

  render(<Root embedded search="object=clientes&view=records&record=12" />);

  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(
      "object=agency_profiles&view=records&record=12",
      true,
    ),
  );
});

it("opens the CSV importer scoped to the current native screen", async () => {
  const contacts = { ...agencyProfiles, name: "contacts", label: "Contactos" };
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport: async (path) => {
      if (path === "/api/objects")
        return Response.json({ data: [agencyProfiles, contacts] });
      return Response.json({ data: [], total: 0 });
    },
  });
  render(<Root embedded search="object=contacts&view=records" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Importar" }, studioViewWait),
  );
  const upload = await screen.findByLabelText(
    "Seleccionar CSV",
    {},
    studioViewWait,
  );
  expect(upload).toHaveAttribute("accept", ".csv,text/csv");
  const drawer = screen.getByRole("dialog", { name: "Importar" });
  expect(drawer).toHaveTextContent("Contactos");
  expect(drawer).not.toHaveTextContent("Perfiles de agencia");
});

it("offers a CSV export for Agency profiles", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: [], total: 0 });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  expect(
    await screen.findByRole("button", { name: "Exportar a CSV" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Importar" }),
  ).not.toBeInTheDocument();
});

it("prevents duplicate CSV downloads and waits for Retry-After", async () => {
  let finishExport!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finishExport = resolve;
  });
  const download = vi.fn(async () => pending);
  const reportError = vi
    .spyOn(toast, "error")
    .mockImplementation(() => "export-error");
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      if (path === "/api/objects")
        return Response.json({ data: [sourceAgencyProfiles] });
      if (path.startsWith("/api/export/agency_profiles?")) return download();
      return Response.json({ data: [], total: 0 });
    },
  });
  try {
    render(<Root embedded search="object=agency_profiles&view=records" />);
    const button = await screen.findByRole("button", {
      name: "Exportar a CSV",
    });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(download).toHaveBeenCalledOnce();
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(click).not.toHaveBeenCalled();

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-03T12:00:00Z"));
    await act(async () => {
      finishExport(
        Response.json(
          { error: "HubSpot limit reached" },
          {
            status: 429,
            headers: { "Retry-After": "30" },
          },
        ),
      );
    });
    expect(reportError).toHaveBeenCalledWith("HubSpot limit reached", {
      description: expect.stringContaining("Puedes reintentar a partir de"),
    });
    act(() => vi.advanceTimersByTime(29_999));
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "false");
    fireEvent.click(button);
    expect(download).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(1));
    expect(button).toBeEnabled();
    expect(download).toHaveBeenCalledOnce();
    download.mockResolvedValueOnce(
      new Response("Nombre\r\nAna\r\n", {
        headers: { "Content-Type": "text/csv" },
      }),
    );
    await act(async () => {
      fireEvent.click(button);
    });
    expect(click).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledTimes(2);
    expect(button).toBeEnabled();
  } finally {
    vi.useRealTimers();
    click.mockRestore();
    reportError.mockRestore();
  }
});

it.each([
  ["crm", "salesforce"],
  ["crm", "zoho"],
  ["crm", "pipedrive"],
  ["postgres", "database-source"],
  ["jsonapi", "json-source"],
  ["mcp", "mcp-source"],
] as const)(
  "keeps records visible without an unsupported CSV action for %s / %s",
  async (kind, sourceId) => {
    const object = {
      ...agencyProfiles,
      name: "connected_records",
      label: "Registros conectados",
      config: {
        ...agencyProfiles.config,
        studio: {
          collection: {
            kind,
            sourceId,
            resource: "contacts",
            capabilities:
              sourceAgencyProfiles.config.studio.collection.capabilities,
          },
        },
      },
    };
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path) => {
        if (path === "/api/objects") return Response.json({ data: [object] });
        if (path.startsWith("/api/records/connected_records?"))
          return Response.json({
            data: [{ id: "1", displayName: "Cuenta de prueba" }],
            total: 1,
          });
        return Response.json({ data: [] });
      },
    });
    render(<Root embedded search="object=connected_records&view=records" />);

    expect(await screen.findByText("Cuenta de prueba")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Exportar a CSV" }),
    ).not.toBeInTheDocument();
  },
);

it("does not publish an empty navigation snapshot for a temporary object read failure", async () => {
  const postMessage = vi.spyOn(window, "postMessage");
  const queryClient = createStudioQueryClient();
  let status = 503;
  try {
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      sessionGeneration: 19,
      transport: async (path) => {
        if (new URL(path, "https://savia.test").pathname !== "/api/objects")
          return Response.json({ data: [] });
        if (status === 200) return Response.json({ data: [] });
        return Response.json(
          { error: status === 503 ? "Metadata unavailable" : "Access denied" },
          { status },
        );
      },
    });
    render(<Root embedded queryClient={queryClient} />);
    expect(await screen.findByText("Metadata unavailable")).toBeVisible();
    const navigationMessages = () =>
      postMessage.mock.calls
        .map(([value]) => value)
        .filter((value) => value?.type === "savia-studio-navigation");
    expect(navigationMessages()).toHaveLength(0);

    status = 200;
    await act(async () =>
      queryClient.invalidateQueries({ queryKey: getListObjectsQueryKey() }),
    );
    await waitFor(() =>
      expect(navigationMessages().at(-1)).toMatchObject({
        tenantId: 24,
        sessionGeneration: 19,
        objects: [],
      }),
    );
    expect(navigationMessages().at(-1)?.accessDenied).toBeUndefined();

    status = 403;
    await act(async () =>
      queryClient.invalidateQueries({ queryKey: getListObjectsQueryKey() }),
    );
    await waitFor(() =>
      expect(navigationMessages().at(-1)).toMatchObject({
        tenantId: 24,
        sessionGeneration: 19,
        accessDenied: true,
        objects: [],
      }),
    );
  } finally {
    postMessage.mockRestore();
  }
});

it("uses an unfiltered HubSpot list total when the summary is unavailable", async () => {
  const sessionGeneration = getSessionGeneration();
  const postMessage = vi.spyOn(window, "postMessage");
  const queryClient = createStudioQueryClient();
  const summaryRequest = vi.fn(() =>
    Response.json({ error: "Summary unavailable" }, { status: 503 }),
  );
  let listDenied = false;
  let listDisconnected = false;
  let listTotalAvailable = true;
  const refreshList = () =>
    act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["hubspot_contacts", "getList"],
      });
    });
  try {
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      sessionGeneration,
      transport: async (path) => {
        const url = new URL(path, "https://savia.test");
        if (url.pathname === "/api/objects")
          return Response.json({ data: [hubspotContacts] });
        if (url.pathname === "/api/views/hubspot_contacts")
          return Response.json({
            data: [
              { id: "filtered", name: "Vista filtrada", config: { q: "Ana" } },
              {
                id: "whitespace",
                name: "Vista con espacios",
                config: { q: " " },
              },
            ],
            default: null,
          });
        if (url.pathname === "/api/records/hubspot_contacts/summary")
          return summaryRequest();
        if (url.pathname === "/api/records/hubspot_contacts") {
          if (listDenied)
            return Response.json({ error: "Acceso revocado" }, { status: 403 });
          if (listDisconnected)
            return Response.json(
              {
                error: {
                  code: "HUBSPOT_CONNECTION_UNAVAILABLE",
                  message: "Reconecta HubSpot.",
                },
              },
              { status: 409 },
            );
          const query = url.searchParams.get("q");
          const rows = query
            ? [
                {
                  id: "7",
                  firstname:
                    query === " " ? "Resultado con espacios" : "Ana filtrada",
                },
              ]
            : Array.from({ length: 6 }, (_, index) => ({
                id: String(index + 1),
                firstname: `Contacto ${index + 1}`,
              }));
          return Response.json({
            data: rows,
            pageInfo: { hasNextPage: false, hasPreviousPage: false },
            ...(listTotalAvailable ? { total: rows.length } : {}),
          });
        }
        return Response.json({ data: [] });
      },
    });
    render(
      <Root
        embedded
        search="object=hubspot_contacts&view=records"
        queryClient={queryClient}
      />,
    );
    expect(await screen.findByText("Contacto 1")).toBeVisible();
    const heading = screen.getByRole("heading", { name: /Contactos/ });
    await waitFor(() => expect(within(heading).getByText("6")).toBeVisible());
    expect(summaryRequest).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "savia-studio-navigation",
          tenantId: 24,
          sessionGeneration,
          hubspotCount: { name: "hubspot_contacts", total: 6 },
        }),
        window.location.origin,
      ),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Vista filtrada" }),
    );
    expect(await screen.findByText("Ana filtrada")).toBeVisible();
    await waitFor(() => expect(summaryRequest).toHaveBeenCalledOnce());
    expect(within(heading).getByText("6")).toBeVisible();
    expect(within(heading).queryByText("1")).not.toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: "Vista con espacios" }),
    );
    expect(await screen.findByText("Resultado con espacios")).toBeVisible();
    expect(within(heading).getByText("6")).toBeVisible();
    expect(summaryRequest).toHaveBeenCalledOnce();

    fireEvent.click(
      await screen.findByRole("button", { name: "Todos los registros" }),
    );
    expect(await screen.findByText("Contacto 1")).toBeVisible();
    listTotalAvailable = false;
    await refreshList();
    await waitFor(() => expect(summaryRequest).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(heading).queryByText("6")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Contacto 1")).toBeVisible();

    listTotalAvailable = true;
    await refreshList();
    await waitFor(() => expect(within(heading).getByText("6")).toBeVisible());
    listDisconnected = true;
    await refreshList();
    expect(await screen.findByText("Reconecta HubSpot.")).toBeVisible();
    expect(screen.queryByText("Contacto 1")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(heading).queryByText("6")).not.toBeInTheDocument(),
    );
    expect(summaryRequest).toHaveBeenCalledTimes(2);
    listDisconnected = false;
    await act(async () =>
      fireEvent.click(
        within(screen.getByRole("alert")).getByRole("button", {
          name: "Reintentar",
        }),
      ),
    );
    expect(await screen.findByText("Contacto 1")).toBeVisible();
    expect(within(heading).getByText("6")).toBeVisible();
    listDenied = true;
    await refreshList();
    await waitFor(() =>
      expect(within(heading).queryByText("6")).not.toBeInTheDocument(),
    );
    expect(postMessage.mock.lastCall?.[0]).toMatchObject({
      type: "savia-studio-navigation",
      hubspotCount: undefined,
    });
  } finally {
    postMessage.mockRestore();
  }
});

it.each([0, 2])(
  "does not show a HubSpot summary total of %i when the list proves more records exist",
  async (staleTotal) => {
    const queryClient = createStudioQueryClient();
    const postMessage = vi.spyOn(window, "postMessage");
    const pendingSummary = Promise.withResolvers<Response>();
    const summary = vi
      .fn()
      .mockReturnValueOnce(pendingSummary.promise)
      .mockImplementation(() => Response.json({ data: [], total: 6 }));
    const summaryKey = ["summary", "hubspot_contacts", "hubspot-total"];
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path) => {
        const { pathname } = new URL(path, "https://savia.test");
        if (pathname === "/api/objects")
          return Response.json({ data: [hubspotContacts] });
        if (pathname === "/api/records/hubspot_contacts/summary")
          return summary();
        if (pathname === "/api/records/hubspot_contacts")
          return Response.json({
            data: [
              { id: "1", firstname: "Contacto A" },
              { id: "2", firstname: "Contacto B" },
            ],
            pageInfo: { hasNextPage: true, hasPreviousPage: false },
          });
        return Response.json({ data: [] });
      },
    });

    try {
      render(
        <Root
          embedded
          search="object=hubspot_contacts&view=records"
          queryClient={queryClient}
        />,
      );
      expect(await screen.findByText("Contacto A")).toBeVisible();
      await waitFor(() => expect(summary).toHaveBeenCalledOnce());
      await act(async () => {
        pendingSummary.resolve(Response.json({ data: [], total: staleTotal }));
        await queryClient.getQueryCache().find({ queryKey: summaryKey })
          ?.promise;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(queryClient.getQueryData(summaryKey)).toMatchObject({
        total: staleTotal,
      });
      const heading = screen.getByRole("heading", { name: /Contactos/ });
      expect(
        within(heading).queryByText(String(staleTotal)),
      ).not.toBeInTheDocument();
      expect(postMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({
          hubspotCount: { name: "hubspot_contacts", total: staleTotal },
        }),
        window.location.origin,
      );

      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: summaryKey });
      });
      expect(await within(heading).findByText("6")).toBeVisible();
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          hubspotCount: { name: "hubspot_contacts", total: 6 },
        }),
        window.location.origin,
      );
    } finally {
      pendingSummary.resolve(Response.json({ data: [], total: 6 }));
      postMessage.mockRestore();
    }
  },
);

it.each([
  { status: 404, countFromSummary: false },
  { status: 410, countFromSummary: true },
])(
  "drops HubSpot rows and the published total after a list returns $status",
  async ({ status, countFromSummary }) => {
    const postMessage = vi.spyOn(window, "postMessage");
    const queryClient = createStudioQueryClient();
    const freshSummary = Promise.withResolvers<Response>();
    const summary = vi
      .fn(() => freshSummary.promise)
      .mockResolvedValueOnce(Response.json({ data: [], total: 6 }));
    let listReads = 0;
    try {
      setStudioRuntime({
        embedded: true,
        tenantId: 24,
        sessionGeneration: 19,
        transport: async (path) => {
          const url = new URL(path, "https://savia.test");
          if (url.pathname === "/api/objects")
            return Response.json({ data: [hubspotContacts] });
          if (url.pathname === "/api/records/hubspot_contacts/summary")
            return summary();
          if (url.pathname !== "/api/records/hubspot_contacts")
            return Response.json({ data: [] });
          listReads++;
          if (listReads === 2)
            return Response.json(
              { error: "Colección no disponible" },
              { status },
            );
          return Response.json({
            data: [
              {
                id: listReads === 1 ? "1" : "2",
                firstname:
                  listReads === 1 ? "Contacto anterior" : "Contacto recuperado",
              },
            ],
            ...(countFromSummary ? {} : { total: listReads === 1 ? 6 : 2 }),
          });
        },
      });
      render(
        <Root
          embedded
          queryClient={queryClient}
          search="object=hubspot_contacts&view=records"
        />,
      );
      expect(await screen.findByText("Contacto anterior")).toBeVisible();
      const heading = screen.getByRole("heading", { name: /Contactos/ });
      expect(await within(heading).findByText("6")).toBeVisible();

      await waitFor(() =>
        expect(postMessage.mock.lastCall?.[0]).toMatchObject({
          type: "savia-studio-navigation",
          hubspotCount: { name: "hubspot_contacts", total: 6 },
        }),
      );
      postMessage.mockClear();

      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey: ["hubspot_contacts", "getList"],
        });
      });

      const warning = await screen.findByRole("alert");
      expect(warning).toHaveTextContent("Colección no disponible");
      expect(screen.queryByText("Contacto anterior")).not.toBeInTheDocument();
      expect(within(heading).queryByText("6")).not.toBeInTheDocument();
      // The navigation message is sent by a separate effect after the render.
      await waitFor(() =>
        expect(postMessage.mock.lastCall?.[0]).toMatchObject({
          type: "savia-studio-navigation",
          hubspotCount: undefined,
        }),
      );
      expect(summary).toHaveBeenCalledTimes(countFromSummary ? 1 : 0);
      postMessage.mockClear();

      fireEvent.click(
        within(warning).getByRole("button", { name: "Reintentar" }),
      );
      expect(await screen.findByText("Contacto recuperado")).toBeVisible();
      if (countFromSummary) {
        await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
        expect(within(heading).queryByText("6")).not.toBeInTheDocument();
        expect(postMessage).not.toHaveBeenCalledWith(
          expect.objectContaining({
            hubspotCount: { name: "hubspot_contacts", total: 6 },
          }),
          window.location.origin,
        );
        freshSummary.resolve(Response.json({ data: [], total: 2 }));
      }
      expect(await within(heading).findByText("2")).toBeVisible();
      expect(listReads).toBe(3);
    } finally {
      freshSummary.resolve(Response.json({ data: [], total: 2 }));
      postMessage.mockRestore();
    }
  },
);

it("does not start a HubSpot summary when the list is rate-limited", async () => {
  const summary = vi.fn(() => Response.json({ data: [], total: 6 }));
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      if (path === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (path === "/api/records/hubspot_contacts/summary") return summary();
      if (path.startsWith("/api/records/hubspot_contacts?"))
        return Response.json(
          { error: "Límite de HubSpot" },
          { status: 429, headers: { "Retry-After": "30" } },
        );
      return Response.json({ data: [] });
    },
  });
  render(<Root embedded search="object=hubspot_contacts&view=records" />);
  expect(await screen.findByText("Límite de HubSpot")).toBeVisible();
  expect(summary).not.toHaveBeenCalled();
});

it("shares a HubSpot summary rate limit with list refreshes and preserves the next page", async () => {
  const queryClient = createStudioQueryClient();
  const listKey = ["hubspot_contacts", "getList"];
  const summaryKey = ["summary", "hubspot_contacts", "hubspot-total"];
  const lists: Array<{ page: string | null; cursor: string | null }> = [];
  const summary = vi
    .fn(() => Response.json({ data: [], total: 26 }))
    .mockImplementationOnce(() =>
      Response.json(
        { error: "Límite de HubSpot" },
        { status: 429, headers: { "Retry-After": "90" } },
      ),
    );
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      const url = new URL(path, "https://savia.test");
      if (url.pathname === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (url.pathname === "/api/records/hubspot_contacts/summary")
        return summary();
      if (url.pathname !== "/api/records/hubspot_contacts")
        return Response.json({ data: [] });
      const page = url.searchParams.get("page");
      lists.push({ page, cursor: url.searchParams.get("cursor") });
      return Response.json({
        data: [
          page === "2"
            ? { id: "26", firstname: "Contacto 26" }
            : { id: "1", firstname: "Contacto 1" },
        ],
        pageInfo: { hasNextPage: page === "1", hasPreviousPage: page === "2" },
        ...(page === "1" ? { nextCursor: "page-two" } : {}),
      });
    },
  });
  const startedAt = Date.parse("2026-10-03T12:00:00Z");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(startedAt);
  try {
    render(
      <Root
        embedded
        search="object=hubspot_contacts&view=records"
        queryClient={queryClient}
      />,
    );
    expect(await screen.findByText("Contacto 1")).toBeVisible();
    await waitFor(() =>
      expect(queryClient.getQueryState(summaryKey)?.status).toBe("error"),
    );
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: summaryKey });
      await queryClient.invalidateQueries({ queryKey: listKey });
    });
    expect(summary).toHaveBeenCalledOnce();
    expect(lists).toEqual([{ page: "1", cursor: null }]);
    expect(screen.getByText("Contacto 1")).toBeVisible();

    vi.setSystemTime(startedAt + 90_000);
    fireEvent.click(screen.getByRole("link", { name: /siguiente|next/i }));
    expect(await screen.findByText("Contacto 26")).toBeVisible();
    expect(lists).toEqual([
      { page: "1", cursor: null },
      { page: "2", cursor: "page-two" },
    ]);
    const heading = screen.getByRole("heading", { name: /Contactos/ });
    expect(await within(heading).findByText("26")).toBeVisible();
    expect(summary).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { retryAfter: "90", waitMs: 90_000, refreshDuringWait: false },
  { retryAfter: "30", waitMs: 30_000, refreshDuringWait: true },
  { retryAfter: undefined, waitMs: 15_000, refreshDuringWait: true },
])(
  "retries the same HubSpot page after a $waitMs ms limit",
  async ({ retryAfter, waitMs, refreshDuringWait }) => {
    const requests: Array<{ page: number; cursor: string | null }> = [];
    let rateLimited = true;
    const queryClient = createStudioQueryClient();
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path) => {
        const url = new URL(path, "https://savia.test");
        if (url.pathname === "/api/objects")
          return Response.json({ data: [hubspotContacts] });
        if (url.pathname !== "/api/records/hubspot_contacts")
          return Response.json({ data: [] });
        const page = Number(url.searchParams.get("page"));
        requests.push({ page, cursor: url.searchParams.get("cursor") });
        if (page === 2 && rateLimited) {
          rateLimited = false;
          return Response.json(
            { error: "Límite de HubSpot" },
            {
              status: 429,
              headers: retryAfter ? { "Retry-After": retryAfter } : undefined,
            },
          );
        }
        return Response.json({
          data: [
            page === 1
              ? { id: "1", firstname: "Contacto 1" }
              : { id: "26", firstname: "Contacto 26" },
          ],
          total: 26,
          pageInfo: { hasNextPage: page === 1, hasPreviousPage: page > 1 },
          ...(page === 1 ? { nextCursor: "page-two" } : {}),
        });
      },
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-10-03T12:00:00Z");
    vi.setSystemTime(startedAt);
    try {
      const studio = (
        <Root
          embedded
          queryClient={queryClient}
          search="object=hubspot_contacts&view=records"
        />
      );
      const page = render(studio);
      expect(await screen.findByText("Contacto 1")).toBeVisible();
      fireEvent.click(screen.getByRole("link", { name: /siguiente|next/i }));
      const warning = await screen.findByRole("alert");
      expect(warning).toHaveTextContent("Límite de HubSpot");
      expect(warning).toHaveTextContent("Puedes reintentar a partir de");
      expect(screen.getByText("Contacto 1")).toBeVisible();
      const retry = within(warning).getByRole("button", { name: "Reintentar" });
      expect(retry).toBeDisabled();
      fireEvent.click(retry);
      expect(requests).toHaveLength(2);
      if (refreshDuringWait) {
        await act(async () => {
          await queryClient.invalidateQueries({
            queryKey: ["hubspot_contacts", "getList"],
          });
        });
        expect(requests).toHaveLength(2);
        expect(retry).toBeDisabled();
      }
      vi.setSystemTime(startedAt + waitMs);
      page.rerender(
        <Root
          embedded
          queryClient={queryClient}
          search="object=hubspot_contacts&view=records"
        />,
      );
      expect(retry).toBeEnabled();
      expect(requests).toHaveLength(2);
      fireEvent.click(retry);
      expect(await screen.findByText("Contacto 26")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
    expect(requests).toEqual([
      { page: 1, cursor: null },
      { page: 2, cursor: "page-two" },
      { page: 2, cursor: "page-two" },
    ]);
  },
);

it("describes an empty HubSpot page without treating the collection as empty", async () => {
  const requests: Array<{ page: number; cursor: string | null }> = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      const url = new URL(path, "https://savia.test");
      if (url.pathname === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (url.pathname === "/api/records/hubspot_contacts/summary")
        return Response.json({ data: [], total: 1 });
      if (url.pathname !== "/api/records/hubspot_contacts")
        return Response.json({ data: [] });
      const page = Number(url.searchParams.get("page"));
      requests.push({ page, cursor: url.searchParams.get("cursor") });
      return page === 1
        ? Response.json({
            data: [],
            nextCursor: "page-two",
            pageInfo: { hasNextPage: true, hasPreviousPage: false },
          })
        : Response.json({
            data: [{ id: "1", firstname: "Contacto en la segunda página" }],
            total: 1,
            pageInfo: { hasNextPage: false, hasPreviousPage: true },
          });
    },
  });
  render(<Root embedded search="object=hubspot_contacts&view=records" />);

  expect(
    await screen.findByRole("heading", {
      name: "No hay registros en esta página.",
    }),
  ).toBeVisible();
  expect(
    screen.getByText("Ve a la página siguiente para ver más registros."),
  ).toBeVisible();
  expect(
    screen.queryByText("Prueba otros filtros o crea un registro."),
  ).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: /siguiente|next/i }));
  expect(
    await screen.findByText("Contacto en la segunda página"),
  ).toBeVisible();
  expect(requests).toEqual([
    { page: 1, cursor: null },
    { page: 2, cursor: "page-two" },
  ]);
});

it("starts a new HubSpot search at page one when browsing a later page", async () => {
  const listRequests: Array<{
    page: number;
    query: string;
    cursor: string | null;
  }> = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      const url = new URL(path, "https://savia.test");
      if (url.pathname === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (url.pathname !== "/api/records/hubspot_contacts")
        return Response.json({ data: [] });
      const page = Number(url.searchParams.get("page"));
      const query = url.searchParams.get("q") ?? "";
      listRequests.push({
        page,
        query,
        cursor: url.searchParams.get("cursor"),
      });
      return Response.json({
        data: [
          {
            id: `${query}-${page}`,
            firstname: query ? `Ana página ${page}` : `Contacto página ${page}`,
          },
        ],
        total: 50,
        pageInfo: { hasNextPage: page === 1, hasPreviousPage: page > 1 },
        ...(page === 1
          ? { nextCursor: query ? "ana-page-two" : "page-two" }
          : {}),
      });
    },
  });
  render(<Root embedded search="object=hubspot_contacts&view=records" />);
  expect(await screen.findByText("Contacto página 1")).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: /siguiente|next/i }));
  expect(await screen.findByText("Contacto página 2")).toBeVisible();
  const search = screen.getByRole("textbox", { name: "Buscar en contactos" });
  fireEvent.change(search, { target: { value: "Ana" } });

  await waitFor(() =>
    expect(listRequests.some((request) => request.query === "Ana")).toBe(true),
  );
  expect(listRequests.filter((request) => request.query === "Ana")).toEqual([
    { page: 1, query: "Ana", cursor: null },
  ]);
  expect(await screen.findByText("Ana página 1")).toBeVisible();
  expect(screen.queryByText("Contacto página 2")).toBeNull();
});

it("loads the HubSpot summary when a filtered view settles before any unfiltered result", async () => {
  const unfiltered = Promise.withResolvers<Response>();
  const initialList = vi.fn(
    (_signal?: AbortSignal | null) => unfiltered.promise,
  );
  const summary = vi.fn(() => Response.json({ data: [], total: 6 }));
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path, init) => {
      const url = new URL(path, "https://savia.test");
      if (url.pathname === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (url.pathname === "/api/views/hubspot_contacts")
        return Response.json({
          data: [
            { id: "filtered", name: "Vista filtrada", config: { q: "Ana" } },
          ],
        });
      if (url.pathname === "/api/records/hubspot_contacts/summary")
        return summary();
      if (url.pathname === "/api/records/hubspot_contacts") {
        if (!url.searchParams.get("q")) return initialList(init?.signal);
        return Response.json({
          data: [{ id: "1", firstname: "Ana filtrada" }],
          total: 1,
        });
      }
      return Response.json({ data: [] });
    },
  });
  try {
    render(<Root embedded search="object=hubspot_contacts&view=records" />);
    await waitFor(() => expect(initialList).toHaveBeenCalledOnce());
    const initialSignal = initialList.mock.calls[0]?.[0];
    expect(initialSignal?.aborted).toBe(false);
    expect(summary).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Vista filtrada" }),
    );
    expect(await screen.findByText("Ana filtrada")).toBeVisible();
    expect(initialSignal?.aborted).toBe(true);
    const heading = screen.getByRole("heading", { name: /Contactos/ });
    await waitFor(() => expect(within(heading).getByText("6")).toBeVisible());
    expect(summary).toHaveBeenCalledOnce();
  } finally {
    unfiltered.resolve(Response.json({ data: [], total: 0 }));
  }
});

it.each([
  { reason: "access denied", status: 403, code: undefined },
  {
    reason: "disconnected",
    status: 409,
    code: "HUBSPOT_CONNECTION_UNAVAILABLE",
  },
])(
  "keeps the HubSpot collection total current while a search is active ($reason)",
  async ({ status, code }) => {
    const queryClient = createStudioQueryClient();
    const summaryKey = ["summary", "hubspot_contacts", "hubspot-total"];
    queryClient.setQueryData(summaryKey, { data: [], total: 3 });
    const postMessage = vi.spyOn(window, "postMessage");
    const firstSummary = Promise.withResolvers<Response>();
    const restoredSummary = Promise.withResolvers<Response>();
    const reply = (total: number) => Response.json({ data: [], total });
    const summaryRequest = vi
      .fn()
      .mockReturnValueOnce(firstSummary.promise)
      .mockImplementationOnce(() => reply(8))
      .mockImplementationOnce(() => new Response(null, { status: 503 }))
      .mockImplementationOnce(() =>
        Response.json({ error: { code } }, { status }),
      )
      .mockImplementationOnce(() => new Response(null, { status: 503 }))
      .mockReturnValueOnce(restoredSummary.promise);
    const refreshSummary = () =>
      act(async () => {
        await queryClient.invalidateQueries({
          queryKey: ["summary", "hubspot_contacts"],
        });
      });
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path) => {
        const url = new URL(path, "https://savia.test");
        if (url.pathname === "/api/objects")
          return Response.json({ data: [hubspotContacts] });
        if (url.pathname === "/api/views/hubspot_contacts")
          return Response.json({
            data: [
              { id: "filtered", name: "Vista filtrada", config: { q: "Ana" } },
            ],
          });
        if (url.pathname === "/api/records/hubspot_contacts/summary")
          return summaryRequest(url.searchParams.get("q"));
        if (url.pathname === "/api/records/hubspot_contacts") {
          const query = url.searchParams.get("q");
          return Response.json({
            data: [{ id: "1", firstname: query ? "Ana filtrada" : "Contacto" }],
            total: query ? 1 : 6,
          });
        }
        return Response.json({ data: [] });
      },
    });
    try {
      render(
        <Root
          embedded
          search="object=hubspot_contacts&view=records"
          queryClient={queryClient}
        />,
      );
      const heading = await screen.findByRole("heading", { name: /Contactos/ });
      expect(await within(heading).findByText("6")).toBeVisible();
      expect(summaryRequest).not.toHaveBeenCalled();
      postMessage.mockClear();

      fireEvent.click(
        await screen.findByRole("button", { name: "Vista filtrada" }),
      );
      expect(await screen.findByText("Ana filtrada")).toBeVisible();
      await waitFor(() =>
        expect(summaryRequest).toHaveBeenCalledExactlyOnceWith(null),
      );
      expect(within(heading).getByText("6")).toBeVisible();
      expect(postMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({
          hubspotCount: { name: "hubspot_contacts", total: 3 },
        }),
        window.location.origin,
      );
      firstSummary.resolve(reply(7));
      expect(await within(heading).findByText("7")).toBeVisible();

      await refreshSummary();
      expect(await within(heading).findByText("8")).toBeVisible();
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          hubspotCount: { name: "hubspot_contacts", total: 8 },
        }),
        window.location.origin,
      );
      await refreshSummary();
      expect(within(heading).getByText("8")).toBeVisible();

      await refreshSummary();
      await waitFor(() =>
        expect(within(heading).queryByText("8")).not.toBeInTheDocument(),
      );
      expect(within(heading).queryByText("6")).not.toBeInTheDocument();
      expect(screen.getByText("Ana filtrada")).toBeVisible();
      await refreshSummary();
      expect(within(heading).queryByText("8")).not.toBeInTheDocument();
      await act(async () => {
        void queryClient.invalidateQueries({ queryKey: summaryKey });
      });
      await waitFor(() => expect(summaryRequest).toHaveBeenCalledTimes(6));
      expect(within(heading).queryByText("6")).not.toBeInTheDocument();
      restoredSummary.resolve(reply(9));
      expect(await within(heading).findByText("9")).toBeVisible();
    } finally {
      firstSummary.resolve(reply(7));
      restoredSummary.resolve(reply(9));
      postMessage.mockRestore();
    }
  },
);

it.each([
  { status: 404 },
  { status: 409, code: "HUBSPOT_CONNECTION_UNAVAILABLE" },
  { status: 410 },
  { status: 503 },
])(
  "recovers a grouped summary after HTTP $status without clearing the records list",
  async ({ status, code }) => {
    const queryClient = createStudioQueryClient();
    const queryKey = ["summary", "hubspot_contacts"];
    const summary = vi
      .fn(() =>
        Response.json({
          data: [{ value: "Grupo actual", count: 2 }],
          total: 2,
        }),
      )
      .mockImplementationOnce(() =>
        Response.json({
          data: [{ value: "Grupo anterior", count: 6 }],
          total: 6,
        }),
      )
      .mockImplementationOnce(() =>
        Response.json(
          {
            error: code
              ? { code, message: "Resumen no disponible" }
              : "Resumen no disponible",
          },
          { status },
        ),
      );
    if (code)
      summary.mockImplementationOnce(() =>
        Response.json({ error: "Sigue sin responder" }, { status: 503 }),
      );
    setStudioRuntime({
      embedded: true,
      tenantId: 24,
      transport: async (path) => {
        const url = new URL(path, "https://savia.test");
        if (url.pathname === "/api/objects")
          return Response.json({ data: [hubspotContacts] });
        if (url.pathname === "/api/views/hubspot_contacts")
          return Response.json({
            data: [
              {
                id: "by-name",
                name: "Por nombre",
                config: { group: "firstname" },
              },
            ],
          });
        if (
          url.pathname === "/api/records/hubspot_contacts/summary" &&
          url.searchParams.has("group")
        )
          return summary();
        if (url.pathname === "/api/records/hubspot_contacts")
          return Response.json({
            data: [{ id: "1", firstname: "Contacto visible" }],
            total: 1,
          });
        return Response.json({ data: [], total: 1 });
      },
    });
    render(
      <Root
        embedded
        search="object=hubspot_contacts&view=records"
        queryClient={queryClient}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Por nombre" }));
    expect(await screen.findByText("Grupo anterior")).toBeVisible();
    expect(await screen.findByText("Contacto visible")).toBeVisible();
    const groupedKey = queryClient
      .getQueryCache()
      .findAll({ queryKey })
      .find(
        ({ state }) =>
          state.data && "total" in (state.data as { total?: number }),
      )!.queryKey;
    const cachedKey = [...groupedKey, "other-view"];
    queryClient.setQueryData(cachedKey, {
      data: [{ value: "Otro grupo", count: 1 }],
      total: 1,
    });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey });
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Resumen no disponible");
    if (status === 503) {
      expect(screen.getByText("Grupo anterior")).toBeVisible();
      expect(queryClient.getQueryData(cachedKey)).toBeDefined();
    } else {
      expect(screen.queryByText("Grupo anterior")).not.toBeInTheDocument();
      expect(queryClient.getQueryData(groupedKey)).toBeUndefined();
      expect(queryClient.getQueryData(cachedKey)).toBeUndefined();
    }
    expect(screen.getByText("Contacto visible")).toBeVisible();
    fireEvent.click(
      within(alert).getByRole("button", { name: "Reintentar resumen" }),
    );
    if (code) {
      expect(await screen.findByText("Sigue sin responder")).toBeVisible();
      expect(screen.queryByText("Grupo anterior")).not.toBeInTheDocument();
      expect(queryClient.getQueryData(groupedKey)).toBeUndefined();
      fireEvent.click(
        screen.getByRole("button", { name: "Reintentar resumen" }),
      );
    }
    expect(await screen.findByText("Grupo actual")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(summary).toHaveBeenCalledTimes(code ? 4 : 3);
  },
);

it("reloads the grouped summary when the pipeline grouping field changes", async () => {
  const queryClient = createStudioQueryClient();
  const config = makeConfig({
    name: { type: "Textbox", label: "Nombre" },
    stage: {
      type: "Dropdown",
      label: "Etapa",
      options: [{ value: "open", label: "Abierto" }],
    },
    status: {
      type: "Dropdown",
      label: "Estado",
      options: [{ value: "ready", label: "Listo" }],
    },
  });
  let field = "stage";
  const groupedBy: Array<string | null> = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 24,
    transport: async (path) => {
      const url = new URL(path, "https://savia.test");
      if (url.pathname === "/api/objects")
        return Response.json({
          data: [
            {
              name: "work_items",
              label: "Trabajo",
              config: { ...config, studio: { pipeline: { field } } },
            },
          ],
        });
      if (url.pathname === "/api/records/work_items/summary") {
        const group = url.searchParams.get("group");
        groupedBy.push(group);
        return Response.json({
          data: [
            { value: group === "stage" ? "Por etapa" : "Por estado", count: 1 },
          ],
          total: 1,
        });
      }
      return Response.json({ data: [], total: 0 });
    },
  });
  render(
    <Root
      embedded
      search="object=work_items&view=records"
      queryClient={queryClient}
    />,
  );
  expect(await screen.findByText("Por etapa")).toBeVisible();

  field = "status";
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: getListObjectsQueryKey() });
  });
  expect(await screen.findByText("Por estado")).toBeVisible();
  expect(screen.queryByText("Por etapa")).not.toBeInTheDocument();
  expect(groupedBy).toEqual(["stage", "status"]);
});

it.each([false, true])(
  "uses only HubSpot-supported list and export settings (saved view selected: %s)",
  async (useSavedView) => {
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/objects")
        return Response.json({ data: [hubspotContacts] });
      if (path === "/api/views/hubspot_contacts")
        return Response.json({
          data: [
            {
              id: "saved-search",
              name: "Vista anterior",
              config: {
                q: "Ana",
                searchField: "firstname",
                stage: "lead",
                group: "firstname",
                sort: { field: "firstname", order: "ASC" },
                filters: {
                  logic: "and",
                  conditions: [{ field: "firstname", op: "eq", value: "Ana" }],
                },
              },
            },
          ],
          default: null,
        });
      return Response.json({ data: [], total: 0 });
    });
    setStudioRuntime({ embedded: true, tenantId: 24, transport });
    render(<Root embedded search="object=hubspot_contacts&view=records" />);

    const exportButton = await screen.findByRole("button", {
      name: "Exportar a CSV",
    });
    const unsupported = ["filters", "stage", "searchField", "sort", "order"];
    if (useSavedView) {
      fireEvent.click(
        await screen.findByRole("button", { name: "Vista anterior" }),
      );
      expect(exportButton).toBeDisabled();
      fireEvent.click(exportButton);
      expect(
        transport.mock.calls.some(([path]) => path.startsWith("/api/export/")),
      ).toBe(false);
      await waitFor(() => expect(exportButton).toBeEnabled());
      const listRequests = transport.mock.calls
        .map(([path]) => new URL(path, "https://savia.test"))
        .filter((url) => url.pathname === "/api/records/hubspot_contacts");
      const filteredList = listRequests.find(
        (url) => url.searchParams.get("q") === "Ana",
      );
      expect(filteredList).toBeDefined();
      for (const parameter of unsupported)
        expect(filteredList?.searchParams.has(parameter), parameter).toBe(
          false,
        );

      const summary = transport.mock.calls
        .map(([path]) => new URL(path, "https://savia.test"))
        .find(
          (url) =>
            url.pathname === "/api/records/hubspot_contacts/summary" &&
            url.searchParams.get("q") === "Ana",
        );
      expect(summary?.searchParams.get("group")).toBe("firstname");
      expect(summary?.searchParams.has("searchField")).toBe(false);
      expect(summary?.searchParams.get("stage")).toBe("");
      expect(summary?.searchParams.get("filters")).toBe(
        '{"logic":"and","conditions":[]}',
      );
    }
    fireEvent.click(exportButton);

    const exportPath = transport.mock.calls.find(([path]) =>
      path.startsWith("/api/export/hubspot_contacts?"),
    )?.[0];
    expect(exportPath).toBeDefined();
    const query = new URL(exportPath!, "https://savia.test").searchParams;
    expect(query.get("q")).toBe(useSavedView ? "Ana" : "");
    expect(query.get("columns")).toBe('["firstname"]');
    for (const parameter of unsupported)
      expect(query.has(parameter), parameter).toBe(false);
  },
);

it.each([
  { field: "email", label: "channels · email", unavailable: false },
  {
    field: "old_email",
    label: "Campo no disponible (old_email)",
    unavailable: true,
  },
])(
  "keeps the saved search field identifiable when it is absent from visible columns ($field)",
  async ({ field, label, unavailable }) => {
    const object = { ...agencyProfiles, name: "saved_search_records" };
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path === "/api/views/saved_search_records")
        return Response.json({
          data: [
            {
              id: "saved-search",
              name: "Búsqueda guardada",
              config: {
                q: "Ana",
                searchField: field,
                columns: ["displayName"],
              },
            },
          ],
          default: null,
        });
      return Response.json({ data: [], total: 0 });
    });
    setStudioRuntime({ embedded: true, tenantId: 24, transport });
    render(<Root embedded search="object=saved_search_records&view=records" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Búsqueda guardada" }),
    );
    const selector = screen.getByRole("combobox", { name: "Buscar por campo" });
    expect(selector).toHaveValue(field);
    const option = within(selector).getByRole("option", { name: label });
    if (unavailable) expect(option).toBeDisabled();
    else expect(option).toBeEnabled();

    fireEvent.change(selector, { target: { value: "" } });
    expect(selector).toHaveValue("");
    await waitFor(() =>
      expect(
        transport.mock.calls.some(([path]) => {
          if (!path.startsWith("/api/records/saved_search_records?"))
            return false;
          const query = new URL(path, "https://savia.test").searchParams;
          return query.get("q") === "Ana" && !query.has("searchField");
        }),
      ).toBe(true),
    );
  },
);

it("offers a CSV export for local record tables", async () => {
  const localObject = {
    name: "test",
    label: "Test",
    description: "",
    config: makeConfig({
      nombre: { type: "Textbox", label: "Nombre" },
      html_personalizado: { type: "FormHtml", label: "HTML personalizado" },
    }),
  };
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") return Response.json({ data: [localObject] });
    if (path === "/api/views/test")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/test"))
      return Response.json({
        data: [
          { id: "1", nombre: "Ejemplo", html_personalizado: "<p>Hola</p>" },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=test&view=records" />);

  expect(
    await screen.findByRole("button", { name: "Exportar a CSV" }),
  ).toBeVisible();
});

it.each([{ fields: [] }, { fields: ["displayName"] }])(
  "reflects scoped CSV permissions in the table ($fields)",
  async ({ fields }) => {
    const object = {
      ...agencyProfiles,
      name: "scoped_records",
      exportFields: fields,
    };
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path.startsWith("/api/records/scoped_records?"))
        return Response.json({
          data: [{ id: "1", displayName: "Savia", shortName: "SV" }],
          total: 1,
        });
      return Response.json({ data: [] });
    });
    setStudioRuntime({ embedded: true, tenantId: 24, transport });
    render(<Root embedded search="object=scoped_records&view=records" />);
    expect(await screen.findByText("SV")).toBeVisible();

    const button = screen.queryByRole("button", { name: "Exportar a CSV" });
    if (fields.length === 0) {
      expect(button).toBeNull();
      return;
    }
    expect(button).toBeVisible();
    fireEvent.click(button!);
    const request = transport.mock.calls.find(([path]) =>
      path.startsWith("/api/export/scoped_records?"),
    )?.[0];
    expect(request).toBeDefined();
    expect(
      new URL(request!, "https://savia.test").searchParams.get("columns"),
    ).toBe(JSON.stringify(fields));
  },
);

it("keeps the trash action compact while preserving its accessible name", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: [], total: 0 });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const trash = await screen.findByRole("button", { name: "Papelera" });
  expect(trash).not.toHaveTextContent("Papelera");
});

it.each([false, true])(
  "uses server trash only with scoped restore access (%s)",
  async (restore) => {
    const object = {
      ...agencyProfiles,
      config: {
        ...agencyProfiles.config,
        studio: {
          capabilities: {
            list: true,
            read: true,
            create: false,
            update: false,
            delete: false,
            restore,
            schema: false,
            customFields: false,
          },
        },
      },
    };
    const archived = {
      id: "archived",
      displayName: "Agencia archivada",
      _version: 2,
      deleted_at: "2026-11-27T00:00:00Z",
    };
    const store = await openLocalStore(crypto.randomUUID());
    let trashRecords = [archived];
    const network = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path.startsWith("/api/records/agency_profiles?"))
        return Response.json({
          data: trashRecords,
          total: trashRecords.length,
        });
      if (
        path === "/api/records/agency_profiles/archived/restore" &&
        init?.method === "POST"
      ) {
        expect(JSON.parse(String(init.body))).toEqual({ version: 2 });
        trashRecords = [];
        return Response.json({
          data: { ...archived, _version: 3, deleted_at: null },
        });
      }
      return Response.json({ data: [] });
    });
    const sync = vi.fn(async () => {});
    try {
      await store.refreshManifest([
        {
          name: object.name,
          object,
          capability: "read-only",
          schemaVersion: 1,
        },
      ]);
      await store.applyPull(object.name, {
        documents: [],
        hasMore: false,
        cursor: "initial",
      });
      setStudioRuntime({
        embedded: true,
        tenantId: 0,
        transport: createLocalTransport(store, network, sync),
      });
      render(<Root embedded search="object=agency_profiles&view=records" />);
      await screen.findByText("No hay registros para mostrar");
      if (!restore) {
        expect(
          screen.queryByRole("button", { name: "Papelera" }),
        ).not.toBeInTheDocument();
        expect(
          network.mock.calls.some(([path]) => path.startsWith("/api/records/")),
        ).toBe(false);
        return;
      }
      fireEvent.click(screen.getByRole("button", { name: "Papelera" }));
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Restaurar Agencia archivada",
        }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Restaurar Agencia archivada",
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Restaurar" }),
      );
      await screen.findByText("No hay registros para mostrar");
      expect(
        network.mock.calls.find(([path]) => path.includes("trash=true"))?.[1]
          ?.cache,
      ).toBe("no-store");
      expect(sync).toHaveBeenCalledWith(object.name, true);
      expect(await store.get(object.name, archived.id)).toBeUndefined();
    } finally {
      cleanup();
      await store.db.delete();
    }
  },
);

it.each(["conflict", "committed", "unchanged"] as const)(
  "reconciles an unsuccessful trash restore response (%s)",
  async (outcome) => {
    const archived = {
      id: "archived",
      displayName: "Agencia archivada",
      _version: 2,
      deleted_at: "2026-01-02T00:00:00Z",
    };
    let current = archived as Omit<typeof archived, "deleted_at"> & {
      deleted_at: string | null;
    };
    const recordPath = "/api/records/agency_profiles/archived";
    const versions: number[] = [];
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/objects")
        return Response.json({ data: [agencyProfiles] });
      if (path === "/api/views/agency_profiles")
        return Response.json({ data: [], default: null });
      if (path === `${recordPath}/restore` && init?.method === "POST") {
        versions.push(JSON.parse(String(init.body)).version);
        if (versions.length > 1 || outcome === "committed") {
          current = {
            ...current,
            deleted_at: null,
            _version: current._version + 1,
          };
        }
        if (versions.length > 1) return Response.json({ data: current });
        if (outcome === "conflict") {
          current = {
            ...current,
            displayName: "Agencia archivada de nuevo",
            _version: 4,
          };
          return Response.json(
            { error: "La versión cambió." },
            { status: 409 },
          );
        }
        return Response.json(
          { error: "La respuesta se interrumpió." },
          { status: 408 },
        );
      }
      if (path === recordPath) {
        return current.deleted_at === null
          ? Response.json({ data: current })
          : Response.json(
              { error: "Registro no encontrado." },
              { status: 404 },
            );
      }
      if (path.startsWith("/api/records/agency_profiles?")) {
        const inTrash =
          new URL(path, "https://savia.test").searchParams.get("trash") ===
          "true";
        const data = inTrash === Boolean(current.deleted_at) ? [current] : [];
        return Response.json({ data, total: data.length });
      }
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 154,
      businessSetupEnabled: false,
      transport,
    });
    const success = vi.spyOn(toast, "success");
    const failure = vi.spyOn(toast, "error");

    try {
      render(
        <Root
          embedded
          search="tenantId=154&object=agency_profiles&view=records"
        />,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Papelera" }));
      const restore = async (label: string) => {
        const name = `Restaurar ${label}`;
        fireEvent.click(await screen.findByRole("button", { name }));
        const dialog = await screen.findByRole("dialog", { name });
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Restaurar" }),
        );
      };
      await restore(archived.displayName);

      if (outcome === "conflict") {
        expect(
          await screen.findByRole("button", {
            name: "Restaurar Agencia archivada de nuevo",
          }),
        ).toBeEnabled();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(failure).toHaveBeenCalledWith("La versión cambió.");
        expect(versions).toEqual([2]);
        await restore("Agencia archivada de nuevo");
        await waitFor(() => expect(versions).toEqual([2, 4]));
      } else {
        await waitFor(() =>
          expect(transport.mock.calls).toContainEqual([
            recordPath,
            expect.objectContaining({ method: "GET", cache: "no-store" }),
          ]),
        );
        expect(versions).toEqual([2]);
        if (outcome === "unchanged") {
          await waitFor(() => expect(failure).toHaveBeenCalled());
          expect(success).not.toHaveBeenCalled();
          expect(
            screen.getByRole("dialog", { name: "Restaurar Agencia archivada" }),
          ).toBeVisible();
          return;
        }
        expect(failure).not.toHaveBeenCalled();
      }
      await waitFor(() =>
        expect(success).toHaveBeenCalledWith("Registro restaurado"),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole("button", {
            name: /^Restaurar Agencia archivada/,
          }),
        ).not.toBeInTheDocument(),
      );
    } finally {
      failure.mockRestore();
      success.mockRestore();
    }
  },
);

it.each([false, true])(
  "offers trash for bulk deletion of native records (scoped: %s)",
  async (scoped) => {
    const object = scoped
      ? {
          ...agencyProfiles,
          config: {
            ...agencyProfiles.config,
            studio: {
              capabilities: {
                list: true,
                read: true,
                create: false,
                update: false,
                delete: true,
                schema: false,
                customFields: false,
              },
            },
          },
        }
      : agencyProfiles;
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path === "/api/views/agency_profiles")
        return Response.json({ data: [], default: null });
      if (path.startsWith("/api/records/agency_profiles"))
        return Response.json({
          data: [
            {
              id: "agency-1",
              displayName: "Savia",
              shortName: "SV",
              email: "hola@savia.test",
              internalId: "profile-1",
            },
          ],
          total: 1,
        });
      return Response.json({ data: {} });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      businessSetupEnabled: false,
      transport,
    });

    render(<Root embedded search="object=agency_profiles&view=records" />);

    const records = await screen.findByRole("region", {
      name: "Registros de Perfiles de agencia",
    });
    expect(within(records).getAllByRole("checkbox")).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Eliminar seleccionados" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(records).getAllByRole("checkbox")[0]);
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar seleccionados" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Eliminar registro",
    });
    expect(
      within(dialog).getByRole("button", { name: "Mover a papelera" }),
    ).toBeVisible();
  },
);

it("reveals directional controls for an overflowing records table", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  const viewport = records.querySelector(
    '[data-slot="table-container"]',
  ) as HTMLDivElement;
  const scrollBy = vi.fn();
  const measureWidth = vi.fn(() => 1200);
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: 480 },
    scrollLeft: { configurable: true, value: 0, writable: true },
    scrollWidth: { configurable: true, get: measureWidth },
    scrollBy: { configurable: true, value: scrollBy },
  });

  fireEvent(window, new Event("resize"));

  const next = await screen.findByRole("button", {
    name: "Ver columnas a la derecha",
  });
  fireEvent.click(next);
  expect(scrollBy).toHaveBeenCalledWith({ left: 384, behavior: "smooth" });

  measureWidth.mockClear();
  viewport.scrollTop = 48;
  fireEvent.scroll(viewport);
  viewport.scrollTop = 96;
  fireEvent.scroll(viewport);
  expect(measureWidth).not.toHaveBeenCalled();

  viewport.scrollLeft = 384;
  fireEvent.scroll(viewport);
  expect(
    await screen.findByRole("button", { name: "Ver columnas a la izquierda" }),
  ).toBeVisible();
  measureWidth.mockReturnValue(480);
  fireEvent(window, new Event("resize"));
  expect(
    screen.queryByRole("button", { name: "Ver columnas a la derecha" }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Ver columnas a la izquierda" }),
  ).toBeNull();
});

it("explains how to recover after hiding every table column", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: [], total: 0 });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );
  const panel = await findViewConfigPanel();
  fireEvent.click(
    within(panel).getByRole("button", { name: "Ocultar todas las columnas" }),
  );
  fireEvent.click(
    within(panel).getByRole("button", { name: "Cerrar configuración" }),
  );

  expect(await screen.findByText("No hay columnas visibles")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Configurar columnas" }),
  ).toBeVisible();
});

it("exposes server-backed table filters for agency profiles", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);
  fireEvent.click(await screen.findByRole("button", { name: "Filtros" }));
  fireEvent.click(screen.getByRole("button", { name: "Añadir filtro" }));
  expect(
    screen.getByRole("combobox", { name: "Campo del filtro 1" }),
  ).toBeVisible();
  expect(
    screen.getByRole("combobox", { name: "Operador del filtro 1" }),
  ).toHaveTextContent("Contiene");
  fireEvent.change(
    screen.getByRole("textbox", { name: "Valor del filtro 1" }),
    {
      target: { value: "Agen" },
    },
  );
  const recordRequests = () =>
    transport.mock.calls
      .map(([path]) => String(path))
      .filter((path) => path.includes("/api/records/agency_profiles"));
  expect(
    recordRequests().some((path) => decodeURIComponent(path).includes("Agen")),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
  await waitFor(() =>
    expect(
      recordRequests().some((path) =>
        decodeURIComponent(path).includes("Agen"),
      ),
    ).toBe(true),
  );
});

it("lists custom views and deletes them from the configuration drawer", async () => {
  let savedViews = [
    {
      id: "view-test",
      name: "Test",
      config: {
        columns: ["displayName", "shortName"],
        columnOrder: ["displayName", "shortName"],
        columnAliases: {},
      },
    },
  ];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles" && init?.method !== "DELETE")
      return Response.json({ data: savedViews, default: null });
    if (
      path === "/api/views/agency_profiles/view-test" &&
      init?.method === "DELETE"
    ) {
      savedViews = [];
      return Response.json({ data: { id: "view-test", deleted: true } });
    }
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);
  expect(await screen.findByRole("button", { name: "Test" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Configurar vista" }));

  const panel = await findViewConfigPanel();
  expect(
    within(panel).getByRole("heading", { name: "Mis vistas" }),
  ).toBeVisible();
  fireEvent.click(
    within(panel).getByRole("button", { name: "Eliminar vista Test" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Eliminar vista Test",
  });
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Eliminar" }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Test" }),
    ).not.toBeInTheDocument(),
  );
});

it("opens a searchable table-column panel and restores the default selection", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [] });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );

  const panel = await findViewConfigPanel();
  expect(within(panel).getByText("4 de 4 columnas visibles")).toBeVisible();
  expect(
    within(panel).getByRole("searchbox", { name: "Buscar columna" }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("button", { name: "Restablecer columnas" }),
  ).toBeVisible();
  const hideAll = within(panel).getByRole("button", {
    name: "Ocultar todas las columnas",
  });
  fireEvent.click(hideAll);
  expect(within(panel).getByText("0 de 4 columnas visibles")).toBeVisible();
  fireEvent.click(
    within(panel).getByRole("button", { name: "Mostrar todas las columnas" }),
  );
  expect(within(panel).getByText("4 de 4 columnas visibles")).toBeVisible();
  expect(
    within(panel).getByRole("list", { name: "Columnas de la tabla" }),
  ).toBeVisible();

  fireEvent.change(
    within(panel).getByRole("searchbox", { name: "Buscar columna" }),
    { target: { value: "email" } },
  );
  expect(
    within(panel).getByRole("listitem", {
      name: "Campo channels · email",
    }),
  ).toBeVisible();
  expect(
    within(panel).queryByRole("listitem", {
      name: "Campo organization · displayName",
    }),
  ).not.toBeInTheDocument();

  const emailColumn = within(panel).getByRole("listitem", {
    name: "Campo channels · email",
  });
  expect(within(emailColumn).getByText("Visible")).toBeVisible();
  const emailVisibility = within(emailColumn).getByRole("switch", {
    name: "Visible channels · email",
  });
  expect(emailVisibility).toHaveAttribute("aria-checked", "true");
  fireEvent.click(emailVisibility);
  expect(emailVisibility).toHaveAttribute("aria-checked", "false");
  expect(within(emailColumn).getByText("Oculta")).toBeVisible();
  expect(within(panel).getByText("3 de 4 columnas visibles")).toBeVisible();
  fireEvent.click(
    within(panel).getByRole("button", { name: "Restablecer columnas" }),
  );
  expect(within(emailColumn).getByText("Visible")).toBeVisible();
  expect(within(panel).getByText("4 de 4 columnas visibles")).toBeVisible();
});

it("selects saved views and reorders columns in both directions by touch", async () => {
  const mobile = vi.spyOn(mobileHooks, "useIsMobile").mockReturnValue(true);
  try {
    setStudioRuntime({
      embedded: true,
      tenantId: 0,
      businessSetupEnabled: false,
      transport: async (path) => {
        if (path === "/api/objects")
          return Response.json({ data: [agencyProfiles] });
        if (path === "/api/views/agency_profiles")
          return Response.json({
            data: [{ id: "recent", name: "Recientes", config: { q: "Savia" } }],
          });
        return Response.json({ data: [], total: 0 });
      },
    });
    render(<Root embedded search="object=agency_profiles&view=records" />);
    const views = await screen.findByRole(
      "combobox",
      { name: "Mis vistas" },
      studioViewWait,
    );
    fireEvent.change(views, { target: { value: "recent" } });
    expect(screen.getByDisplayValue("Savia")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Todos los registros" }),
    );
    expect(screen.queryByDisplayValue("Savia")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configurar vista" }));
    const panel = await findViewConfigPanel();
    expect(
      within(panel).getAllByRole("button", { name: /^Cerrar/ }),
    ).toHaveLength(1);
    const fields = within(panel).getByRole("list", {
      name: "Columnas de la tabla",
    });
    const order = () =>
      within(fields)
        .getAllByRole("textbox")
        .map((input) => (input as HTMLInputElement).value);
    const original = order();
    const first = within(fields).getAllByRole("listitem")[0]!;
    const up = within(first).getByRole("button", { name: /^Subir / });
    expect(up).toBeDisabled();
    fireEvent.click(within(first).getByRole("button", { name: /^Bajar / }));
    expect(order()).toEqual([original[1], original[0], ...original.slice(2)]);
    fireEvent.click(up);
    expect(order()).toEqual(original);
    fireEvent.click(within(first).getByText("Visible"));
    expect(within(first).getByRole("switch")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    fireEvent.change(
      within(panel).getByRole("searchbox", { name: "Buscar columna" }),
      { target: { value: "email" } },
    );
    expect(
      within(fields).getByRole("button", { name: /^Bajar / }),
    ).toBeDisabled();
  } finally {
    mobile.mockRestore();
  }
});

it("applies aliases, visibility and drag order to the current table only", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [] });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );

  const panel = await findViewConfigPanel();
  fireEvent.change(
    within(panel).getByRole("textbox", {
      name: "Alias de organization · displayName",
    }),
    { target: { value: "Nombre de agencia" } },
  );

  const source = within(panel).getByRole("listitem", {
    name: "Campo organization · shortName",
  });
  const target = within(panel).getByRole("listitem", {
    name: "Campo organization · displayName",
  });
  expect(source).not.toHaveAttribute("draggable");
  fireEvent.dragStart(
    within(source).getByRole("button", { name: /Reordenar/ }),
  );
  fireEvent.dragOver(target);
  fireEvent.drop(target);

  fireEvent.click(
    within(panel).getByRole("switch", {
      name: "Visible organization · shortName",
    }),
  );

  expect(
    within(panel)
      .getAllByRole("listitem")
      .slice(0, 2)
      .map((item) => item.getAttribute("aria-label")),
  ).toEqual([
    "Campo organization · shortName",
    "Campo organization · displayName",
  ]);

  fireEvent.click(
    within(panel).getByRole("button", { name: "Cerrar configuración" }),
  );

  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  expect(
    within(records).getByRole("columnheader", { name: "Nombre de agencia" }),
  ).toBeVisible();
  expect(
    within(records).queryByRole("columnheader", {
      name: "organization · shortName",
    }),
  ).not.toBeInTheDocument();
});

it("saves table aliases and restores them after reopening the records view", async () => {
  let revision = 0;
  let defaultConfig: Record<string, unknown> | null = null;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({
        data: [],
        default: defaultConfig ? { config: defaultConfig } : null,
        defaultRevision: String(revision),
      });
    if (
      path === "/api/views/agency_profiles/default" &&
      init?.method === "PUT"
    ) {
      defaultConfig = JSON.parse(String(init.body)).config;
      return Response.json({
        data: { config: defaultConfig, revision: String(++revision) },
      });
    }
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  const first = render(
    <Root embedded search="object=agency_profiles&view=records" />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );
  const panel = await findViewConfigPanel();
  const save = within(panel).getByRole("button", { name: "Guardar cambios" });
  expect(save).toBeDisabled();
  fireEvent.change(
    within(panel).getByRole("textbox", {
      name: "Alias de organization · displayName",
    }),
    { target: { value: "Nombre de agencia" } },
  );
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() =>
    expect(defaultConfig).toMatchObject({
      columnAliases: { displayName: "Nombre de agencia" },
    }),
  );

  first.unmount();
  render(<Root embedded search="object=agency_profiles&view=records" />);
  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  await waitFor(() =>
    expect(
      within(records).getByRole("columnheader", {
        name: "Nombre de agencia",
      }),
    ).toBeVisible(),
  );
});

it.each(["conflict", "committed", "unchanged", "legacy"] as const)(
  "reconciles a default table save with outcome %s",
  async (outcome) => {
    const object = agencyProfiles.name;
    const viewsPath = `/api/views/${object}`;
    let current = {
      data: [],
      default: { config: { columnAliases: { displayName: "Inicial" } } },
      defaultRevision: "v1",
    };
    const submitted: Array<{
      expectedRevision: string;
      config: typeof current.default.config;
    }> = [];
    const client = createStudioQueryClient();
    const success = vi.spyOn(toast, "success");
    const failure = vi.spyOn(toast, "error");
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/objects")
        return Response.json({ data: [agencyProfiles] });
      if (path === viewsPath) {
        if (outcome === "legacy" && init?.cache !== "no-store")
          return Response.json({
            data: current.data,
            default: current.default,
          });
        return Response.json(current);
      }
      if (path === `${viewsPath}/default` && init?.method === "PUT") {
        const body = JSON.parse(
          String(init.body),
        ) as (typeof submitted)[number];
        submitted.push(body);
        if (body.expectedRevision !== current.defaultRevision) {
          return Response.json(
            { error: "Otro administrador guardó primero." },
            { status: 409 },
          );
        }
        if (
          outcome === "committed" ||
          outcome === "legacy" ||
          submitted.length > 1
        ) {
          current = {
            ...current,
            default: { config: body.config },
            defaultRevision: "v3",
          };
        }
        if (outcome !== "legacy" && submitted.length < 2) {
          return Response.json(
            { error: "Se interrumpió la respuesta." },
            { status: 408 },
          );
        }
        return Response.json({
          data: {
            config: current.default.config,
            revision: current.defaultRevision,
          },
        });
      }
      return Response.json({ data: [], total: 0 });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 155,
      businessSetupEnabled: false,
      transport,
    });

    try {
      render(
        <Root
          embedded
          search={`tenantId=155&object=${object}&view=records`}
          queryClient={client}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Configurar vista" }),
      );
      const panel = await findViewConfigPanel();
      const alias = within(panel).getByRole("textbox", {
        name: "Alias de organization · displayName",
      });
      const save = within(panel).getByRole("button", {
        name: "Guardar cambios",
      });
      await waitFor(() => expect(alias).toHaveValue("Inicial"));
      fireEvent.change(alias, { target: { value: "Mi edición" } });
      if (outcome === "conflict") {
        current = {
          ...current,
          default: { config: { columnAliases: { displayName: "Del equipo" } } },
          defaultRevision: "v2",
        };
        // A background refresh must not change the revision of the visible draft.
        await act(async () => {
          client.setQueryData(["views", object], current);
        });
        expect(alias).toHaveValue("Mi edición");
      }
      fireEvent.click(save);

      if (outcome === "legacy") {
        await waitFor(() => expect(alias).toHaveValue("Inicial"));
        expect(submitted).toHaveLength(0);
        expect(
          transport.mock.calls.some(
            ([path, init]) => path === viewsPath && init?.cache === "no-store",
          ),
        ).toBe(true);
        fireEvent.change(alias, { target: { value: "Edición revisada" } });
        fireEvent.click(save);
        await waitFor(() =>
          expect(submitted[0]).toMatchObject({
            expectedRevision: "v1",
            config: { columnAliases: { displayName: "Edición revisada" } },
          }),
        );
        await waitFor(() =>
          expect(success).toHaveBeenCalledWith("Cambios de tabla guardados"),
        );
        return;
      }

      await waitFor(() =>
        expect(submitted[0]).toMatchObject({
          expectedRevision: "v1",
          config: { columnAliases: { displayName: "Mi edición" } },
        }),
      );
      await waitFor(() =>
        expect(
          transport.mock.calls.some(
            ([path, init]) => path === viewsPath && init?.cache === "no-store",
          ),
        ).toBe(true),
      );
      if (outcome === "committed") {
        await waitFor(() =>
          expect(success).toHaveBeenCalledWith("Cambios de tabla guardados"),
        );
        expect(failure).not.toHaveBeenCalled();
        expect(submitted).toHaveLength(1);
        return;
      }
      await waitFor(() => expect(failure).toHaveBeenCalled());
      expect(success).not.toHaveBeenCalled();
      expect(submitted).toHaveLength(1);

      if (outcome === "conflict") {
        await waitFor(() => expect(alias).toHaveValue("Del equipo"));
        expect(save).toBeDisabled();
        fireEvent.change(alias, { target: { value: "Edición revisada" } });
        fireEvent.click(save);
        await waitFor(() =>
          expect(submitted[1]).toMatchObject({
            expectedRevision: "v2",
            config: { columnAliases: { displayName: "Edición revisada" } },
          }),
        );
        await waitFor(() =>
          expect(success).toHaveBeenCalledWith("Cambios de tabla guardados"),
        );
      }
    } finally {
      failure.mockRestore();
      success.mockRestore();
    }
  },
);

it("shows a per-row delete action for collections that allow deletion", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
            _version: 1,
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  const button = within(records).getByRole("button", {
    name: "Eliminar Savia",
  });
  expect(button).toHaveAccessibleDescription("Mover a papelera");
  expect(
    records.querySelector('tbody [data-slot="tooltip-trigger"]'),
  ).toBeNull();
  // JSDOM has no layout. Floating UI hides detached anchors in a zero-size
  // viewport. Assert mount identity here and check visibility in Chromium.
  fireEvent.pointerOver(button, { pointerType: "mouse" });
  const pointerHint = await screen.findByRole("tooltip", { hidden: true });
  expect(pointerHint).toHaveTextContent("Mover a papelera");
  fireEvent.pointerOut(button);
  expect(pointerHint).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Tab" });
  act(() => button.focus());
  const keyboardHint = await screen.findByRole("tooltip", { hidden: true });
  expect(keyboardHint).toHaveTextContent("Mover a papelera");
  expect(button).toHaveFocus();
  fireEvent.scroll(records);
  expect(keyboardHint).toBeInTheDocument();
  fireEvent.keyDown(button, { key: "Escape" });
  await waitFor(() => expect(keyboardHint).not.toBeInTheDocument());
  expect(button).toHaveFocus();
});

it("hides per-row delete when the collection does not allow deletion", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
            _version: 1,
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const records = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  expect(
    within(records).queryByRole("button", { name: /Eliminar/ }),
  ).not.toBeInTheDocument();
});

it("deletes a record from the row action after confirmation", async () => {
  let records = [
    {
      id: "agency-1",
      displayName: "Savia",
      shortName: "SV",
      email: "hola@savia.test",
      internalId: "profile-1",
      _version: 1,
    },
  ];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (
      path === "/api/records/agency_profiles/agency-1?version=1" &&
      init?.method === "DELETE"
    ) {
      records = [];
      return Response.json({ data: { id: "agency-1", deleted: true } });
    }
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: records, total: records.length });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const recordsRegion = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  fireEvent.click(
    within(recordsRegion).getByRole("button", { name: "Eliminar Savia" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Eliminar Savia",
  });
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() =>
    expect(
      transport.mock.calls.some(
        ([path, init]) =>
          path === "/api/records/agency_profiles/agency-1?version=1" &&
          init?.method === "DELETE",
      ),
    ).toBe(true),
  );
  await waitFor(() =>
    expect(within(recordsRegion).queryByText("Savia")).not.toBeInTheDocument(),
  );
});

it("closes and refreshes a stale row-delete confirmation before allowing a retry", async () => {
  let record:
    | {
        id: string;
        displayName: string;
        shortName: string;
        email: string;
        internalId: string;
        _version: number;
      }
    | undefined = {
    id: "agency-1",
    displayName: "Savia",
    shortName: "SV",
    email: "hola@savia.test",
    internalId: "profile-1",
    _version: 1,
  };
  const deletes: string[] = [];
  let recordListReads = 0;
  let releaseRefresh: ((response: Response) => void) | undefined;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (init?.method === "DELETE") {
      deletes.push(path);
      if (path.endsWith("?version=1")) {
        record = { ...record, displayName: "Savia actualizada", _version: 2 };
        return Response.json({ error: "El registro cambió" }, { status: 409 });
      }
      if (path.endsWith("?version=2")) {
        const id = record?.id ?? "agency-1";
        record = undefined;
        return Response.json({ data: { id, deleted: true } });
      }
    }
    if (path.startsWith("/api/records/agency_profiles?")) {
      recordListReads += 1;
      if (recordListReads === 2) {
        return await new Promise<Response>((resolve) => {
          releaseRefresh = resolve;
        });
      }
      return Response.json({
        data: record ? [record] : [],
        total: record ? 1 : 0,
      });
    }
    return Response.json({ data: record });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const recordsRegion = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  fireEvent.click(
    within(recordsRegion).getByRole("button", { name: "Eliminar Savia" }),
  );
  const staleConfirmation = await screen.findByRole("dialog", {
    name: "Eliminar Savia",
  });
  fireEvent.click(
    within(staleConfirmation).getByRole("button", { name: "Mover a papelera" }),
  );

  await waitFor(() =>
    expect(deletes).toEqual([
      "/api/records/agency_profiles/agency-1?version=1",
    ]),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(releaseRefresh).toBeTypeOf("function"));
  expect(
    within(recordsRegion).getByRole("button", { name: "Eliminar Savia" }),
  ).toBeDisabled();
  releaseRefresh?.(Response.json({ data: [record], total: 1 }));
  expect(
    await within(recordsRegion).findByText("Savia actualizada"),
  ).toBeVisible();

  fireEvent.click(
    within(recordsRegion).getByRole("button", {
      name: "Eliminar Savia actualizada",
    }),
  );
  const freshConfirmation = await screen.findByRole("dialog", {
    name: "Eliminar Savia actualizada",
  });
  fireEvent.click(
    within(freshConfirmation).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() =>
    expect(deletes).toEqual([
      "/api/records/agency_profiles/agency-1?version=1",
      "/api/records/agency_profiles/agency-1?version=2",
    ]),
  );
  await waitFor(() =>
    expect(
      within(recordsRegion).queryByText("Savia actualizada"),
    ).not.toBeInTheDocument(),
  );
});

it.each([
  "complete",
  "partial",
  "missing version",
  "version denied",
  "workspace changed",
])("reconciles a bulk deletion when the outcome is %s", async (scenario) => {
  const partial = scenario === "partial";
  const missingVersion = scenario === "missing version";
  const versionDenied = scenario === "version denied";
  const switchesWorkspace = scenario === "workspace changed";
  let records = [
    {
      id: "agency-1",
      displayName: "Savia",
      shortName: "SV",
      email: "hola@savia.test",
      internalId: "profile-1",
      _version: 1,
    },
    {
      id: "agency-2",
      displayName: "Norte",
      shortName: "NR",
      email: "norte@savia.test",
      internalId: "profile-2",
      _version:
        switchesWorkspace || missingVersion || versionDenied ? undefined : 2,
    },
  ];
  const submitted: Array<Array<{ id: string; version: number }>> = [];
  let supplyVersion!: () => void;
  const versionLookup = new Promise<void>((resolve) => {
    supplyVersion = resolve;
  });
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path === "/api/records/agency_profiles/agency-2" && missingVersion)
      return Response.json({ error: "Record not found" }, { status: 404 });
    if (path === "/api/records/agency_profiles/agency-2" && versionDenied)
      return Response.json({ error: "Access denied" }, { status: 403 });
    if (path === "/api/records/agency_profiles/agency-2" && switchesWorkspace) {
      await versionLookup;
      return Response.json({ data: { ...records[1], _version: 2 } });
    }
    if (
      path === "/api/records/agency_profiles/bulk" &&
      init?.method === "POST"
    ) {
      const body = JSON.parse(String(init.body)) as {
        action: string;
        records: Array<{ id: string; version: number }>;
      };
      expect(body.action).toBe("delete");
      submitted.push(body.records);
      const conflict = partial && submitted.length === 1;
      const outcomes = body.records.map(({ id }) =>
        conflict && id === "agency-2"
          ? { id, ok: false, error: "El registro cambió" }
          : { id, ok: true },
      );
      records = records
        .filter(
          (record) => !outcomes.some((row) => row.ok && row.id === record.id),
        )
        .map((record) => (conflict ? { ...record, _version: 3 } : record));
      return Response.json({ data: outcomes });
    }
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({ data: records, total: records.length });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const recordsRegion = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  const rowCheckboxes = within(recordsRegion).getAllByRole("checkbox");
  fireEvent.click(rowCheckboxes[1]);
  fireEvent.click(rowCheckboxes[2]);
  fireEvent.click(
    await screen.findByRole("button", { name: "Eliminar seleccionados" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Eliminar 2 registros",
  });
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Mover a papelera" }),
  );
  if (versionDenied) {
    await waitFor(() =>
      expect(
        transport.mock.calls.some(
          ([path]) => path === "/api/records/agency_profiles/agency-2",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(
        within(confirmation).getByRole("button", { name: "Mover a papelera" }),
      ).toBeEnabled(),
    );
    expect(submitted).toHaveLength(0);
    return;
  }
  if (switchesWorkspace) {
    await waitFor(() =>
      expect(
        transport.mock.calls.some(
          ([path]) => path === "/api/records/agency_profiles/agency-2",
        ),
      ).toBe(true),
    );
    const next = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({ data: [] }),
    );
    setStudioRuntime({ ...getStudioRuntime(), transport: next });
    await act(async () => supplyVersion());
    await waitFor(() =>
      expect(
        within(confirmation).getByRole("button", {
          name: "Mover a papelera",
        }),
      ).toBeEnabled(),
    );
    expect(submitted).toHaveLength(0);
    expect(
      next.mock.calls.some(
        ([path, init]) => path.endsWith("/bulk") && init?.method === "POST",
      ),
    ).toBe(false);
    return;
  }
  await waitFor(() =>
    expect(
      transport.mock.calls.some(
        ([path, init]) =>
          path === "/api/records/agency_profiles/bulk" &&
          init?.method === "POST",
      ),
    ).toBe(true),
  );
  await waitFor(() =>
    expect(within(recordsRegion).queryByText("Savia")).not.toBeInTheDocument(),
  );
  expect(submitted[0]).toEqual(
    missingVersion
      ? [{ id: "agency-1", version: 1 }]
      : [
          { id: "agency-1", version: 1 },
          { id: "agency-2", version: 2 },
        ],
  );
  if (missingVersion) {
    expect(
      within(within(recordsRegion).getByText("Norte").closest("tr")!).getByRole(
        "checkbox",
      ),
    ).toBeChecked();
    return;
  }
  if (partial) {
    const failedRow = within(recordsRegion).getByText("Norte").closest("tr")!;
    expect(within(failedRow).getByRole("checkbox")).toBeChecked();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar seleccionados" }),
    );
    const retry = await screen.findByRole("dialog", {
      name: "Eliminar registro",
    });
    fireEvent.click(
      within(retry).getByRole("button", { name: "Mover a papelera" }),
    );
    await waitFor(() =>
      expect(
        within(recordsRegion).queryByText("Norte"),
      ).not.toBeInTheDocument(),
    );
    expect(submitted[1]).toEqual([{ id: "agency-2", version: 3 }]);
  }
  expect(within(recordsRegion).queryByText("Norte")).not.toBeInTheDocument();
});

it.each(["complete", "read fails", "view changes"])(
  "selects every matching page before updating the selection (%s)",
  async (scenario) => {
    const filter = {
      logic: "and",
      conditions: [{ field: "shortName", op: "eq", value: "match" }],
    };
    const matching = Array.from({ length: 201 }, (_, offset) => ({
      id: `agency-${offset + 1}`,
      displayName: `Agency ${offset + 1}`,
      shortName: "match",
      _version: 1,
    }));
    const unfiltered = [
      { id: "outside", displayName: "Other agency", shortName: "other" },
      ...matching,
    ];
    const interrupted = scenario === "read fails";
    let failNextPage = interrupted;
    const blockedPage = Promise.withResolvers<void>();
    let pendingPageSignal: AbortSignal | null | undefined;
    const selectionQueries: URLSearchParams[] = [];
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/objects")
        return Response.json({ data: [agencyProfiles] });
      if (path === "/api/views/agency_profiles")
        return Response.json({
          data: [
            {
              id: "matches",
              name: "Coincidencias",
              config: { filters: filter },
            },
          ],
          default: null,
        });
      if (path.startsWith("/api/records/agency_profiles?")) {
        const query = new URLSearchParams(path.split("?", 2)[1]);
        const page = Number(query.get("page"));
        const requested = Number(query.get("perPage"));
        const perPage = Math.min(200, requested);
        if (requested > 25) selectionQueries.push(query);
        if (page === 2 && failNextPage) {
          failNextPage = false;
          return Response.json({ error: "Temporary error" }, { status: 503 });
        }
        if (page === 2 && scenario === "view changes") {
          pendingPageSignal = init?.signal;
          await blockedPage.promise;
        }
        const source =
          query.get("filters") === JSON.stringify(filter)
            ? matching
            : unfiltered;
        return Response.json({
          data: source.slice((page - 1) * perPage, page * perPage),
          total: source.length,
        });
      }
      return Response.json({ data: [] });
    });
    setStudioRuntime({ embedded: true, tenantId: 0, transport });
    render(<Root embedded search="object=agency_profiles&view=records" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Coincidencias" }),
    );
    await screen.findByText("1-25 de 201");
    const table = screen.getByRole("region", {
      name: "Registros de Perfiles de agencia",
    });
    fireEvent.click(within(table).getAllByRole("checkbox")[0]);
    const selectAll = screen.getByRole("button", { name: "Seleccionar todo" });
    const notify = vi.spyOn(toast, "error");
    try {
      fireEvent.click(selectAll);
      if (scenario === "view changes") {
        await waitFor(() => expect(pendingPageSignal?.aborted).toBe(false));
        fireEvent.click(
          screen.getByRole("button", { name: "Todos los registros" }),
        );
        await screen.findByText("1-25 de 202");
        expect(pendingPageSignal?.aborted).toBe(true);
        await act(async () => blockedPage.resolve());
        expect(screen.getByText("25 elementos seleccionados")).toBeVisible();
        expect(selectionQueries).toHaveLength(2);
        expect(notify).not.toHaveBeenCalled();
        return;
      }
      if (interrupted) {
        await waitFor(() =>
          expect(notify).toHaveBeenCalledWith(
            "No se pudieron seleccionar todos los registros. Reintenta.",
          ),
        );
        expect(screen.getByText("25 elementos seleccionados")).toBeVisible();
        fireEvent.click(selectAll);
      }
      expect(
        await screen.findByText("201 elementos seleccionados"),
      ).toBeVisible();
      expect(
        selectionQueries.map((query) => Number(query.get("page"))),
      ).toEqual(interrupted ? [1, 2, 1, 2, 3] : [1, 2, 3]);
      expect(
        selectionQueries.every(
          (query) => query.get("filters") === JSON.stringify(filter),
        ),
      ).toBe(true);
    } finally {
      blockedPage.resolve();
      notify.mockRestore();
    }
  },
);

it("retires a committed row after a lost bulk-delete response before retrying the rest", async () => {
  let records = [
    { id: "agency-1", displayName: "Savia", _version: 1 },
    { id: "agency-2", displayName: "Norte", _version: 2 },
  ];
  const submissions: Array<Array<{ id: string; version: number }>> = [];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (
      path === "/api/records/agency_profiles/bulk" &&
      init?.method === "POST"
    ) {
      const batch = (
        JSON.parse(String(init.body)) as {
          records: Array<{ id: string; version: number }>;
        }
      ).records;
      submissions.push(batch);
      if (submissions.length === 1) {
        records = records.filter((record) => record.id !== "agency-1");
        return Response.json(
          { error: "Response lost after deletion" },
          { status: 503 },
        );
      }
      records = records.filter(
        (record) => !batch.some(({ id }) => id === record.id),
      );
      return Response.json({
        data: batch.map(({ id }) => ({ id, ok: true })),
      });
    }
    if (path.startsWith("/api/records/agency_profiles/")) {
      const record = records.find(({ id }) => id === path.split("/").at(-1));
      return record
        ? Response.json({ data: record })
        : Response.json({ error: "Record not found" }, { status: 404 });
    }
    if (path.startsWith("/api/records/agency_profiles?"))
      return Response.json({ data: records, total: records.length });
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });
  render(<Root embedded search="object=agency_profiles&view=records" />);

  const table = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  const checkboxes = within(table).getAllByRole("checkbox");
  fireEvent.click(checkboxes[1]);
  fireEvent.click(checkboxes[2]);
  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  );
  const firstDialog = await screen.findByRole("dialog", {
    name: "Eliminar 2 registros",
  });
  fireEvent.click(
    within(firstDialog).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(submissions).toHaveLength(1));
  expect(submissions[0]).toEqual([
    { id: "agency-1", version: 1 },
    { id: "agency-2", version: 2 },
  ]);
  await screen.findByText("Norte");
  await waitFor(() => expect(firstDialog).not.toBeInTheDocument());

  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  );
  const retryDialog = await screen.findByRole("dialog", {
    name: "Eliminar 2 registros",
  });
  fireEvent.click(
    within(retryDialog).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(submissions).toHaveLength(2));
  expect(submissions[1]).toEqual([{ id: "agency-2", version: 2 }]);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Eliminar seleccionados" }),
    ).not.toBeInTheDocument(),
  );
  expect(records).toEqual([]);
});

it("does not resubmit an ambiguously deleted row until a retry read confirms it exists", async () => {
  let record:
    { id: string; displayName: string; _version: number } | undefined = {
    id: "agency-1",
    displayName: "Savia",
    _version: 1,
  };
  const submissions: Array<Array<{ id: string; version: number }>> = [];
  let inconclusiveReads = 1;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path === "/api/records/agency_profiles/agency-1") {
      if (inconclusiveReads > 0) {
        inconclusiveReads--;
        return Response.json(
          { error: "Read temporarily unavailable" },
          { status: 503 },
        );
      }
      return record
        ? Response.json({ data: record })
        : Response.json({ error: "Record not found" }, { status: 404 });
    }
    if (
      path === "/api/records/agency_profiles/bulk" &&
      init?.method === "POST"
    ) {
      const batch = (
        JSON.parse(String(init.body)) as {
          records: Array<{ id: string; version: number }>;
        }
      ).records;
      submissions.push(batch);
      if (submissions.length === 1)
        return Response.json({ error: "Response lost" }, { status: 503 });
      record = undefined;
      return Response.json({
        data: batch.map(({ id }) => ({ id, ok: true })),
      });
    }
    if (path.startsWith("/api/records/agency_profiles?"))
      return Response.json({
        data: record ? [record] : [],
        total: record ? 1 : 0,
      });
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });
  render(<Root embedded search="object=agency_profiles&view=records" />);

  const table = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  fireEvent.click(within(table).getAllByRole("checkbox")[1]);
  const deleteButton = await screen.findByRole("button", {
    name: "Eliminar seleccionados",
  });
  fireEvent.click(deleteButton);
  const firstDialog = await screen.findByRole("dialog", {
    name: "Eliminar registro",
  });
  fireEvent.click(
    within(firstDialog).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(submissions).toHaveLength(1));

  fireEvent.click(deleteButton);
  const blockedRetry = await screen.findByRole("dialog", {
    name: "Eliminar registro",
  });
  fireEvent.click(
    within(blockedRetry).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(inconclusiveReads).toBe(0));
  expect(submissions).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  ).toBeVisible();

  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  );
  const finalRetry = await screen.findByRole("dialog", {
    name: "Eliminar registro",
  });
  fireEvent.click(
    within(finalRetry).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(submissions).toHaveLength(2));
  expect(submissions[1]).toEqual([{ id: "agency-1", version: 1 }]);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Eliminar seleccionados" }),
    ).not.toBeInTheDocument(),
  );
});

it("deletes selections above one server batch and keeps unconfirmed rows after a later request fails", async () => {
  const client = createStudioQueryClient();
  let records = Array.from({ length: 201 }, (_, offset) => ({
    id: `agency-${offset + 1}`,
    displayName: `Agency ${offset + 1}`,
    _version: 1,
  }));
  const submissions: Array<Array<{ id: string; version: number }>> = [];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json({ data: [agencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (
      path === "/api/records/agency_profiles/bulk" &&
      init?.method === "POST"
    ) {
      const batch = JSON.parse(String(init.body))
        .records as (typeof submissions)[number];
      submissions.push(batch);
      if (batch.length > 200)
        return Response.json(
          { error: "Batch exceeds 200 records" },
          { status: 422 },
        );
      if (submissions.length === 2)
        return Response.json(
          { error: "Interrupted before confirmation" },
          { status: 503 },
        );
      const ids = new Set(batch.map(({ id }) => id));
      records = records.filter(({ id }) => !ids.has(id));
      if (submissions.length === 1)
        await client.invalidateQueries({
          queryKey: ["agency_profiles", "getList"],
        });
      return Response.json({ data: batch.map(({ id }) => ({ id, ok: true })) });
    }
    if (path.startsWith("/api/records/agency_profiles/"))
      return Response.json({
        data: records.find(({ id }) => id === path.split("/").at(-1)),
      });
    if (path.startsWith("/api/records/agency_profiles?")) {
      const params = new URLSearchParams(path.split("?", 2)[1]);
      const perPage = Math.min(200, Number(params.get("perPage")) || 25);
      const offset = (Number(params.get("page")) - 1) * perPage;
      return Response.json({
        data: records.slice(offset, offset + perPage),
        total: records.length,
      });
    }
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });
  render(
    <Root
      embedded
      search="object=agency_profiles&view=records"
      queryClient={client}
    />,
  );
  const table = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  for (let page = 0; page < 9; page++) {
    if (page > 0)
      fireEvent.click(
        within(table).getByRole("link", { name: "Página siguiente" }),
      );
    const range = `${page * 25 + 1}-${Math.min((page + 1) * 25, 201)} de 201`;
    await waitFor(() => {
      expect(table.closest("[aria-busy]")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      expect(
        within(table).getByText(range, { exact: true }),
      ).toBeInTheDocument();
    });
    fireEvent.click(within(table).getAllByRole("checkbox")[0]);
  }
  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveAccessibleName("Eliminar 201 registros");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() =>
    expect(submissions.map((batch) => batch.length)).toEqual([200, 1]),
  );
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  await screen.findByText("1-1 de 1");
  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar seleccionados" }),
  );
  const retry = await screen.findByRole("dialog", {
    name: "Eliminar registro",
  });
  fireEvent.click(
    within(retry).getByRole("button", { name: "Mover a papelera" }),
  );
  await waitFor(() => expect(submissions).toHaveLength(3));
  expect(submissions[2]).toEqual([{ id: "agency-201", version: 1 }]);
});

it("offers individual HubSpot archive without a bulk selection", async () => {
  const collection = hubspotContacts.config.studio.collection;
  const object = {
    ...hubspotContacts,
    config: {
      ...hubspotContacts.config,
      studio: {
        collection: {
          ...collection,
          capabilities: { ...collection.capabilities, delete: true },
        },
      },
    },
  };
  let contacts = [{ id: "hubspot-1", firstname: "Test contact" }];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (path.startsWith("/api/records/hubspot_contacts?"))
      return Response.json({ data: contacts, total: contacts.length });
    if (
      path === "/api/records/hubspot_contacts/hubspot-1?version=local" &&
      init?.method === "DELETE"
    ) {
      contacts = [];
      return Response.json({ data: { id: "hubspot-1", deleted: true } });
    }
    return Response.json({ data: [] });
  });
  setStudioRuntime({ embedded: true, tenantId: 0, transport });
  render(<Root embedded search="object=hubspot_contacts&view=records" />);
  const recordsRegion = await screen.findByRole("region", {
    name: "Registros de Contactos",
  });
  expect(within(recordsRegion).queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(
    within(recordsRegion).getByRole("button", { name: "Eliminar hubspot-1" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Eliminar hubspot-1",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Archivar en HubSpot" }),
  );
  await waitFor(() =>
    expect(
      transport.mock.calls.filter(([, init]) => init?.method === "DELETE"),
    ).toEqual([
      [
        "/api/records/hubspot_contacts/hubspot-1?version=local",
        expect.objectContaining({ method: "DELETE" }),
      ],
    ]),
  );
  await waitFor(() =>
    expect(screen.queryByText("Test contact")).not.toBeInTheDocument(),
  );
  expect(transport.mock.calls.some(([path]) => path.endsWith("/bulk"))).toBe(
    false,
  );
});

it("does not offer bulk delete for collections without delete capability", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
            _version: 1,
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);

  const recordsRegion = await screen.findByRole("region", {
    name: "Registros de Perfiles de agencia",
  });
  expect(within(recordsRegion).queryByRole("checkbox")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Eliminar seleccionados" }),
  ).not.toBeInTheDocument();
});

it("opens source-form settings directly without mounting the table controls", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [sourceAgencyProfiles] });
    return Response.json({ data: [], total: 0, default: null });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });
  render(
    <Root
      embedded
      search="object=agency_profiles&view=records&configure=form"
    />,
  );
  const panel = await findViewConfigPanel();
  expect(
    await within(panel).findByRole(
      "radio",
      { name: "Una columna" },
      studioViewWait,
    ),
  ).toBeChecked();
  expect(panel.querySelector(".view-column-item")).toBeNull();
  fireEvent.click(within(panel).getByRole("tab", { name: "Tabla" }));
  expect(panel.querySelectorAll(".view-column-item")).toHaveLength(4);
});

it("saves source-form column layout from the records configuration drawer", async () => {
  let savedObject: Record<string, unknown> | null = null;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/collection-catalog") return Response.json({ data: [] });
    if (path === "/api/objects")
      return Response.json({ data: [{ ...sourceAgencyProfiles, version: 1 }] });
    if (path === "/api/objects/agency_profiles" && init?.method === "PUT") {
      savedObject = JSON.parse(String(init.body));
      return Response.json({ data: { ...savedObject, version: 2 } });
    }
    if (path === "/api/views/agency_profiles")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/agency_profiles"))
      return Response.json({
        data: [
          {
            id: "agency-1",
            displayName: "Savia",
            shortName: "SV",
            email: "hola@savia.test",
            internalId: "profile-1",
          },
        ],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 0,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=agency_profiles&view=records" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Configurar vista" }),
  );
  const panel = await findViewConfigPanel();
  const search = within(panel).getByRole("searchbox", {
    name: "Buscar columna",
  });
  fireEvent.change(search, { target: { value: "email" } });
  fireEvent.click(within(panel).getByRole("tab", { name: "Formulario" }));
  expect(
    within(panel).queryByRole("combobox", {
      name: "Columnas del formulario",
    }),
  ).not.toBeInTheDocument();
  const oneColumn = await within(panel).findByRole("radio", {
    name: "Una columna",
  });
  const twoColumns = within(panel).getByRole("radio", {
    name: "Dos columnas",
  });
  expect(oneColumn).toBeChecked();
  expect(within(panel).getByTestId("form-layout-preview-1")).toBeVisible();
  expect(within(panel).getByTestId("form-layout-preview-2")).toBeVisible();
  fireEvent.click(twoColumns);
  expect(twoColumns).toBeChecked();
  expect(
    panel.querySelectorAll(".view-config-columns, .view-config-advanced"),
  ).toHaveLength(0);
  fireEvent.click(within(panel).getByRole("tab", { name: "Tabla" }));
  expect(
    within(panel).getByRole("searchbox", { name: "Buscar columna" }),
  ).toHaveValue("email");
  fireEvent.click(within(panel).getByRole("tab", { name: "Formulario" }));
  expect(
    await within(panel).findByRole("radio", { name: "Dos columnas" }),
  ).toBeChecked();

  fireEvent.click(
    within(panel).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() =>
    expect(savedObject).toMatchObject({
      config: { studio: { columns: 2 } },
    }),
  );
});

it.each(["clean", "background", "conflict", "committed", "unchanged"] as const)(
  "keeps the source-form draft tied to the schema it displayed (%s)",
  async (outcome) => {
    const initial = {
      ...sourceAgencyProfiles,
      version: 4,
      created_at: "2026-01-01T00:00:00Z",
      config: {
        ...sourceAgencyProfiles.config,
        studio: { ...sourceAgencyProfiles.config.studio, columns: 1 },
      },
    };
    const changed = {
      ...initial,
      version: 5,
      config: {
        ...initial.config,
        fields: {
          ...initial.config.fields,
          displayName: {
            ...initial.config.fields.displayName,
            label: "Nombre del equipo",
          },
        },
        studio: { ...initial.config.studio, columns: 3 },
      },
    };
    let current = initial;
    const submitted: (typeof initial)[] = [];
    const client = createStudioQueryClient();
    const success = vi.spyOn(toast, "success");
    const failure = vi.spyOn(toast, "error");
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/objects") return Response.json({ data: [current] });
      if (path === "/api/objects/agency_profiles" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as typeof initial;
        submitted.push(body);
        if (outcome === "conflict" && submitted.length === 1) {
          current = changed;
          return Response.json(
            { error: "Otra persona cambió la estructura." },
            { status: 409 },
          );
        }
        if (
          outcome === "committed" ||
          outcome === "background" ||
          submitted.length > 1
        ) {
          current = {
            ...body,
            created_at: initial.created_at,
            version: current.version + 1,
          };
        }
        if (outcome === "background" || submitted.length > 1)
          return Response.json({ data: current });
        return Response.json(
          { error: "Se interrumpió el guardado." },
          { status: 408 },
        );
      }
      return Response.json({ data: [], total: 0 });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 156,
      businessSetupEnabled: false,
      transport,
    });

    try {
      render(
        <Root
          embedded
          search="tenantId=156&object=agency_profiles&view=records"
          queryClient={client}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Configurar vista" }),
      );
      const panel = await findViewConfigPanel();
      fireEvent.click(within(panel).getByRole("tab", { name: "Formulario" }));
      const twoColumns = await within(panel).findByRole("radio", {
        name: "Dos columnas",
      });
      const save = () =>
        within(panel).getByRole("button", { name: "Guardar cambios" });
      if (outcome === "clean") {
        current = changed;
        await act(async () => {
          client.setQueryData(getListObjectsQueryKey(), { data: [changed] });
        });
        await waitFor(() =>
          expect(
            within(panel).getByRole("radio", { name: "Tres columnas" }),
          ).toBeChecked(),
        );
        expect(
          within(panel).getByRole("textbox", {
            name: "Etiqueta de displayName",
          }),
        ).toHaveValue("Nombre del equipo");
        expect(save()).toBeDisabled();
        expect(submitted).toHaveLength(0);
        return;
      }
      fireEvent.click(twoColumns);

      if (outcome === "background") {
        current = changed;
        await act(async () => {
          client.setQueryData(getListObjectsQueryKey(), { data: [changed] });
        });
      }
      fireEvent.click(save());

      if (outcome !== "background") {
        await waitFor(() => expect(submitted[0]).toMatchObject({ version: 4 }));
        await waitFor(() =>
          expect(
            transport.mock.calls.some(
              ([path, init]) =>
                path === "/api/objects" && init?.cache === "no-store",
            ),
          ).toBe(true),
        );
      }
      if (outcome === "committed") {
        await waitFor(() =>
          expect(success).toHaveBeenCalledWith(
            "Distribución del formulario guardada",
          ),
        );
        expect(failure).not.toHaveBeenCalled();
        expect(submitted).toHaveLength(1);
        return;
      }
      if (outcome === "unchanged") {
        await waitFor(() => expect(failure).toHaveBeenCalled());
        expect(twoColumns).toBeChecked();
        expect(submitted).toHaveLength(1);
        expect(success).not.toHaveBeenCalled();
        return;
      }

      await waitFor(() =>
        expect(
          within(panel).getByRole("radio", { name: "Tres columnas" }),
        ).toBeChecked(),
      );
      expect(
        within(panel).getByRole("textbox", { name: "Etiqueta de displayName" }),
      ).toHaveValue("Nombre del equipo");
      expect(submitted).toHaveLength(outcome === "background" ? 0 : 1);
      expect(success).not.toHaveBeenCalled();
      fireEvent.click(twoColumns);
      fireEvent.click(save());
      await waitFor(() =>
        expect(submitted.at(-1)).toMatchObject({
          version: 5,
          config: {
            fields: { displayName: { label: "Nombre del equipo" } },
            studio: { columns: 2 },
          },
        }),
      );
      await waitFor(() =>
        expect(success).toHaveBeenCalledWith(
          "Distribución del formulario guardada",
        ),
      );
    } finally {
      failure.mockRestore();
      success.mockRestore();
    }
  },
);

it.each([true, false])(
  "reconciles a lost screen-deletion response only when the target is absent (committed: %s)",
  async (committed) => {
    const target = {
      name: "screen_to_remove",
      label: "Objetivo eliminado",
      description: "",
      version: 1,
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    };
    const fallback = {
      name: "remaining_screen",
      label: "Pantalla restante",
      description: "",
      version: 1,
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    };
    let serverObjects = [target, fallback];
    const requests: { path: string; init?: RequestInit }[] = [];
    let previewCalls = 0;
    let absentPreviewResponses = 0;
    let deleteCalls = 0;
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      requests.push({ path, init });
      const method = init?.method ?? "GET";
      if (path === "/api/bootstrap") return Response.json({ ok: true });
      if (path === "/api/objects" && method === "GET")
        return Response.json({ data: serverObjects });
      if (path === `/api/objects/${target.name}/deletion-preview`) {
        previewCalls += 1;
        if (!serverObjects.some(({ name }) => name === target.name)) {
          absentPreviewResponses += 1;
          return Response.json(
            { error: "El objeto no existe." },
            { status: 404 },
          );
        }
        return Response.json({
          data: {
            root: target.name,
            screens: [
              {
                name: target.name,
                label: target.label,
                recordCount: 0,
                blockedReason: null,
              },
            ],
            totalRecords: 0,
            token: `preview-${previewCalls}`,
          },
        });
      }
      if (path === `/api/objects/${target.name}` && method === "DELETE") {
        deleteCalls += 1;
        if (committed)
          serverObjects = serverObjects.filter(
            ({ name }) => name !== target.name,
          );
        return Response.json(
          { error: "The deletion response timed out." },
          { status: 408 },
        );
      }
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 45,
      businessSetupEnabled: false,
      transport,
    });
    window.history.replaceState(
      null,
      "",
      `/?tenantId=45&object=${target.name}&view=admin&tab=screens`,
    );

    render(
      <Root
        embedded
        search={`tenantId=45&object=${target.name}&view=admin&tab=screens`}
      />,
    );

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: `Eliminar pantalla ${target.label}` },
        studioViewWait,
      ),
    );
    const rowConfirmation = await screen.findByText(
      `¿Eliminar «${target.label}» del menú? Los registros se conservarán.`,
    );
    fireEvent.click(
      within(rowConfirmation.closest(".screen-admin-removal")!).getByRole(
        "button",
        { name: "Eliminar permanentemente" },
      ),
    );
    const deletionDialog = await screen.findByRole("dialog", {
      name: "Eliminar pantalla permanentemente",
    });
    fireEvent.click(
      within(deletionDialog).getByRole("button", {
        name: "Eliminar permanentemente",
      }),
    );

    await waitFor(() => expect(deleteCalls).toBe(1));
    await waitFor(() => expect(previewCalls).toBeGreaterThan(1));
    const requestsAfterDelete = requests.slice(
      requests.findIndex(
        ({ path, init }) =>
          path === `/api/objects/${target.name}` && init?.method === "DELETE",
      ) + 1,
    );
    expect(
      requestsAfterDelete.some(
        ({ path, init }) =>
          path === `/api/objects/${target.name}/deletion-preview` &&
          (init?.method ?? "GET") === "GET" &&
          init?.cache === "no-store",
      ),
    ).toBe(true);
    expect(
      requestsAfterDelete.some(
        ({ path, init }) =>
          path === "/api/objects" &&
          (init?.method ?? "GET") === "GET" &&
          init?.cache === "no-store",
      ),
    ).toBe(true);

    if (committed) {
      expect(absentPreviewResponses).toBeGreaterThan(0);
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", {
            name: "Eliminar pantalla permanentemente",
          }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole("button", {
          name: `Eliminar pantalla ${target.label}`,
        }),
      ).not.toBeInTheDocument();
      const location = new URLSearchParams(window.location.search);
      expect(location.get("object")).toBe(fallback.name);
      expect(location.get("view")).toBe("admin");
    } else {
      expect(
        screen.getByRole("dialog", {
          name: "Eliminar pantalla permanentemente",
        }),
      ).toBeVisible();
      expect(
        within(
          screen.getByRole("dialog", {
            name: "Eliminar pantalla permanentemente",
          }),
        ).getByRole("button", { name: "Eliminar permanentemente" }),
      ).toBeEnabled();
      const location = new URLSearchParams(window.location.search);
      expect(location.get("object")).toBe(target.name);
      expect(deleteCalls).toBe(1);
    }
  },
);

it.each(["conflict", "committed", "unchanged"] as const)(
  "reconciles the authoritative screen menu after a save with outcome %s",
  async (outcome) => {
    const object = {
      name: "menu_screen",
      label: "Pantalla del menú",
      description: "",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    };
    const layout = (label: string): ScreenMenuLayout => ({
      version: 1,
      blocks: [
        { kind: "section", id: "section", label, screens: [object.name] },
      ],
    });
    let current = { menuLayout: layout("Inicial"), menuLayoutRevision: "v1" };
    const submitted: Array<{
      layout: ScreenMenuLayout;
      expectedRevision: string;
    }> = [];
    const success = vi.spyOn(toast, "success");
    const failure = vi.spyOn(toast, "error");
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/bootstrap") return Response.json({ ok: true });
      if (path === "/api/objects")
        return Response.json({ data: [object], ...current });
      if (path === "/api/objects/reorder" && init?.method === "PUT") {
        const body = JSON.parse(
          String(init.body),
        ) as (typeof submitted)[number];
        submitted.push(body);
        if (submitted.length === 1) {
          if (outcome === "conflict") {
            current = {
              menuLayout: layout("Concurrente"),
              menuLayoutRevision: "v2",
            };
            return Response.json({ error: "Conflict" }, { status: 409 });
          }
          if (outcome === "committed") {
            current = { menuLayout: body.layout, menuLayoutRevision: "v2" };
          }
          return Response.json({ error: "Timed out" }, { status: 408 });
        }
        current = { menuLayout: body.layout, menuLayoutRevision: "v3" };
        return Response.json({
          data: current.menuLayout,
          revision: current.menuLayoutRevision,
        });
      }
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 145,
      businessSetupEnabled: false,
      transport,
    });

    try {
      render(
        <Root
          embedded
          search="tenantId=145&object=menu_screen&view=admin&tab=screens"
        />,
      );

      const renameSection = async (previous: string, next: string) => {
        const input = await screen.findByRole(
          "textbox",
          { name: `Nombre de la sección ${previous}` },
          studioViewWait,
        );
        fireEvent.change(input, { target: { value: next } });
        fireEvent.blur(input);
      };
      await renameSection("Inicial", "Nuevo");

      await waitFor(() =>
        expect(submitted[0]).toEqual({
          layout: layout("Nuevo"),
          expectedRevision: "v1",
        }),
      );
      await waitFor(() =>
        expect(
          transport.mock.calls.some(
            ([path, init]) =>
              path === "/api/objects" && init?.cache === "no-store",
          ),
        ).toBe(true),
      );
      if (outcome === "committed") {
        await waitFor(() =>
          expect(success).toHaveBeenCalledWith("Menú de pantallas actualizado"),
        );
        expect(failure).not.toHaveBeenCalled();
        expect(
          await screen.findByRole("textbox", {
            name: "Nombre de la sección Nuevo",
          }),
        ).toHaveValue("Nuevo");
      } else {
        await waitFor(() => expect(failure).toHaveBeenCalled());
        expect(success).not.toHaveBeenCalled();
        const serverLabel = outcome === "conflict" ? "Concurrente" : "Inicial";
        expect(
          await screen.findByRole("textbox", {
            name: `Nombre de la sección ${serverLabel}`,
          }),
        ).toHaveValue(serverLabel);
      }
      expect(submitted).toHaveLength(1);

      if (outcome === "conflict") {
        await renameSection("Concurrente", "Revisado");
        await waitFor(() =>
          expect(submitted[1]).toEqual({
            layout: layout("Revisado"),
            expectedRevision: "v2",
          }),
        );
        expect(
          await screen.findByRole("textbox", {
            name: "Nombre de la sección Revisado",
          }),
        ).toHaveValue("Revisado");
      }
    } finally {
      success.mockRestore();
      failure.mockRestore();
    }
  },
);

it("uses the current server version before changing screen visibility", async () => {
  const object = {
    name: "versioned_screen",
    label: "Pantalla versionada",
    description: "",
    version: 1,
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  let serverVersion = 1;
  let serverHidden = false;
  const patchVersions: number[] = [];
  const requests: { path: string; init?: RequestInit }[] = [];
  const network = vi.fn(async (path: string, init?: RequestInit) => {
    requests.push({ path, init });
    if (path === "/api/bootstrap") return Response.json({ ok: true });
    if (path === "/api/objects")
      return Response.json({
        data: [
          {
            ...object,
            version: serverVersion,
            config: {
              ...object.config,
              studio: { screen: { hidden: serverHidden } },
            },
          },
          {
            ...object,
            name: "fallback_screen",
            label: "Pantalla auxiliar",
            version: 1,
          },
        ],
      });
    if (
      path === `/api/objects/${object.name}/screen` &&
      init?.method === "PATCH"
    ) {
      const body = JSON.parse(String(init.body)) as {
        hidden: boolean;
        version: number;
      };
      patchVersions.push(body.version);
      if (body.version !== serverVersion)
        return Response.json(
          { error: "La pantalla cambió; recarga antes de guardar." },
          { status: 409 },
        );
      serverVersion += 1;
      serverHidden = body.hidden;
      return Response.json({
        data: {
          ...object,
          version: serverVersion,
          config: {
            ...object.config,
            studio: { screen: { hidden: serverHidden } },
          },
        },
      });
    }
    return Response.json({ data: [] });
  });
  const store = await openLocalStore(crypto.randomUUID());
  const syncNow = vi.fn(async () => {});
  const transport = createLocalTransport(store, network, syncNow);
  setStudioRuntime({
    embedded: true,
    tenantId: 46,
    businessSetupEnabled: false,
    apiBasePath: "/v1/studio/46",
    transport,
    localWorkspace: {
      scope: store.scope,
      store,
      transport,
      syncNow,
      requestSync: vi.fn(),
      resolveBundle: vi.fn(),
      close: vi.fn(),
    },
  });

  try {
    render(
      <Root
        embedded
        search={`tenantId=46&object=${object.name}&view=admin&tab=screens`}
      />,
    );

    const visibility = await screen.findByRole("switch", {
      name: `Desactivar ${object.label}`,
    });
    await waitFor(() =>
      expect(
        requests.some(
          ({ path, init }) => path === "/api/objects" && init?.method === "GET",
        ),
      ).toBe(true),
    );
    serverVersion = 2;

    fireEvent.click(visibility);

    await waitFor(() => expect(patchVersions).toHaveLength(1));
    expect(patchVersions).toEqual([2]);
    expect(
      requests.some(
        ({ path, init }) =>
          path === "/api/objects" &&
          init?.method === "GET" &&
          init.cache === "no-store",
      ),
    ).toBe(true);
    expect(
      await screen.findByRole("switch", {
        name: `Activar ${object.label}`,
      }),
    ).toHaveAttribute("aria-checked", "false");
    expect(serverHidden).toBe(true);
  } finally {
    cleanup();
    await store.close();
  }
});

it("does not change visibility when the uncached catalog no longer contains the screen", async () => {
  const object = {
    name: "screen_removed_elsewhere",
    label: "Pantalla retirada",
    description: "",
    version: 1,
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  let existsOnServer = true;
  let patchCalls = 0;
  const error = vi.spyOn(toast, "error");
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/bootstrap") return Response.json({ ok: true });
    if (path === "/api/objects")
      return Response.json({ data: existsOnServer ? [object] : [] });
    if (
      path === `/api/objects/${object.name}/screen` &&
      init?.method === "PATCH"
    ) {
      patchCalls += 1;
      return Response.json({ data: object });
    }
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 47,
    businessSetupEnabled: false,
    transport,
  });

  render(
    <Root
      embedded
      search={`tenantId=47&object=${object.name}&view=admin&tab=screens`}
    />,
  );

  const visibility = await screen.findByRole("switch", {
    name: `Desactivar ${object.label}`,
  });
  existsOnServer = false;
  fireEvent.click(visibility);

  await waitFor(() =>
    expect(
      screen.queryByRole("switch", { name: `Desactivar ${object.label}` }),
    ).not.toBeInTheDocument(),
  );
  expect(patchCalls).toBe(0);
  expect(error).toHaveBeenCalledWith(
    "La pantalla ya no está disponible. Recarga la lista para continuar.",
  );
});

it.each(["before catalog read", "after catalog read"])(
  "keeps a replacement screen visible when it replaces the original %s",
  async (replacementTiming) => {
    const original = {
      name: "visibility_identity",
      label: "Pantalla original",
      description: "",
      version: 1,
      created_at: "2026-01-01T00:00:00.000Z",
      config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
    };
    const replacement = {
      ...original,
      label: "Pantalla de reemplazo",
      created_at: "2026-02-01T00:00:00.000Z",
    };
    let stored = original;
    let hidden = false;
    const patches: unknown[] = [];
    const transport = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/bootstrap") return Response.json({ ok: true });
      if (path === "/api/objects") return Response.json({ data: [stored] });
      if (
        path === "/api/objects/visibility_identity/screen" &&
        init?.method === "PATCH"
      ) {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        if (replacementTiming === "after catalog read") stored = replacement;
        if (
          body.created_at !== undefined &&
          body.created_at !== stored.created_at
        )
          return Response.json(
            { error: "La pantalla cambió; recarga antes de guardar." },
            { status: 409 },
          );
        hidden = body.hidden;
        stored = {
          ...stored,
          version: 2,
          config: { ...stored.config, studio: { screen: { hidden } } },
        };
        return Response.json({ data: stored });
      }
      return Response.json({ data: [] });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 49,
      businessSetupEnabled: false,
      transport,
    });
    render(
      <Root
        embedded
        search="tenantId=49&object=visibility_identity&view=admin&tab=screens"
      />,
    );

    const visibility = await screen.findByRole("switch", {
      name: "Desactivar Pantalla original",
    });
    if (replacementTiming === "before catalog read") stored = replacement;
    fireEvent.click(visibility);
    expect(
      await screen.findByRole("switch", {
        name: "Desactivar Pantalla de reemplazo",
      }),
    ).toBeInTheDocument();
    expect(hidden).toBe(false);
    expect(patches).toEqual(
      replacementTiming === "before catalog read"
        ? []
        : [{ hidden: true, version: 1, created_at: original.created_at }],
    );
  },
);

it("does not submit or acknowledge a visibility change after the workspace switches during refresh", async () => {
  const object = {
    name: "screen_workspace_switch",
    label: "Pantalla del espacio",
    description: "",
    version: 1,
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  let releaseFreshCatalog!: (response: Response) => void;
  let freshCatalogPending = false;
  let patchCalls = 0;
  const success = vi.spyOn(toast, "success");
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/bootstrap") return Response.json({ ok: true });
    if (path === "/api/objects" && init?.cache === "no-store") {
      freshCatalogPending = true;
      return await new Promise<Response>((resolve) => {
        releaseFreshCatalog = resolve;
      });
    }
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (
      path === `/api/objects/${object.name}/screen` &&
      init?.method === "PATCH"
    ) {
      patchCalls += 1;
      return Response.json({ data: object });
    }
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 48,
    businessSetupEnabled: false,
    transport,
  });

  render(
    <Root
      embedded
      search={`tenantId=48&object=${object.name}&view=admin&tab=screens`}
    />,
  );

  const visibility = await screen.findByRole("switch", {
    name: `Desactivar ${object.label}`,
  });
  fireEvent.click(visibility);
  await waitFor(() => expect(freshCatalogPending).toBe(true));
  expect(visibility).toBeDisabled();
  setStudioRuntime({
    embedded: true,
    tenantId: 49,
    businessSetupEnabled: false,
    transport: vi.fn(async () => Response.json({ data: [] })),
  });
  releaseFreshCatalog(Response.json({ data: [{ ...object, version: 2 }] }));
  await waitFor(() => expect(visibility).toBeEnabled());
  expect(patchCalls).toBe(0);
  expect(success).not.toHaveBeenCalledWith("Pantalla eliminada del menú");
  expect(
    screen.getByRole("switch", { name: `Desactivar ${object.label}` }),
  ).toHaveAttribute("aria-checked", "true");
});

it("builds the ordered public screen picker when leaving a record list", async () => {
  const first = {
    name: "alpha",
    label: "Alpha",
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  const second = { ...first, name: "beta", label: "Beta" };
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({ data: [second, sourceAgencyProfiles, first] });
    if (path === "/api/views/beta")
      return Response.json({ data: [], default: null });
    if (path.startsWith("/api/records/beta"))
      return Response.json({
        data: [{ id: "r1", name: "Selected record" }],
        total: 1,
      });
    return Response.json({ data: {} });
  });
  setStudioRuntime({ embedded: true, tenantId: 42, transport });
  const client = createStudioQueryClient();
  const route = (view: string) => (
    <Root embedded queryClient={client} search={`object=beta&view=${view}`} />
  );
  const root = render(route("records"));
  const open = await screen.findByRole(
    "button",
    { name: "Abrir Selected record" },
    studioViewWait,
  );
  expect(open).toHaveClass("record-name");
  expect(open.parentElement?.tagName).toBe("TD");
  expect(screen.queryByLabelText("Pantalla a configurar")).toBeNull();
  root.rerender(route("screen-public-link"));
  const picker = await screen.findByLabelText(
    "Pantalla a configurar",
    {},
    studioViewWait,
  );
  expect(picker).toHaveValue("beta");
  expect(
    within(picker)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Alpha", "Beta"]);
});
