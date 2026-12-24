import type { PluginApi } from "@savia/plugin-sdk";
import { defineReactPlugin } from "@savia/plugin-sdk/react";
import {
  Workbench,
  localizeWorkbenchConfig,
  type WorkbenchConfig,
} from "@savia/plugin-ui";
import { useMemo } from "react";
import "@savia/plugin-ui/workbench.css";

const config: WorkbenchConfig = {
  object: "example_tasks",
  title: "Example Tasks",
  description: "Create and manage tasks in this workspace.",
  singular: "Task",
  createLabel: "New task",
  fields: [{ key: "name", label: "Name", required: true, lookup: true }],
  defaults: { name: "" },
  stages: [],
  columns: [
    {
      key: "name",
      label: "Name",
      render: (record) => String(record.name ?? ""),
    },
  ],
  filters: [{ value: "all", label: "All" }],
  matches: () => true,
  metrics: (records) => [
    { label: "Records", value: records.length, detail: "In this collection" },
  ],
  validate: (record) =>
    String(record.name ?? "").trim() ? null : "Name is required.",
  exportHeaders: ["Name"],
  exportRow: (record) => [record.name],
};
const messages = {
  "Example Tasks": ["Tareas de ejemplo", "Example Tasks", "Tarefas de exemplo"],
  "Create and manage tasks in this workspace.": [
    "Crea y gestiona tareas en este espacio.",
    "Create and manage tasks in this workspace.",
    "Crie e gerencie tarefas neste espaço.",
  ],
  Task: ["Tarea", "Task", "Tarefa"],
  "New task": ["Nueva tarea", "New task", "Nova tarefa"],
  Name: ["Nombre", "Name", "Nome"],
  All: ["Todas", "All", "Todas"],
  Records: ["Tareas", "Tasks", "Tarefas"],
  "In this collection": [
    "En esta colección",
    "In this collection",
    "Nesta coleção",
  ],
  "Name is required.": [
    "El nombre es obligatorio.",
    "Name is required.",
    "O nome é obrigatório.",
  ],
} as const;
function Screen({ savia }: { savia: PluginApi }) {
  const locale = savia.i18n?.locale ?? "es";
  const localized = useMemo(
    () => localizeWorkbenchConfig(config, locale, messages),
    [locale],
  );
  return <Workbench savia={savia} config={localized} />;
}
const plugin = defineReactPlugin(Screen);
export const { render, renderPanel } = plugin;
