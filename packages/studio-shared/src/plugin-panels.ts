export type PluginPanelRequest = {
  view: "record-editor";
  title: string;
  presentation?: "fullscreen";
  params: {
    recordId?: string;
    mode?: "details" | "payment";
    /** An identifier interpreted by this plugin's own panel renderer. */
    editor?: string;
    /** Transient input for the selected renderer. */
    data?: string;
  };
};
export type PluginPanelResult =
  | {
      status: "saved" | "cancelled";
      persistence?: "local" | "server";
      mutationId?: string;
    }
  | {
      status: "applied";
      data: string;
      persistence?: never;
      mutationId?: never;
    };
export type PluginPanelState = { dirty: boolean; busy: boolean };
export type PluginPanelContext = {
  panelId: string;
  request: PluginPanelRequest;
};
export type PluginPanelApi = {
  panel: PluginPanelContext | null;
  preparePanel?(): void;
  openPanel(request: PluginPanelRequest): Promise<PluginPanelResult>;
  setPanelState(state: PluginPanelState): void;
  requestClose(): void;
  completePanel(result: PluginPanelResult): void;
};
export function parsePanelRequest(value: unknown): PluginPanelRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) => !["view", "title", "params", "presentation"].includes(k),
    ) ||
    v.view !== "record-editor" ||
    typeof v.title !== "string" ||
    !v.title.trim() ||
    v.title.length > 160 ||
    (v.presentation !== undefined && v.presentation !== "fullscreen")
  )
    return null;
  if (!v.params || typeof v.params !== "object" || Array.isArray(v.params))
    return null;
  const p = v.params as Record<string, unknown>;
  if (
    Object.keys(p).some(
      (k) => !["recordId", "mode", "editor", "data"].includes(k),
    )
  )
    return null;
  if (
    p.recordId !== undefined &&
    (typeof p.recordId !== "string" ||
      !p.recordId.trim() ||
      p.recordId.length > 256)
  )
    return null;
  if (p.mode !== undefined && p.mode !== "details" && p.mode !== "payment")
    return null;
  if (
    p.editor !== undefined &&
    (typeof p.editor !== "string" || !/^[a-z][a-z0-9-]{0,47}$/.test(p.editor))
  )
    return null;
  if (
    p.data !== undefined &&
    (!p.editor || typeof p.data !== "string" || p.data.length > 2048)
  )
    return null;
  if (JSON.stringify(v).length > 4096) return null;
  return {
    view: "record-editor",
    title: v.title,
    ...(v.presentation === "fullscreen" ? { presentation: "fullscreen" } : {}),
    params: { ...p },
  } as PluginPanelRequest;
}

