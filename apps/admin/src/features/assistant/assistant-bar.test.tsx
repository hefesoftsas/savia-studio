import { rotateSessionScope } from "@/auth/session-scope";
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStore, StoreContextProvider } from "ra-core";
import type { AppServices } from "@/app-services";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { AppServicesProvider } from "./assistant-context";
import { AssistantBar } from "./assistant-bar";
import {
  AssistantConversation,
  getRunnerVisionAttachmentError,
  hasRunnerVisionCapability,
} from "./assistant-conversation";
import {
  closePluginAssistantProvider,
  openPluginAssistantProvider,
  type PluginAssistantProvider,
} from "@savia/studio-shared/plugin-assistant";
import {
  saveActiveThreadId,
  type AssistantThreadRecord,
} from "./assistant-thread-storage";
import {
  ActiveScreenContextProvider,
  useRegisterScreenContext,
} from "./active-screen-context";

function render(ui: Parameters<typeof rtlRender>[0]) {
  return rtlRender(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <AppLocaleProvider>{ui}</AppLocaleProvider>
    </StoreContextProvider>,
  );
}

const serverThreads = new Map<
  string,
  AssistantThreadRecord & { revision: number }
>();
let activeExternalProvider: PluginAssistantProvider | null = null;
function saveStoredThread(thread: AssistantThreadRecord, _userId?: string) {
  serverThreads.set(thread.id, { ...thread, revision: 1 });
}

