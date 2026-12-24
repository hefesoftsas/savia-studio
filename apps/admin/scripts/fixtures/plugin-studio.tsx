// Browser test entry point. The test host intercepts every transport request.
import { createRoot } from "react-dom/client";
import { StoreContextProvider, memoryStore } from "ra-core";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import type { AppServices } from "@/app-services";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import {
  setStudioRuntime,
  type StudioTransport,
} from "@/features/studio-engine/runtime";
import PluginProjectWorkspace from "@/features/studio-engine/plugin-project-workspace";
import "@/styles/globals.css";

const transport: StudioTransport = (path, init) =>
  fetch("/fixture" + path, init);
const services = {
  apiClient: {
    get: async () => ({ connected: true, capabilities: ["savia-ai"] }),
    requestResponse: transport,
  },
  authSession: { getIdentity: async () => ({ id: "studio-test" }) },
} as unknown as AppServices;
setStudioRuntime({
  embedded: true,
  tenantId: 12,
  transport,
  pluginTransport: transport,
});

createRoot(document.getElementById("root")!).render(
  <StoreContextProvider value={memoryStore({ locale: "es" })}>
    <AppLocaleProvider>
      <QueryClientProvider client={new QueryClient()}>
        <AppServicesProvider services={services}>
          <PluginProjectWorkspace
            tenantId={12}
            onClose={() => {}}
            onPublished={() => {
              throw new Error("Unexpected publication");
            }}
          />
        </AppServicesProvider>
      </QueryClientProvider>
    </AppLocaleProvider>
  </StoreContextProvider>,
);
