import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CoreAdminContext, memoryStore, StoreContextProvider } from "ra-core";
import { makeConfig, type StudioRecord } from "@savia/studio-shared/metadata";
import { useAppI18nProvider } from "@/i18n/app-locale-provider";
import { createStudioQueryClient } from "../../studio-query-cache";
import { dataProvider } from "../../api";
import { setStudioRuntime } from "../../runtime";
import { Modal } from "../../record-editor-surface";
import Records from "../../records";
import DynamicForm from "../../dynamic-form";
import "@/styles/globals.css";
import "../../style.css";
import "../../screen-manager.css";
import "../../wizard.css";

// This fixture uses only synthetic data and never contacts a service.
const rows: StudioRecord[] = [
  {
    id: "1",
    name: "Ana Torres",
    email: "ana@example.test",
    status: "Open",
    phone: "555 0101",
    notes: "Follow up on Friday.",
    created_at: "",
    updated_at: "",
  },
  {
    id: "2",
    name: "Luis Vega",
    email: "luis@example.test",
    status: "Pending",
    phone: "555 0102",
    notes: "Awaiting response.",
    created_at: "",
    updated_at: "",
  },
];
const object = {
  name: "contacts",
  label: "Contacts",
  description: "",
  config: makeConfig({
    name: { type: "Textbox", label: "Name", required: true },
    email: { type: "Textbox", label: "Email" },
    status: { type: "Textbox", label: "Status" },
    phone: { type: "Textbox", label: "Phone" },
    notes: { type: "Textarea", label: "Notes" },
  }),
};
setStudioRuntime({
  embedded: true,
  transport: async (path) =>
    Response.json(
      path.startsWith("/api/views/")
        ? { data: [], default: null }
        : path.startsWith("/api/records/")
          ? { data: rows, total: rows.length }
          : { data: [] },
    ),
});
const store = memoryStore({ locale: "en" });
const client = createStudioQueryClient();

function Preview() {
  const i18nProvider = useAppI18nProvider();
  const [record, setRecord] = useState<StudioRecord>();
  return (
    <CoreAdminContext
      dataProvider={dataProvider}
      queryClient={client}
      store={store}
      i18nProvider={i18nProvider}
    >
      <main className="savia-crm savia-embedded mx-auto max-w-5xl p-4">
        <h1 className="mb-4 text-2xl font-semibold">Contacts</h1>
        <Records object={object} onOpen={setRecord} />
        {record && (
          <Modal
            drawer
            drawerLong
            title="Edit contact"
            description="Update contact details."
            onClose={() => setRecord(undefined)}
          >
            <DynamicForm
              object={object}
              values={record}
              onCancel={() => setRecord(undefined)}
              onSave={async () => {
                setRecord(undefined);
              }}
            />
          </Modal>
        )}
      </main>
    </CoreAdminContext>
  );
}
createRoot(document.getElementById("root")!).render(
  <StoreContextProvider value={store}>
    <Preview />
  </StoreContextProvider>,
);
