import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mockPhoneViewport, mockTabletViewport } from "@/test/phone-viewport";
import { Breadcrumb } from "./breadcrumb";

let portal: HTMLDivElement;
beforeEach(() => {
  portal = document.createElement("div");
  portal.id = "breadcrumb";
  document.body.appendChild(portal);
});
afterEach(() => {
  cleanup();
  portal.remove();
});

it("keeps the current page inside the navigation list on a phone", () => {
  mockPhoneViewport();
  render(
    <Breadcrumb>
      <Breadcrumb.PageItem>Users</Breadcrumb.PageItem>
    </Breadcrumb>,
  );
  const list = within(portal).getByRole("list");
  expect(list.firstElementChild?.tagName).toBe("LI");
  expect(within(list).getByText("Users")).toHaveAttribute(
    "aria-current",
    "page",
  );
});

it.each([mockPhoneViewport, mockTabletViewport])(
  "opens earlier links while keeping the current page visible with %s",
  async (mockViewport) => {
    mockViewport();
    render(
      <Breadcrumb>
        <Breadcrumb.Item>
          <a href="#/">Home</a>
        </Breadcrumb.Item>
        <Breadcrumb.Item>
          <a href="#/users">Users</a>
        </Breadcrumb.Item>
        <Breadcrumb.PageItem>Ada</Breadcrumb.PageItem>
      </Breadcrumb>,
    );
    expect(within(portal).getByText("Ada").closest("li")).toBeInTheDocument();
    expect(within(portal).queryByText("Users")).toBeNull();
    const trigger = within(portal).getByRole("button", {
      name: "Previous pages",
    });
    fireEvent.click(trigger);
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "#/users",
    );
    expect(within(drawer).getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      "#/",
    );
  },
);
