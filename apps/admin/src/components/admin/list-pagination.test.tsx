import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  CoreAdminContext,
  ListBase,
  ListContextProvider,
  testDataProvider,
  type GetListParams,
  type RaRecord,
} from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { ListPagination } from "./list-pagination";
import { createAppI18nProvider } from "@/lib/i18nProvider";

afterEach(cleanup);

it.each([undefined, 2])("advances past empty pages (%s)", async (total) => {
  const dataProvider = testDataProvider({
    getList: async <RecordType extends RaRecord>(
      _resource: string,
      params: GetListParams,
    ) => {
      const page = params.pagination?.page ?? 1;
      return {
        data: page === 2 ? [] : [{ id: String(page) } as RecordType],
        pageInfo: { hasPreviousPage: page > 1, hasNextPage: page < 3 },
        ...(total === undefined
          ? {}
          : { total, meta: { recordOffset: page === 1 ? 0 : 1 } }),
      };
    },
  });
  render(
    <CoreAdminContext
      dataProvider={dataProvider}
      i18nProvider={createAppI18nProvider("es")}
    >
      <ListBase
        resource="linked_records"
        perPage={1}
        disableSyncWithLocation
        disableAuthentication
      >
        <ListPagination />
      </ListBase>
    </CoreAdminContext>,
  );
  fireEvent.click(
    await screen.findByRole("link", { name: "Página siguiente" }),
  );
  expect(await screen.findByText("0 resultados")).toBeVisible();
  expect(screen.getByRole("link", { name: "2" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  fireEvent.click(screen.getByRole("link", { name: "Página siguiente" }));
  expect(
    await screen.findByText(
      total === undefined ? "3-3 resultados" : "2-2 de 2",
    ),
  ).toBeVisible();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(screen.getByRole("link", { name: "3" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

it("does not offer numbered pages beyond the source limit even when the total is higher", () => {
  render(
    <CoreAdminContext>
      <ListContextProvider
        value={
          {
            data: [{ id: "last" }],
            page: 100,
            perPage: 25,
            hasPreviousPage: true,
            hasNextPage: false,
            total: 5_000,
            setPage: vi.fn(),
          } as never
        }
      >
        <ListPagination maxPage={100} />
      </ListContextProvider>
    </CoreAdminContext>,
  );
  expect(screen.getByRole("link", { name: "100" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.queryByRole("link", { name: "200" })).not.toBeInTheDocument();
});

it.each([true, false])(
  "shows the current page and counts only visible rows without a source total (has next: %s)",
  (hasNextPage) => {
    const setPage = vi.fn();
    render(
      <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
        <ListContextProvider
          value={
            {
              data: [{ id: "21" }, { id: "22" }],
              page: 3,
              perPage: 10,
              hasPreviousPage: true,
              hasNextPage,
              total: undefined,
              setPage,
            } as never
          }
        >
          <ListPagination />
        </ListContextProvider>
      </CoreAdminContext>,
    );
    expect(screen.getByRole("link", { name: "3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByText(hasNextPage ? "21-22 de más de 22" : "21-22 resultados"),
    ).toBeVisible();
    const previous = screen.getByRole("link", { name: "Página anterior" });
    fireEvent.click(previous);
    expect(setPage).toHaveBeenLastCalledWith(2);
    if (hasNextPage) {
      fireEvent.click(screen.getByRole("link", { name: "Página siguiente" }));
      expect(setPage).toHaveBeenLastCalledWith(4);
    } else {
      expect(
        screen.queryByRole("link", { name: "Página siguiente" }),
      ).not.toBeInTheDocument();
    }
  },
);

it("skips the hidden page size selector and reuses pagination on row selection", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  const query = vi
    .spyOn(window, "matchMedia")
    .mockReturnValue(media as unknown as MediaQueryList);
  const options = [10, 25, 50];
  const renderOptions = vi.spyOn(options, "map");
  const results = document.createElement("section");
  results.scrollIntoView = vi.fn();
  results.focus = vi.fn();
  const resultsRef = { current: results };
  const setPage = vi.fn();
  const setPerPage = vi.fn();
  const i18nProvider = createAppI18nProvider("es");
  const list = (selectedIds: number[], recordOffset = 0) => (
    <CoreAdminContext i18nProvider={i18nProvider}>
      <ListContextProvider
        value={
          {
            data: [{ id: 1 }],
            selectedIds,
            page: 1,
            perPage: 25,
            total: 100,
            hasPreviousPage: false,
            hasNextPage: true,
            setPage,
            setPerPage,
            meta: { recordOffset },
          } as never
        }
      >
        <ListPagination rowsPerPageOptions={options} resultsRef={resultsRef} />
      </ListContextProvider>
    </CoreAdminContext>
  );
  try {
    const { rerender } = render(list([]));
    expect(screen.queryByRole("combobox")).toBeNull();
    const pageInput = screen.getByRole("spinbutton");
    expect(pageInput).toHaveValue(1);
    fireEvent.change(pageInput, { target: { value: "9" } });
    fireEvent.blur(pageInput);
    expect(pageInput).toHaveValue(1);
    expect(results.scrollIntoView).not.toHaveBeenCalled();
    expect(setPage).not.toHaveBeenCalled();
    fireEvent.change(pageInput, { target: { value: "4" } });
    fireEvent.blur(pageInput);
    expect(setPage).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    expect(setPage).toHaveBeenLastCalledWith(2);
    expect(results.focus).toHaveBeenCalledTimes(2);
    expect(results.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(renderOptions).not.toHaveBeenCalled();
    act(() => {
      media.matches = false;
      media.dispatchEvent(new Event("change"));
    });
    expect(screen.getByRole("combobox")).toHaveTextContent("25");
    renderOptions.mockClear();
    rerender(list([1]));
    expect(renderOptions).not.toHaveBeenCalled();
    expect(screen.getByText("1-1 de 100")).toBeVisible();
    rerender(list([1], 25));
    expect(screen.getByText("26-26 de 100")).toBeVisible();
    act(() => {
      media.matches = true;
      media.dispatchEvent(new Event("change"));
    });
    expect(screen.queryByRole("combobox")).toBeNull();
  } finally {
    query.mockRestore();
    renderOptions.mockRestore();
  }
});

it("displays a custom page size and sends numeric changes from the localized selector", () => {
  const setPerPage = vi.fn();
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <ListContextProvider
        value={
          {
            data: [{ id: "first" }],
            page: 1,
            perPage: 37,
            hasPreviousPage: false,
            hasNextPage: true,
            setPerPage,
          } as never
        }
      >
        <ListPagination rowsPerPageOptions={[10, 50, 100]} />
      </ListContextProvider>
    </CoreAdminContext>,
  );
  const picker = screen.getByRole("combobox", { name: "Filas por página:" });
  expect(picker).toHaveValue("37");
  expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual(
    ["10", "50", "100"],
  );
  fireEvent.change(picker, { target: { value: "100" } });
  expect(setPerPage).toHaveBeenCalledExactlyOnceWith(100);
});
