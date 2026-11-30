import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  I18nContextProvider,
  StoreContextProvider,
  memoryStore,
  useSetLocale,
} from "ra-core";
import { PredicateEditor } from "./grant-editor";
function context(initialLocale = "en") {
  let locale = initialLocale;
  return {
    translate: (key: string) => key,
    changeLocale: async (next: string) => {
      locale = next;
    },
    getLocale: () => locale,
  };
}
function Switcher() {
  const setLocale = useSetLocale();
  return (
    <>
      <button onClick={() => setLocale("es")}>ES</button>
      <button onClick={() => setLocale("pt")}>PT</button>
    </>
  );
}
afterEach(cleanup);
it("switches permission controls between English, Spanish and Portuguese", async () => {
  render(
    <StoreContextProvider value={memoryStore()}>
      <I18nContextProvider value={context()}>
        <Switcher />
        <PredicateEditor
          value={{ all: true }}
          onChange={() => {}}
          entry={{
            resource: "collection:people",
            label: "People",
            fields: [],
            actions: ["read"],
            creatorSupported: true,
            fieldTypes: {},
            restricted: false,
          }}
        />
      </I18nContextProvider>
    </StoreContextProvider>,
  );
  expect(screen.getByRole("option", { name: "All records" })).toBeTruthy();
  fireEvent.click(screen.getByText("ES"));
  await waitFor(() =>
    expect(
      screen.getByRole("option", { name: "Todos los registros" }),
    ).toBeTruthy(),
  );
  fireEvent.click(screen.getByText("PT"));
  await waitFor(() =>
    expect(
      screen.getByRole("option", { name: "Todos os registros" }),
    ).toBeTruthy(),
  );
});

it.each([
  ["es", "-7,25", -7.25],
  ["pt", "1,5", 1.5],
  ["es", "1.234", 1.234],
  ["es", "1.234,5", Number.NaN],
  ["en", "1,234", Number.NaN],
  ["es", "1,", Number.NaN],
  ["pt", "-1,", Number.NaN],
  ["en", "1.", Number.NaN],
] as const)(
  "reads a numeric condition in %s from %s",
  (locale, input, literal) => {
    const changed = vi.fn();
    render(
      <StoreContextProvider value={memoryStore()}>
        <I18nContextProvider value={context(locale)}>
          <PredicateEditor
            value={{ field: "score", op: "gte", value: { literal: 0 } }}
            onChange={changed}
            entry={{
              resource: "collection:reviews",
              label: "Reviews",
              fields: ["score"],
              actions: ["read"],
              creatorSupported: false,
              fieldTypes: { score: "Number" },
              restricted: false,
            }}
          />
        </I18nContextProvider>
      </StoreContextProvider>,
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: input } });
    expect(changed).toHaveBeenCalledExactlyOnceWith({
      field: "score",
      op: "gte",
      value: { literal },
    });
  },
);