function createMockServices(): AppServices {
  return {
    apiClient: {
      get: vi.fn(async (path: string) => {
        if (path.split("?", 1)[0] === "/api/assistant/threads") {
          return {
            threads: [...serverThreads.values()].map((thread) => ({
              id: thread.id,
              userId: thread.userId,
              title: thread.title,
              createdAt: thread.createdAt,
              updatedAt: thread.updatedAt,
              revision: thread.revision,
              context: (thread as any).context,
              messageCount: thread.messages.length,
              preview:
                thread.messages
                  .at(-1)
                  ?.parts.filter((part) => part.type === "text")
                  .map((part) => part.text)
                  .join(" ") ?? "",
            })),
          };
        }
        return serverThreads.get(decodeURIComponent(path.split("/").pop()!));
      }),
      put: vi.fn(async (path: string, body: any) => {
        const id = path.split("/").pop()!;
        const old = serverThreads.get(id);
        const next = {
          ...body,
          id,
          userId: "user-1",
          revision: (old?.revision ?? 0) + 1,
          createdAt: old?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        serverThreads.set(id, next);
        return next;
      }),
      delete: vi.fn(async (path: string) => {
        serverThreads.delete(path.split("/").pop()!.split("?")[0]);
      }),
    },
    authSession: {
      getAccessToken: vi.fn().mockResolvedValue("test-token"),
    },
    authProvider: {
      getIdentity: vi.fn().mockResolvedValue({
        id: "user-1",
        fullName: "Test User",
      }),
    },
    assistantConfiguration: {
      activeTenant: vi.fn().mockResolvedValue({ tenants: [] }),
      models: vi.fn().mockResolvedValue([
        {
          id: "anthropic/claude-3.5-sonnet",
          name: "Claude 3.5 Sonnet",
          contextLength: 200000,
          inputPricePerMillion: 3,
          outputPricePerMillion: 15,
          modalities: { text: true, image: true, audio: false, file: true },
          supportsTools: true,
        },
        {
          id: "deepseek/deepseek-chat",
          name: "DeepSeek V3",
          contextLength: 64000,
          inputPricePerMillion: 0.14,
          outputPricePerMillion: 0.28,
          modalities: { text: true, image: false, audio: false, file: false },
          supportsTools: true,
        },
      ]),
      summary: vi.fn().mockResolvedValue({
        global: {
          keyState: "configured",
          model: "anthropic/claude-3.5-sonnet",
          customKeySet: true,
          configuredAt: "2026-01-01T00:00:00Z",
        },
        tenants: [],
        deployment: {
          model: "anthropic/claude-3.5-sonnet",
          configured: true,
        },
      }),
    },
    virtualEmployees: {
      list: vi.fn().mockResolvedValue([
        {
          id: "emp-ventas",
          agencyId: null,
          name: "Sofía",
          handle: "ventas",
          position: "Asesora de Ventas",
          avatar: "briefcase",
          greeting: "¡Hola! Soy Sofía.",
          systemPrompt: "Experta en ventas",
          allowedCollections: ["customers", "quotes"],
          model: null,
          status: "active",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          createdBy: null,
        },
        {
          id: "emp-soporte",
          agencyId: null,
          name: "Carlos",
          handle: "soporte",
          position: "Especialista en Soporte",
          avatar: "headset",
          greeting: "¡Hola! Soy Carlos.",
          systemPrompt: "Experto en soporte",
          allowedCollections: ["claims", "policies"],
          model: null,
          status: "active",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          createdBy: null,
        },
      ]),
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      uploadFile: vi.fn(),
      deleteFile: vi.fn(),
    },
  } as unknown as AppServices;
}

describe("AssistantBar History & Thread Switching", () => {
  beforeEach(() => {
    window.localStorage.clear();
    serverThreads.clear();
    Element.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    if (activeExternalProvider) {
      closePluginAssistantProvider(activeExternalProvider.sessionId);
      activeExternalProvider = null;
    }
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens a plugin chat without loading general models or private threads", async () => {
    const services = createMockServices();
    activeExternalProvider = {
      sessionId: "isolated-record",
      title: "Case",
      actionId: "case-assistant",
      context: { conversationMode: "record" },
      invoke: vi.fn(async () => ({ revision: 0, messages: [] })),
      close: () => closePluginAssistantProvider("isolated-record"),
    };
    openPluginAssistantProvider(activeExternalProvider);
    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );
    await screen.findByLabelText("Mensaje");
    expect(services.assistantConfiguration.models).not.toHaveBeenCalled();
    expect(services.apiClient.get).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/assistant/threads"),
    );
  });

  it("defers assistant identity until opening and keeps it across close and reopen", async () => {
    const user = userEvent.setup();
    const services = createMockServices();
    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );
    const trigger = screen.getByRole("button", { name: "Abrir asistente" });
    await user.tab();
    expect(trigger).toHaveFocus();
    expect(services.authProvider.getIdentity).not.toHaveBeenCalled();
    expect(services.apiClient.get).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    const composer = await screen.findByLabelText(
      "Mensaje para el asistente",
      {},
      { timeout: 5000 },
    );
    expect(services.authProvider.getIdentity).toHaveBeenCalledTimes(1);
    await user.click(composer);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    await screen.findByLabelText("Mensaje para el asistente");
    expect(services.authProvider.getIdentity).toHaveBeenCalledTimes(1);
  });

  it.each([
    "same tenant",
    "different tenant",
    "removed membership",
    "new principal",
    "new input",
    "new thread",
  ])(
    "restores an unsent draft only in its verified panel scope with %s",
    async (scenario) => {
      const user = userEvent.setup();
      const services = createMockServices();
      const tenant = {
        activeTenantId: 42,
        tenants: [
          { id: 42, name: "First" },
          { id: 43, name: "Second" },
        ],
      };
      let verify!: (value: typeof tenant) => void;
      const pending = new Promise<typeof tenant>((resolve) => {
        verify = resolve;
      });
      services.assistantConfiguration.activeTenant = vi
        .fn()
        .mockResolvedValueOnce(tenant)
        .mockReturnValue(pending);
      render(
        <AppServicesProvider services={services}>
          <AssistantBar />
        </AppServicesProvider>,
      );
      const trigger = screen.getByRole("button", { name: "Abrir asistente" });
      await user.click(trigger);
      await screen.findByLabelText("Espacio de trabajo activo", {}, { timeout: 5000 });
      const label = "Mensaje para el asistente";
      const composer = screen.getByLabelText(label);
      await user.type(composer, "Private draft");
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
      if (scenario === "new principal")
        act(() => rotateSessionScope("principal-change"));
      await user.click(trigger);
      let reopened = await screen.findByLabelText(label);
      expect(reopened).toHaveValue("");
      if (scenario === "new thread") {
        await user.click(
          screen.getByRole("button", { name: "Nueva conversación" }),
        );
        await waitFor(() => expect(reopened).not.toBeInTheDocument());
        reopened = await screen.findByLabelText(label);
      }
      if (scenario === "new input") await user.type(reopened, "Replacement");
      await act(async () => {
        verify({
          ...tenant,
          activeTenantId: scenario === "different tenant" ? 43 : 42,
          tenants:
            scenario === "removed membership"
              ? [{ id: 44, name: "Other" }, tenant.tenants[1]]
              : tenant.tenants,
        });
        await pending;
      });
      await screen.findByLabelText("Espacio de trabajo activo");
      expect(reopened).toHaveValue(
        scenario === "same tenant"
          ? "Private draft"
          : scenario === "new input"
            ? "Replacement"
            : "",
      );
      expect(JSON.stringify(window.localStorage)).not.toContain(
        "Private draft",
      );
      expect(JSON.stringify([...serverThreads.values()])).not.toContain(
        "Private draft",
      );
    },
  );

  it("preserves the general assistant draft while a plugin provider is open", async () => {
    const user = userEvent.setup();
    render(
      <AppServicesProvider services={createMockServices()}>
        <AssistantBar />
      </AppServicesProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    const generalComposer = await screen.findByLabelText(
      "Mensaje para el asistente",
      {},
      { timeout: 5_000 },
    );
    await user.type(generalComposer, "Keep my unsent question");

    const provider: PluginAssistantProvider = {
      sessionId: "draft-preservation-provider",
      title: "External assistant",
      actionId: "assistant-chat",
      context: { dossierId: "CO1.REQ.1" },
      invoke: vi.fn(async () => ({ revision: 0, messages: [] })),
      close: () => closePluginAssistantProvider("draft-preservation-provider"),
    };
    activeExternalProvider = provider;
    openPluginAssistantProvider(provider);

    await screen.findByLabelText("Mensaje");
    expect(generalComposer).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ampliar chat" }));
    expect(
      screen.getByRole("button", { name: "Restaurar tamaño del chat" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Mensaje")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Restaurar tamaño del chat" }),
    );
    expect(
      screen.getByRole("button", { name: "Ampliar chat" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(provider.invoke).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Asistente general" }));
    expect(
      await screen.findByLabelText("Mensaje para el asistente"),
    ).toHaveValue("Keep my unsent question");
  });

  it("saves the question before contacting the provider and retains it on provider failure", async () => {
    const user = userEvent.setup();
    let savedAtRequest = false;
    const request = vi.fn(async (_url: unknown, options: RequestInit) => {
      const body = JSON.parse(String(options.body));
      const saved = serverThreads.get(body.threadId);
      savedAtRequest =
        saved?.messages.some((message) =>
          message.parts.some((part) => part.text === "Review my notes"),
        ) ?? false;
      return Response.json(
        { error: { message: "Provider unavailable" } },
        { status: 503 },
      );
    });
    vi.stubGlobal("fetch", request);
    render(
      <AppServicesProvider services={createMockServices()}>
        <AssistantBar />
      </AppServicesProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    const composer = await screen.findByLabelText("Mensaje para el asistente");
    await user.type(composer, "Review my notes");
    await user.click(screen.getByRole("button", { name: "Enviar mensaje" }));
    await waitFor(() => expect(savedAtRequest).toBe(true));
    expect(
      [...serverThreads.values()].some((thread) =>
        thread.messages.some((message) =>
          message.parts.some((part) => part.text === "Review my notes"),
        ),
      ),
    ).toBe(true);
    vi.unstubAllGlobals();
  });

  it("does not call the provider when saving the question fails", async () => {
    const user = userEvent.setup();
    const services = createMockServices();
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    const composer = await screen.findByLabelText("Mensaje para el asistente");
    vi.mocked(services.apiClient.put).mockRejectedValue(new Error("Offline"));
    await user.type(composer, "Keep this question");
    await user.click(screen.getByRole("button", { name: "Enviar mensaje" }));
    await screen.findByText(
      "No se pudo sincronizar. Tus mensajes siguen aquí. Reintenta antes de salir.",
    );
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByText("Keep this question")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Ver historial" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    expect(await screen.findByText("Keep this question")).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("toggles to history view and lists saved conversations", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    const sampleThread: AssistantThreadRecord = {
      id: "thread-abc",
      userId: "user-1",
      title: "Clientes en Bogotá",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "Clientes en Bogotá" }],
        },
      ],
    };
    saveStoredThread(sampleThread, "user-1");
    saveActiveThreadId("thread-abc", "user-1");

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    // Open assistant sheet
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // The restored message can be replaced when thread hydration finishes.
    await waitFor(() =>
      expect(screen.getAllByText("Clientes en Bogotá")[0]).toBeVisible(),
    );
    expect(screen.getByRole("button", { name: "Ver historial" })).toBeVisible();

    // Toggle history view
    await user.click(screen.getByRole("button", { name: "Ver historial" }));

    // Verify history header and conversation item
    expect(
      await screen.findByRole("heading", { name: "Historial" }),
    ).toBeVisible();
    expect(screen.getByTestId("thread-card-thread-abc")).toBeVisible();

    // Return to chat
    await user.click(screen.getByRole("button", { name: "Volver al chat" }));
    expect(
      await screen.findByRole("heading", { name: "Asistente Savia" }),
    ).toBeVisible();
  });

  it("starts a new conversation when clicking the new thread button", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    const thread1: AssistantThreadRecord = {
      id: "thread-1",
      userId: "user-1",
      title: "Conversación anterior",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "Conversación anterior" }],
        },
      ],
    };
    saveStoredThread(thread1, "user-1");
    saveActiveThreadId("thread-1", "user-1");

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Click new conversation button
    await user.click(
      screen.getByRole("button", { name: "Nueva conversación" }),
    );

    // Should display the welcome screen for fresh thread
    expect(
      await screen.findByText("¿En qué puedo ayudarte hoy?"),
    ).toBeVisible();
  });

  it("switches to a selected thread from history", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    const thread1: AssistantThreadRecord = {
      id: "thread-1",
      userId: "user-1",
      title: "Análisis de ventas",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: "m-1",
          role: "user",
          parts: [{ type: "text", text: "Análisis de ventas" }],
        },
      ],
    };
    const thread2: AssistantThreadRecord = {
      id: "thread-2",
      userId: "user-1",
      title: "Cotizaciones pendientes",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: "m-2",
          role: "user",
          parts: [{ type: "text", text: "Cotizaciones pendientes" }],
        },
      ],
    };
    saveStoredThread(thread1, "user-1");
    saveStoredThread(thread2, "user-1");
    saveActiveThreadId("thread-1", "user-1");

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Go to history
    await user.click(screen.getByRole("button", { name: "Ver historial" }));

    // Click on thread 2
    await user.click(screen.getByTestId("thread-card-thread-2"));

    // Verify it switched and returned to chat view
    expect(
      await screen.findByRole("heading", { name: "Asistente Savia" }),
    ).toBeVisible();
    const switchedMatches = screen.getAllByText("Cotizaciones pendientes");
    expect(switchedMatches[0]).toBeVisible();
  });

  it("shows one loading status with a working stop control", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    // Stub fetch to keep the response pending
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Verify initial idle state
    expect(screen.queryByText("En línea")).toBeNull();
    expect(
      screen.getByText("Enter para enviar • Shift + Enter para salto de línea"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Enviar mensaje" }),
    ).toBeVisible();

    // Type a question and submit
    const input = screen.getByLabelText("Mensaje para el asistente");
    await user.type(input, "¿Cuáles son los clientes recientes?");
    await user.click(screen.getByRole("button", { name: "Enviar mensaje" }));

    expect(
      await screen.findByTestId("assistant-thinking-indicator"),
    ).toBeVisible();
    expect(screen.queryByTestId("assistant-header-busy-badge")).toBeNull();
    expect(
      screen.queryByText("El sistema está ocupado procesando tu consulta…"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Detener respuesta" }),
    ).toBeVisible();
  });

  it("hides thinking indicator when the user stops the response", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url, options) => {
        return new Promise((_, reject) => {
          options?.signal?.addEventListener("abort", () => {
            const err = new Error("The user aborted a request.");
            err.name = "AbortError";
            reject(err);
          });
        });
      }),
    );

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    const input = screen.getByLabelText("Mensaje para el asistente");
    await user.type(input, "¿Cuáles son los clientes?");
    await user.click(screen.getByRole("button", { name: "Enviar mensaje" }));

    const stopButton = await screen.findByRole("button", {
      name: "Detener respuesta",
    });
    expect(stopButton).toBeVisible();

    await user.click(stopButton);

    await vi.waitFor(() => {
      expect(screen.queryByTestId("assistant-thinking-indicator")).toBeNull();
      expect(
        screen.queryByText(/Consultando datos y preparando respuesta/),
      ).toBeNull();
    });
  });

  it("does not display thinking indicator alongside error banner when query fails", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Network error")),
    );

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    const input = screen.getByLabelText("Mensaje para el asistente");
    await user.type(input, "¿Cuáles son los clientes?");
    await user.click(screen.getByRole("button", { name: "Enviar mensaje" }));

    expect(
      await screen.findByText("La respuesta se interrumpió. Intenta de nuevo."),
    ).toBeVisible();
    expect(screen.queryByTestId("assistant-thinking-indicator")).toBeNull();
    expect(
      screen.queryByText(/Consultando datos y preparando respuesta/),
    ).toBeNull();
  });

  it("displays virtual employee chips in empty thread view", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    expect(
      await screen.findByText("Empleados Virtuales (@mención)"),
    ).toBeVisible();
    expect(screen.getByText("Sofía")).toBeVisible();
    expect(screen.getByText("@ventas")).toBeVisible();
    expect(screen.getByText("Carlos")).toBeVisible();
    expect(screen.getByText("@soporte")).toBeVisible();
  });

  it("shows mention autocomplete popover when typing @ and selects employee", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    const input = screen.getByLabelText("Mensaje para el asistente");
    await user.type(input, "@");

    const popover = await screen.findByTestId("assistant-mention-popover");
    expect(popover).toBeVisible();
    expect(screen.getByText("Empleados Virtuales")).toBeVisible();

    // Click on Sofia employee option in the popover
    const sofiaBtn = within(popover).getByRole("button", { name: /Sofía/ });
    await user.click(sofiaBtn);

    // Popover should close and input should contain @ventas
    expect(screen.queryByTestId("assistant-mention-popover")).toBeNull();
    expect(input).toHaveValue("@ventas ");
  });

  it("renders virtual employee name and badge in assistant message when thread was addressed to employee", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    const sampleThread: AssistantThreadRecord = {
      id: "thread-with-employee",
      userId: "user-1",
      title: "Consulta a ventas",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: "msg-user",
          role: "user",
          parts: [
            {
              type: "text",
              text: "@ventas ¿Cuáles son las oportunidades abiertas?",
            },
          ],
        },
        {
          id: "msg-asst",
          role: "assistant",
          parts: [
            {
              type: "text",
              text: "Hola, soy Sofía. Tenemos 15 oportunidades abiertas este mes.",
            },
          ],
        },
      ],
    };
    saveStoredThread(sampleThread, "user-1");
    saveActiveThreadId("thread-with-employee", "user-1");

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Verify Sofía employee header is rendered for the assistant response
    const sofiaMatches = await screen.findAllByText("Sofía");
    expect(sofiaMatches[0]).toBeVisible();
    expect(screen.getAllByText("@ventas").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(
        "Hola, soy Sofía. Tenemos 15 oportunidades abiertas este mes.",
      ),
    ).toBeVisible();
  });

  it("renders composer action buttons including voice dictation and attachment button with model capability badges", async () => {
    const user = userEvent.setup();
    const services = createMockServices();

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Verify attachment button is present and enabled for multimodal model (claude-3.5-sonnet)
    const attachmentBtn = await screen.findByTestId(
      "composer-attachment-button",
    );
    expect(attachmentBtn).toBeVisible();
    expect(attachmentBtn).not.toBeDisabled();

    // Verify voice dictation button is rendered
    const voiceBtn = screen.getByTestId("composer-voice-dictation");
    expect(voiceBtn).toBeVisible();

    // Verify capability badges container is rendered in composer
    const badges = screen.getByTestId("composer-active-context");
    expect(badges).not.toBeVisible();
    await user.click(screen.getByText("Opciones del asistente"));
    expect(badges).toBeVisible();
  });

  it("disables attachment button when model does not support vision or files", async () => {
    const user = userEvent.setup();
    const services = createMockServices();
    // Configure text-only model as global model
    (services.assistantConfiguration.summary as any).mockResolvedValue({
      global: {
        keyState: "configured",
        model: "deepseek/deepseek-chat",
        customKeySet: true,
        configuredAt: "2026-01-01T00:00:00Z",
      },
      tenants: [],
      deployment: {
        model: "deepseek/deepseek-chat",
        configured: true,
      },
    });

    render(
      <AppServicesProvider services={services}>
        <AssistantBar />
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    await screen.findByLabelText("Mensaje para el asistente");

    // Attachment button should be disabled with tooltip explaining text-only model
    const attachmentBtn = await screen.findByTestId(
      "composer-attachment-button",
    );
    expect(attachmentBtn).toBeVisible();
    expect(attachmentBtn).toBeDisabled();
  });

  it("renders active screen badge when screen context is provided", async () => {
    const user = userEvent.setup();

    function ScreenWithContext() {
      useRegisterScreenContext({
        route: "/studio/quotes/QT-999",
        entityType: "Cotización",
        entityId: "QT-999",
        summary: "Contrato comercial de transportes",
      });
      return null;
    }

    render(
      <AppServicesProvider services={createMockServices()}>
        <ActiveScreenContextProvider>
          <ScreenWithContext />
          <AssistantBar />
        </ActiveScreenContextProvider>
      </AppServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
    const badge = await screen.findByTestId("assistant-active-screen-badge");
    expect(badge).toBeVisible();
    expect(badge.textContent).toContain("Cotización");
    expect(badge.textContent).toContain("Contrato comercial de transportes");
  });
});

