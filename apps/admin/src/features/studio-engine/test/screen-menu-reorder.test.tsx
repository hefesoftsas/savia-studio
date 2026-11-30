import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "./studio-test-render";
import { afterEach, expect, it, vi } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import ScreenMenuReorder from "../screen-menu-reorder";

afterEach(cleanup);

it("uses a compact icon-only action to add a menu section", async () => {
  const user = userEvent.setup();
  render(
    <ScreenMenuReorder
      objects={[
        {
          name: "cotizador",
          label: "Cotizador",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
      ]}
      onMenuLayoutChange={vi.fn(async () => undefined)}
    />,
  );

  const addSection = screen.getByRole("button", { name: "Agregar sección" });
  expect(addSection.textContent).toBe("");
  expect(addSection.querySelector(".lucide-plus")).not.toBeNull();
  await user.hover(addSection);
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "Agregar sección",
  );
});

it("filters the pages shown in the menu without persisting a menu change", async () => {
  const user = userEvent.setup();
  const onMenuLayoutChange = vi.fn(async () => undefined);
  render(
    <ScreenMenuReorder
      objects={[
        {
          name: "clientes",
          label: "Clientes",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
        {
          name: "cotizador",
          label: "Cotizador por pasos",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
      ]}
      menuLayout={{
        version: 1,
        blocks: [{ kind: "ungrouped", screens: ["cotizador", "clientes"] }],
      }}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );

  await user.type(
    screen.getByRole("searchbox", { name: "Filtrar páginas" }),
    "clientes",
  );

  expect(screen.getByText("Clientes")).toBeInTheDocument();
  expect(screen.queryByText("Cotizador por pasos")).not.toBeInTheDocument();
  expect(onMenuLayoutChange).not.toHaveBeenCalled();
});

it("persists an alphabetical order while preserving menu sections", async () => {
  const user = userEvent.setup();
  const onMenuLayoutChange = vi.fn(async () => undefined);
  render(
    <ScreenMenuReorder
      objects={[
        {
          name: "zeta",
          label: "Zeta",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
        {
          name: "alfa",
          label: "Alfa",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
        {
          name: "beta",
          label: "Beta",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
      ]}
      menuLayout={{
        version: 1,
        blocks: [
          { kind: "ungrouped", screens: ["zeta", "alfa"] },
          {
            kind: "section",
            id: "ventas",
            label: "Ventas",
            screens: ["beta"],
          },
        ],
      }}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );

  await user.click(
    screen.getByRole("button", { name: "Ordenar páginas de A a Z" }),
  );

  expect(onMenuLayoutChange).toHaveBeenCalledWith({
    version: 1,
    blocks: [
      { kind: "ungrouped", screens: ["alfa", "zeta"] },
      {
        kind: "section",
        id: "ventas",
        label: "Ventas",
        screens: ["beta"],
      },
    ],
  });
});

it.each([false, true])(
  "persists a screen drop once for a %s custom row renderer",
  async (customRenderer) => {
    const onMenuLayoutChange = vi.fn(async () => undefined);
    const objects = ["alpha", "beta"].map((name) => ({
      name,
      label: name === "alpha" ? "Alpha" : "Beta",
      description: "",
      config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
    }));
    render(
      <ScreenMenuReorder
        objects={objects}
        menuLayout={{
          version: 1,
          blocks: [
            {
              kind: "section",
              id: "sales",
              label: "Ventas",
              screens: ["alpha", "beta"],
            },
          ],
        }}
        onMenuLayoutChange={onMenuLayoutChange}
        renderScreenRow={
          customRenderer
            ? (item) => (
                <div data-testid={`custom-${item.name}`}>{item.label}</div>
              )
            : undefined
        }
      />,
    );

    const row = customRenderer
      ? screen.getByTestId("custom-beta")
      : screen.getByText("Beta").closest("article");
    expect(row).not.toBeNull();
    fireEvent.drop(row!, {
      dataTransfer: { getData: () => "alpha" },
      preventDefault: vi.fn(),
    });

    await vi.waitFor(() => expect(onMenuLayoutChange).toHaveBeenCalledTimes(1));
  },
);

it("settles a rejected layout save without leaking an unhandled rejection", async () => {
  const user = userEvent.setup();
  const onMenuLayoutChange = vi
    .fn(async () => undefined)
    .mockRejectedValueOnce(new Error("save failed"));
  render(
    <ScreenMenuReorder
      objects={[
        {
          name: "cotizador",
          label: "Cotizador",
          description: "",
          config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
        },
      ]}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );

  const addSection = screen.getByRole("button", { name: "Agregar sección" });
  await user.click(addSection);

  await expect.poll(() => addSection).toBeEnabled();
  expect(onMenuLayoutChange).toHaveBeenCalledTimes(1);
});

it("requires an explicit edit to retry a failed section label against refreshed layout", async () => {
  const user = userEvent.setup();
  const onMenuLayoutChange = vi
    .fn(async () => undefined)
    .mockRejectedValueOnce(new Error("save failed"));
  const objects = [
    {
      name: "alpha",
      label: "Alpha",
      description: "",
      config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
    },
    {
      name: "beta",
      label: "Beta",
      description: "",
      config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
    },
  ];
  const initialLayout = {
    version: 1 as const,
    blocks: [
      {
        kind: "section" as const,
        id: "sales",
        label: "Ventas",
        screens: ["alpha"],
      },
      { kind: "ungrouped" as const, screens: ["beta"] },
    ],
  };
  const view = render(
    <ScreenMenuReorder
      objects={objects}
      menuLayout={initialLayout}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );
  const labelInput = screen.getByRole("textbox", {
    name: "Nombre de la sección Ventas",
  });
  await user.clear(labelInput);
  await user.type(labelInput, "Ventas editadas");
  await user.tab();
  await expect.poll(() => onMenuLayoutChange).toHaveBeenCalledTimes(1);

  const refreshedLayout = {
    version: 1 as const,
    blocks: [
      {
        kind: "section" as const,
        id: "sales",
        label: "Ventas desde servidor",
        screens: ["alpha"],
      },
      {
        kind: "section" as const,
        id: "support",
        label: "Soporte",
        screens: ["beta"],
      },
    ],
  };
  view.rerender(
    <ScreenMenuReorder
      objects={objects}
      menuLayout={refreshedLayout}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );

  const refreshedInput = screen.getByRole("textbox", {
    name: "Nombre de la sección Ventas desde servidor",
  });
  expect(refreshedInput).toHaveValue("Ventas desde servidor");
  await user.click(refreshedInput);
  await user.tab();
  expect(onMenuLayoutChange).toHaveBeenCalledTimes(1);
  await user.clear(refreshedInput);
  await user.type(refreshedInput, "Ventas editadas");
  await user.tab();
  await expect.poll(() => onMenuLayoutChange).toHaveBeenCalledTimes(2);
  expect(onMenuLayoutChange).toHaveBeenLastCalledWith({
    version: 1,
    blocks: [
      {
        kind: "section",
        id: "sales",
        label: "Ventas editadas",
        screens: ["alpha"],
      },
      { kind: "section", id: "support", label: "Soporte", screens: ["beta"] },
    ],
  });
});

it("discards a section label draft when the server label refreshes while editing", async () => {
  const user = userEvent.setup();
  const onMenuLayoutChange = vi.fn(async () => undefined);
  const objects = [
    {
      name: "alpha",
      label: "Alpha",
      description: "",
      config: makeConfig({ title: { type: "Textbox", label: "Título" } }),
    },
  ];
  const view = render(
    <ScreenMenuReorder
      objects={objects}
      menuLayout={{
        version: 1,
        blocks: [
          { kind: "section", id: "sales", label: "Ventas", screens: ["alpha"] },
        ],
      }}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );
  const input = screen.getByRole("textbox", {
    name: "Nombre de la sección Ventas",
  });
  await user.clear(input);
  await user.type(input, "Borrador viejo");
  view.rerender(
    <ScreenMenuReorder
      objects={objects}
      menuLayout={{
        version: 1,
        blocks: [
          {
            kind: "section",
            id: "sales",
            label: "Ventas actualizadas",
            screens: ["alpha"],
          },
        ],
      }}
      onMenuLayoutChange={onMenuLayoutChange}
    />,
  );

  const refreshedInput = screen.getByRole("textbox", {
    name: "Nombre de la sección Ventas actualizadas",
  });
  expect(refreshedInput).toHaveValue("Ventas actualizadas");
  fireEvent.blur(refreshedInput);
  expect(onMenuLayoutChange).not.toHaveBeenCalled();
});
