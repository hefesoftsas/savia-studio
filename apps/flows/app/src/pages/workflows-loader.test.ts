import { expect, it, vi } from "vitest";
import {
  getLoadedTemplatesPage,
  loadTemplatesPage,
  getLoadedWorkflowsPage,
  loadWorkflowsPage,
} from "./workflows-loader";

vi.mock("./workflows-page", () => ({ WorkflowsPage: () => null }));

it("shares the pending import and exposes the component synchronously once loaded", async () => {
  expect(getLoadedWorkflowsPage()).toBeUndefined();
  const pending = loadWorkflowsPage();
  expect(loadWorkflowsPage()).toBe(pending);
  expect(getLoadedWorkflowsPage()).toBeUndefined();
  const module = await pending;
  expect(getLoadedWorkflowsPage()).toBe(module.WorkflowsPage);
  expect(loadWorkflowsPage()).toBe(pending);
});

vi.mock("./templates-page", () => ({ TemplatesPage: () => null }));

it("resolves the templates component without starting another import or loading data", async () => {
  expect(getLoadedTemplatesPage()).toBeUndefined();
  const first = loadTemplatesPage();
  expect(loadTemplatesPage()).toBe(first);
  expect(getLoadedTemplatesPage()).toBeUndefined();
  const module = await first;
  expect(getLoadedTemplatesPage()).toBe(module.TemplatesPage);
  expect(loadTemplatesPage()).toBe(first);
});