/** Self-contained: serialized into the isolated shell, without runtime imports. */
export function connectPluginPanelHost(
  win: Window,
  panelExpected: boolean,
  options?: {
    standby?: boolean;
    onChange?: (api: PluginPanelApi | null) => void;
  },
): Promise<PluginPanelApi | undefined> {
  return new Promise((resolve, reject) => {
    const nonce = win.crypto.randomUUID();
    let session = "";
    let initialized = false;
    let disposed = false;
    let context: PluginPanelContext | null = null;
    let pending:
      | {
          id: string;
          resolve: (value: PluginPanelResult) => void;
          reject: (error: Error) => void;
        }
      | undefined;
    // Object methods keep this source self-contained under esbuild keepNames.
    const handlers = {
      send(type: string, data: Record<string, unknown> = {}) {
        return win.parent.postMessage(
          { ns: "savia-plugin-ui", version: 1, session, type, ...data },
          "*",
        );
      },
      focusables() {
        return Array.from(
          win.document.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
          ),
        ).filter((el) => el.getClientRects().length > 0);
      },
      onKey(event: KeyboardEvent) {
        if (!context) return;
        if (event.key === "Escape") {
          event.preventDefault();
          handlers.send("close", { panelId: context.panelId });
        }
        if (event.key === "Tab") {
          const items = handlers.focusables();
          if (
            !items.length ||
            (event.shiftKey
              ? win.document.activeElement === items[0]
              : win.document.activeElement === items.at(-1))
          ) {
            event.preventDefault();
            handlers.send("focus-host", {
              panelId: context.panelId,
              backwards: event.shiftKey,
            });
          }
        }
      },
      onMessage(event: MessageEvent) {
        if (event.source !== win.parent) return;
        const m = event.data;
        if (!m || m.ns !== "savia-plugin-ui" || m.version !== 1) return;
        if (
          !initialized &&
          m.type === "init" &&
          m.nonce === nonce &&
          typeof m.session === "string" &&
          m.session
        ) {
          if (panelExpected && !m.panel && !options?.standby) return;
          initialized = true;
          session = m.session;
          context = m.panel ?? null;
          win.clearTimeout(timer);
          resolve(api);
          return;
        }
        if (!initialized || m.session !== session) return;
        if (
          options?.standby &&
          m.type === "activate" &&
          !context &&
          typeof m.panel?.panelId === "string" &&
          m.panel.panelId &&
          m.panel.request?.view === "record-editor"
        ) {
          context = m.panel;
          options.onChange?.(handlers.snapshot(context!));
        }
        if (
          options?.standby &&
          m.type === "deactivate" &&
          context &&
          m.panelId === context.panelId
        ) {
          context = null;
          options.onChange?.(null);
        }
        if (m.type === "result" && pending && m.id === pending.id) {
          const slot = pending;
          pending = undefined;
          if (
            m.result?.status === "saved" ||
            m.result?.status === "cancelled" ||
            (m.result?.status === "applied" &&
              typeof m.result.data === "string" &&
              m.result.data.length <= 2048)
          )
            slot.resolve(m.result);
          else slot.reject(new Error("Panel unavailable."));
        }
        if (m.type === "focus-editor" && context) {
          const items = handlers.focusables();
          (m.backwards ? items.at(-1) : items[0])?.focus();
        }
        if (m.type === "dispose") handlers.dispose();
      },
      snapshot(activation: PluginPanelContext): PluginPanelApi {
        return {
          panel: activation,
          openPanel: api.openPanel,
          setPanelState(state) {
            if (!disposed && context === activation)
              handlers.send("state", { panelId: activation.panelId, state });
          },
          requestClose() {
            if (!disposed && context === activation)
              handlers.send("close", { panelId: activation.panelId });
          },
          completePanel(result) {
            if (!disposed && context === activation)
              handlers.send("complete", {
                panelId: activation.panelId,
                result,
              });
          },
        };
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (context) {
          context = null;
          options?.onChange?.(null);
        }
        win.clearTimeout(timer);
        win.removeEventListener("message", handlers.onMessage);
        win.document.removeEventListener("keydown", handlers.onKey, true);
        pending?.reject(new Error("The plugin session ended."));
        pending = undefined;
        win.removeEventListener("pagehide", handlers.dispose);
        if (!initialized) {
          if (panelExpected)
            reject(new Error("The editor could not connect to its host."));
          else resolve(undefined);
        }
      },
    };
    const api: PluginPanelApi = {
      get panel() {
        return context;
      },
      preparePanel() {
        if (!disposed && !panelExpected) handlers.send("prepare");
      },
      openPanel(request) {
        if (disposed || context || pending)
          return Promise.reject(
            new Error("A panel is already open or unavailable."),
          );
        return new Promise((done, fail) => {
          const id = win.crypto.randomUUID();
          pending = { id, resolve: done, reject: fail };
          handlers.send("open", { id, request });
        });
      },
      setPanelState(state) {
        if (context)
          handlers.send("state", { panelId: context.panelId, state });
      },
      requestClose() {
        if (context) handlers.send("close", { panelId: context.panelId });
      },
      completePanel(result) {
        if (context)
          handlers.send("complete", { panelId: context.panelId, result });
      },
    };
    const timer = win.setTimeout(() => {
      handlers.dispose();
      if (panelExpected)
        reject(new Error("The editor could not connect to its host."));
      else resolve(undefined);
    }, 2000);
    win.addEventListener("message", handlers.onMessage);
    win.document.addEventListener("keydown", handlers.onKey, true);
    win.addEventListener("pagehide", handlers.dispose, { once: true });
    win.parent.postMessage(
      { ns: "savia-plugin-ui", version: 1, type: "hello", nonce },
      "*",
    );
  });
}
