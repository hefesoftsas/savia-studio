import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memoryStore, StoreContextProvider } from "ra-core";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { BookingTimeZoneSelect } from "./booking-time-zone-select";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(initialZone = "America/Bogota") {
  const onChange = vi.fn();
  function Picker() {
    const [zone, setZone] = useState(initialZone);
    return (
      <BookingTimeZoneSelect
        value={zone}
        className="w-full"
        onChange={(value) => {
          onChange(value);
          setZone(value);
        }}
      />
    );
  }
  render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <AppLocaleProvider>
        <Picker />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  const select = screen.getByRole("combobox", { name: "Zona horaria" });
  const search = () => {
    const more = within(select).getByRole("option", {
      name: "Buscar otra ciudad…",
    }) as HTMLOptionElement;
    fireEvent.change(select, { target: { value: more.value } });
    return within(
      screen.getByRole("dialog", { name: "Zona horaria" }),
    ).getByRole("combobox");
  };
  return { onChange, select, search };
}

it("searches accented city names and saves the original zone identifier", async () => {
  const user = userEvent.setup();
  vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([
    "America/Sao_Paulo",
    "Pacific/Auckland",
  ]);
  const { select, search, onChange } = mount();
  expect(select).toHaveDisplayValue("Bogotá");
  expect(
    within(select).getByRole("option", { name: "Nueva York" }),
  ).toHaveValue("America/New_York");
  const input = search();
  expect(select).toHaveValue("America/Bogota");
  expect(onChange).not.toHaveBeenCalled();
  await user.type(input, "sao paulo");
  expect(
    within(screen.getByRole("dialog")).getByRole("option", {
      name: "São Paulo",
    }),
  ).toBeVisible();
  await user.keyboard("{Enter}");
  expect(onChange).toHaveBeenCalledExactlyOnceWith("America/Sao_Paulo");
  expect(select).toHaveDisplayValue("São Paulo");
  await waitFor(() => expect(select).toHaveFocus());
  await user.type(search(), "auckland");
  await user.click(screen.getByRole("option", { name: "Auckland" }));
  expect(select).toHaveValue("Pacific/Auckland");
});

it("keeps the original selection on cancel and accepts browser-supported aliases", async () => {
  const user = userEvent.setup();
  vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([]);
  const { select, search, onChange } = mount();
  await user.type(search(), "nowhere");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Prueba con una cercana",
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(select).toHaveFocus());
  expect(select).toHaveValue("America/Bogota");
  expect(onChange).not.toHaveBeenCalled();
  await user.type(search(), "Asia/Kathmandu");
  await user.click(screen.getByRole("option", { name: "Kathmandu" }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith("Asia/Kathmandu");
  expect(select).toHaveDisplayValue("Kathmandu");
});

it("shows a saved time zone alias only once without changing its identifier", () => {
  const { select, onChange } = mount("America/Buenos_Aires");
  expect(
    within(select).getByRole("option", { name: "Buenos Aires" }),
  ).toHaveValue("America/Buenos_Aires");
  expect(select).toHaveDisplayValue("Buenos Aires");
  expect(onChange).not.toHaveBeenCalled();
});