describe("Runner vision attachment constraints", () => {
  afterEach(() => cleanup());

  it("accepts only announced Runner vision capability", () => {
    expect(
      hasRunnerVisionCapability({
        connected: true,
        capabilities: ["savia-ai", "savia-ai-vision"],
      }),
    ).toBe(true);
    expect(
      hasRunnerVisionCapability({
        connected: false,
        capabilities: ["savia-ai-vision"],
      }),
    ).toBe(false);
    expect(
      hasRunnerVisionCapability({
        connected: true,
        capabilities: ["savia-ai"],
      }),
    ).toBe(false);
  });

  it("allows only inline PNG, JPEG, or WebP files within per-file and total limits", () => {
    const image = (type: string, size: number) => ({
      contentType: type,
      file: { type, size } as File,
    });
    expect(getRunnerVisionAttachmentError([image("image/png", 200_000)])).toBe(
      null,
    );
    expect(
      getRunnerVisionAttachmentError([image("application/pdf", 100_000)]),
    ).toBe("unsupported");
    expect(
      getRunnerVisionAttachmentError([image("image/png", 512 * 1024 + 1)]),
    ).toBe("too-large");
    expect(
      getRunnerVisionAttachmentError([
        image("image/png", 300_000),
        image("image/webp", 300_000),
      ]),
    ).toBe("total-too-large");
    expect(
      getRunnerVisionAttachmentError([{ contentType: "image/jpeg" }]),
    ).toBe("inline-only");
  });

  it("offers an image-only picker for explicit Runner when vision is announced", async () => {
    const user = userEvent.setup();
    const services = createMockServices();
    const originalGet = services.apiClient.get.bind(services.apiClient);
    vi.spyOn(services.apiClient, "get").mockImplementation(
      (path: string, options?: unknown) =>
        path === "/v1/companion/runner/status"
          ? Promise.resolve({
              connected: true,
              capabilities: ["savia-ai-vision"],
            })
          : originalGet(path, options as never),
    );
    let picker: HTMLInputElement | undefined;
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
      this: HTMLInputElement,
    ) {
      picker = this;
    });

    render(
      <AppServicesProvider services={services}>
        <AssistantConversation
          threadId="runner-vision-test"
          initialMessages={[]}
          onSaveThread={async () => {}}
          onOpenHistory={() => {}}
        />
      </AppServicesProvider>,
    );
    await user.click(await screen.findByText("Opciones del asistente"));
    await user.selectOptions(
      screen.getByLabelText("Proveedor de IA"),
      "companion-runner",
    );

    const attach = await screen.findByRole("button", {
      name: "Adjuntar imagen al Runner",
    });
    await user.click(attach);

    expect(picker?.accept).toBe("image/png,image/jpeg,image/webp");
    expect(picker?.multiple).toBe(true);
  });
});

