// @vitest-environment jsdom
import React from "react";
import { it, expect, vi, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { render } from "./studio-test-render";
import userEvent from "@testing-library/user-event";
import ScreenManager from "../screen-manager";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
import { api, createStudioRequest } from "../api";
vi.mock("../api", () => {
  const api = vi.fn();
  return { api, createStudioRequest: vi.fn(() => api) };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const object: StudioObject = {
  name: "contact",
  label: "Contactos",
  description: "",
  version: 3,
  config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
};
function mockApi(savedObject: StudioObject, putError?: Error) {
  vi.mocked(api).mockImplementation(async (url, method) => {
    if (url === "/objects" && (!method || method === "GET"))
      return { data: [savedObject] };
    if (putError) throw putError;
    return { data: savedObject };
  });
}
it("requires a deliberate removal and allows cancellation before persisting", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  mockApi(object);
  render(<ScreenManager objects={[object]} onSaved={saved} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar pantalla Contactos" }),
  );
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(
    screen.queryByRole("button", { name: "Eliminar del menú" }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Eliminar pantalla Contactos" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Eliminar del menú" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith(
    "/objects/contact/screen",
    "PATCH",
    expect.objectContaining({
      version: 3,
      hidden: true,
    }),
  );
});
it("preserves removal when changing presentation and reports failures without claiming success", async () => {
  const hidden = {
    ...object,
    config: {
      ...object.config,
      studio: { screen: { hidden: true, createMode: "modal" as const } },
    },
  };
  mockApi(hidden, new Error("No se pudo guardar"));
  const saved = vi.fn();
  render(<ScreenManager objects={[hidden]} onSaved={saved} />);
  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "page" } },
  );
  await screen.findByRole("alert");
  expect(saved).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith(
    "/objects/contact/screen",
    "PATCH",
    expect.objectContaining({
      createMode: "page",
    }),
  );
  expect(
    (
      screen.getByRole("combobox", {
        name: "Abrir Nuevo registro de Contactos en",
      }) as HTMLSelectElement
    ).value,
  ).toBe("modal");
  mockApi(object);
  fireEvent.click(
    screen.getByRole("button", { name: "Recuperar pantalla Contactos" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
});

it("opens removal confirmation directly from the navigation shortcut without removing data", () => {
  render(
    <ScreenManager
      objects={[object]}
      initialRemoval="contact"
      onSaved={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Eliminar del menú" }),
  ).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
});

it("saves create and edit surfaces independently", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  mockApi({
    ...object,
    config: {
      ...object.config,
      studio: { screen: { createMode: "drawer-long", editMode: "page" } },
    },
  });
  render(<ScreenManager objects={[object]} onSaved={saved} />);
  expect(
    screen.getAllByRole("option", { name: "Panel lateral corto" }),
  ).toHaveLength(2);
  expect(
    screen.getAllByRole("option", { name: "Panel lateral largo" }),
  ).toHaveLength(2);
  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "drawer-long" } },
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith(
    "/objects/contact/screen",
    "PATCH",
    expect.objectContaining({
      createMode: "drawer-long",
    }),
  );
  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Editar registro de Contactos en",
    }),
    { target: { value: "page" } },
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/objects/contact/screen",
      "PATCH",
      expect.objectContaining({
        editMode: "page",
      }),
    ),
  );
});

it("reconciles a screen metadata conflict before a deliberate retry", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const catalogRefreshed = vi.fn(async () => undefined);
  let serverVersion = 3;
  let serverCreateMode: "modal" | "page" = "modal";
  let serverEditMode: "modal" | "page" = "modal";
  let advanceBeforeFirstPatch = true;
  const patchVersions: number[] = [];
  vi.mocked(api).mockImplementation(async (url, method, data, options) => {
    if (url === "/objects" && (!method || method === "GET")) {
      return {
        data: [
          {
            ...object,
            version: options?.cache === "no-store" ? serverVersion : 1,
            config: {
              ...object.config,
              studio: {
                screen: {
                  createMode: serverCreateMode,
                  editMode: serverEditMode,
                },
              },
            },
          },
        ],
      };
    }
    const body = data as { version: number; createMode: "page" };
    patchVersions.push(body.version);
    if (advanceBeforeFirstPatch) {
      advanceBeforeFirstPatch = false;
      serverVersion = 4;
      serverEditMode = "page";
      throw Object.assign(
        new Error("La pantalla cambió; recarga antes de guardar."),
        {
          status: 409,
        },
      );
    }
    if (body.version !== serverVersion)
      throw Object.assign(
        new Error("La pantalla cambió; recarga antes de guardar."),
        {
          status: 409,
        },
      );
    serverVersion += 1;
    serverCreateMode = body.createMode;
    return {
      data: {
        ...object,
        version: serverVersion,
        config: {
          ...object.config,
          studio: {
            screen: {
              createMode: serverCreateMode,
              editMode: serverEditMode,
            },
          },
        },
      },
    };
  });
  vi.mocked(createStudioRequest).mockReturnValue(api);
  render(
    <ScreenManager
      objects={[object]}
      onSaved={saved}
      onCatalogRefreshed={catalogRefreshed}
    />,
  );

  const createMode = screen.getByRole("combobox", {
    name: "Abrir Nuevo registro de Contactos en",
  });
  fireEvent.change(createMode, { target: { value: "page" } });

  await screen.findByRole("alert");
  expect(patchVersions).toEqual([3]);
  expect(saved).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole("combobox", {
        name: "Abrir Editar registro de Contactos en",
      }) as HTMLSelectElement
    ).value,
  ).toBe("page");
  expect(
    (
      screen.getByRole("combobox", {
        name: "Abrir Nuevo registro de Contactos en",
      }) as HTMLSelectElement
    ).value,
  ).toBe("modal");

  fireEvent.change(createMode, { target: { value: "page" } });
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(patchVersions).toEqual([3, 4]);
  expect(api).toHaveBeenCalledWith("/objects", "GET", undefined, {
    cache: "no-store",
  });
  expect(catalogRefreshed).toHaveBeenCalledWith(
    expect.objectContaining({
      data: [expect.objectContaining({ version: 4 })],
    }),
  );
});

it("confirms an interrupted write only when the same screen has a newer matching version", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const catalogRefreshed = vi.fn(async () => undefined);
  const original = {
    ...object,
    created_at: "2026-10-01T00:00:00.000Z",
  } as StudioObject;
  const current = {
    ...original,
    version: 4,
    config: {
      ...original.config,
      studio: { screen: { createMode: "page" as const } },
    },
  };
  const patchVersions: number[] = [];
  vi.mocked(api).mockImplementation(async (url, method, data) => {
    if (url === "/objects" && (!method || method === "GET"))
      return { data: [current] };
    patchVersions.push((data as { version: number }).version);
    throw new TypeError("Connection interrupted");
  });
  vi.mocked(createStudioRequest).mockReturnValue(api);
  render(
    <ScreenManager
      objects={[original]}
      onSaved={saved}
      onCatalogRefreshed={catalogRefreshed}
    />,
  );

  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "page" } },
  );

  await waitFor(() => expect(saved).toHaveBeenCalledWith(current));
  expect(patchVersions).toEqual([3]);
  expect(catalogRefreshed).toHaveBeenCalledWith({ data: [current] });
});

it("does not infer success from a definitive conflict even if the value matches", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const original = {
    ...object,
    created_at: "2026-10-01T00:00:00.000Z",
  } as StudioObject;
  const latest = {
    ...original,
    version: 4,
    config: {
      ...original.config,
      studio: { screen: { createMode: "page" as const } },
    },
  };
  vi.mocked(api).mockImplementation(async (url, method) => {
    if (url === "/objects" && (!method || method === "GET"))
      return { data: [latest] };
    throw Object.assign(new Error("Screen changed"), { status: 409 });
  });
  vi.mocked(createStudioRequest).mockReturnValue(api);
  render(<ScreenManager objects={[original]} onSaved={saved} />);

  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "page" } },
  );

  await screen.findByRole("alert");
  expect(saved).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole("combobox", {
        name: "Abrir Nuevo registro de Contactos en",
      }) as HTMLSelectElement
    ).value,
  ).toBe("page");
});