it("keeps the answer visible and earlier narration and tool activity collapsed", async () => {
  window.localStorage.clear();
  serverThreads.clear();
  const user = userEvent.setup();
  const thread: AssistantThreadRecord = {
    id: "compact-answer",
    userId: "user-1",
    title: "Comparar",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: [
      {
        id: "u",
        role: "user",
        parts: [{ type: "text", text: "@ventas Compara las cotizaciones" }],
      },
      {
        id: "a",
        role: "assistant",
        parts: [
          { type: "text", text: "Voy a consultar las cotizaciones guardadas." },
          {
            type: "tool-savia_get_quote_summary",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: { totalQuotes: 1 },
          },
          {
            type: "text",
            text: "Los precios empatan. Hay que comparar sus condiciones.",
          },
        ],
      },
    ],
  };
  saveStoredThread(thread, "user-1");
  saveActiveThreadId(thread.id, "user-1");
  render(
    <AppServicesProvider services={createMockServices()}>
      <AssistantBar />
    </AppServicesProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Abrir asistente" }));
  await screen.findByLabelText("Mensaje para el asistente");
  expect(
    (
      await screen.findAllByText(
        "Los precios empatan. Hay que comparar sus condiciones.",
      )
    ).some((el) => el.closest("details") === null),
  ).toBe(true);
  expect(
    screen.getByText("Voy a consultar las cotizaciones guardadas."),
  ).not.toBeVisible();
  await user.click(screen.getByText("Ver consultas (1)"));
  expect(
    screen.getByText("Voy a consultar las cotizaciones guardadas."),
  ).toBeVisible();
});

it("localizes the assistant panel for an English app locale", async () => {
  window.localStorage.clear();
  serverThreads.clear();
  rtlRender(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        <AppServicesProvider services={createMockServices()}>
          <AssistantBar />
        </AppServicesProvider>
      </AppLocaleProvider>
    </StoreContextProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
  expect(
    await screen.findByRole("heading", { name: "Savia assistant" }),
  ).toBeVisible();
  expect(screen.getByText("Answers to help you decide and act")).toBeVisible();
  expect(await screen.findByText("How can I help today?")).toBeVisible();
  expect(screen.getByText("Suggested queries")).toBeVisible();
  expect(
    screen.getByRole("textbox", { name: "Message for the assistant" }),
  ).toBeVisible();
});