it("does not infer an interrupted write from a same-name replacement screen", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const original = {
    ...object,
    created_at: "2026-10-01T00:00:00.000Z",
  } as StudioObject;
  const replacement = {
    ...original,
    created_at: "2026-11-01T00:00:00.000Z",
    version: 4,
    config: {
      ...original.config,
      studio: { screen: { createMode: "page" as const } },
    },
  };
  vi.mocked(api).mockImplementation(async (url, method) => {
    if (url === "/objects" && (!method || method === "GET"))
      return { data: [replacement] };
    throw new TypeError("Connection interrupted");
  });
  vi.mocked(createStudioRequest).mockReturnValue(api);
  render(<ScreenManager objects={[original]} onSaved={saved} />);

  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "page" } },
  );

  await screen.findByRole("alert");
  expect(saved).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith("/objects", "GET", undefined, {
    cache: "no-store",
  });
});

it("drops a screen-name draft when the displayed object version advances", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <ScreenManager variant="detail" objects={[object]} onSaved={saved} />,
  );
  const name = screen.getByRole("textbox", {
    name: "Nombre de pantalla Contactos",
  });
  fireEvent.change(name, { target: { value: "Draft from old version" } });
  const latest = { ...object, label: "Contactos actualizados", version: 4 };
  view.rerender(
    <ScreenManager variant="detail" objects={[latest]} onSaved={saved} />,
  );

  const updatedName = await screen.findByRole("textbox", {
    name: "Nombre de pantalla Contactos actualizados",
  });
  expect(updatedName).toHaveValue("Contactos actualizados");
  expect(
    screen.getByRole("button", {
      name: "Guardar nombre de Contactos actualizados",
    }),
  ).toBeDisabled();
  expect(saved).not.toHaveBeenCalled();
});

it("drops a screen-name draft when the same-name screen identity is replaced", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const original = {
    ...object,
    created_at: "2026-10-01T00:00:00.000Z",
  } as StudioObject;
  const view = render(
    <ScreenManager variant="detail" objects={[original]} onSaved={saved} />,
  );
  const name = screen.getByRole("textbox", {
    name: "Nombre de pantalla Contactos",
  });
  fireEvent.change(name, { target: { value: "Draft from replaced screen" } });
  const replacement = {
    ...original,
    created_at: "2026-11-01T00:00:00.000Z",
    label: "Contactos nuevos",
  };
  view.rerender(
    <ScreenManager variant="detail" objects={[replacement]} onSaved={saved} />,
  );

  const replacementName = await screen.findByRole("textbox", {
    name: "Nombre de pantalla Contactos nuevos",
  });
  expect(replacementName).toHaveValue("Contactos nuevos");
  expect(
    screen.getByRole("button", {
      name: "Guardar nombre de Contactos nuevos",
    }),
  ).toBeDisabled();
  expect(saved).not.toHaveBeenCalled();
});

it("pins screen settings PATCH to the displayed screen identity", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  const identified = {
    ...object,
    created_at: "2026-10-01T00:00:00.000Z",
  } as StudioObject;
  mockApi(identified);
  render(<ScreenManager objects={[identified]} onSaved={saved} />);

  fireEvent.change(
    screen.getByRole("combobox", {
      name: "Abrir Nuevo registro de Contactos en",
    }),
    { target: { value: "page" } },
  );

  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith(
    "/objects/contact/screen",
    "PATCH",
    expect.objectContaining({
      version: identified.version,
      created_at: identified.created_at,
      createMode: "page",
    }),
  );
});

it("saves a Lucide-only navigation icon for a screen", async () => {
  const saved = vi.fn().mockResolvedValue(undefined);
  mockApi({
    ...object,
    config: {
      ...object.config,
      studio: { screen: { icon: "shield" } },
    },
  });
  render(<ScreenManager objects={[object]} onSaved={saved} />);
  const user = userEvent.setup();

  await user.click(
    screen.getByRole("button", { name: "Icono de Contactos en el menú" }),
  );
  expect(
    screen.getByText(
      "Elige un icono de interfaz para identificar esta pantalla en el menú.",
    ),
  ).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Marcas" })).toBeNull();
  await user.type(screen.getByLabelText("Buscar icono"), "seguro");
  await user.click(screen.getByRole("option", { name: "Seguro" }));

  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/objects/contact/screen",
      "PATCH",
      expect.objectContaining({ icon: "shield", version: 3 }),
    ),
  );
  expect(saved).toHaveBeenCalled();
});
