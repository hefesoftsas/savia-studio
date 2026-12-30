import { createPortal } from "react-dom";
import { Component, useEffect, useState, type ReactNode } from "react";
import {
  getOnlineStatus,
  subscribeOnlineStatus,
} from "../offline/connectivity-status";
import { isModuleLoadError, reloadApplication } from "./deployment-recovery";
import { registerPwaServiceWorker } from "./register-service-worker";
import { PwaSpinner } from "./pwa-splash";

function ReloadButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="grid gap-2">
      <button
        className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        disabled={busy}
        aria-busy={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await reloadApplication();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "No se pudo actualizar. Comprueba tu conexión y reintenta.",
            );
            setBusy(false);
          }
        }}
      >
        {busy ? (
          <>
            <PwaSpinner size="xs" />
            Buscando la nueva versión…
          </>
        ) : (
          "Actualizar y recargar"
        )}
      </button>
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
export function DeploymentRecovery({
  assetError = true,
}: {
  assetError?: boolean;
}) {
  return (
    <main className="flex min-h-0 flex-1 items-center justify-center p-6">
      <section
        className="grid w-full max-w-lg gap-4"
        aria-label="Recuperar aplicación"
      >
        <h1 className="text-2xl font-semibold">
          {assetError
            ? "Actualiza la aplicación"
            : "No se pudo abrir la aplicación"}
        </h1>
        <p>
          {assetError
            ? "No se pudo cargar una parte de la aplicación. Puede haber una nueva versión o una interrupción de conexión."
            : "Vuelve a cargar la aplicación para intentarlo de nuevo."}
        </p>
        <p className="text-sm text-muted-foreground">
          La actualización conserva tus datos locales y los cambios pendientes
          de sincronización. Los formularios que no hayas guardado se perderán
          al recargar.
        </p>
        <ReloadButton />
      </section>
    </main>
  );
}
export class DeploymentBoundary extends Component<
  { children: ReactNode },
  { error: unknown }
> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <DeploymentRecovery assetError={isModuleLoadError(this.state.error)} />
    ) : (
      this.props.children
    );
  }
}
const reloadActivatedShell = () => window.location.reload();
const isOAuthCallback = () => window.location.pathname === "/auth/callback";

/** Subscribe before registration so a fast activation cannot be missed. */
export function DeploymentUpdateNotice({
  reload = reloadActivatedShell,
}: { reload?: () => void } = {}) {
  const [available, setAvailable] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const workers = navigator.serviceWorker;
    let controller = workers.controller;
    let activating: ServiceWorker | undefined;
    let pending = false;
    let reloading = false;
    let releaseConnectivity: (() => void) | undefined;
    const edited = new Set<WeakRef<Element>>();
    const trackedEdits = new WeakSet<Element>();
    const discardClosedEdits = () => {
      for (const reference of edited) {
        const element = reference.deref();
        if (element?.isConnected) continue;
        edited.delete(reference);
        if (element) trackedEdits.delete(element);
      }
    };
    const rememberEdit = (event: Event) => {
      const element = event.target;
      if (!(element instanceof Element) || trackedEdits.has(element)) return;
      discardClosedEdits();
      trackedEdits.add(element);
      edited.add(new WeakRef(element));
    };
    const clearPending = () => {
      pending = false;
      releaseConnectivity?.();
      releaseConnectivity = undefined;
      observer.disconnect();
    };
    const apply = () => {
      if (
        !pending ||
        reloading ||
        controller !== workers.controller ||
        controller?.state !== "activated" ||
        isOAuthCallback() ||
        document.visibilityState !== "visible" ||
        !getOnlineStatus()
      )
        return;
      discardClosedEdits();
      // Custom editors and embedded apps do not all expose dirty state. Keep
      // their current document until they close, even if they appear pristine.
      if (
        edited.size ||
        [
          ...document.querySelectorAll(
            `form, form input:not([type="hidden"]), form select, textarea,
             [contenteditable]:not([contenteditable="false"]), iframe,
             [role="dialog"], [aria-busy="true"]`,
          ),
        ].some((element) => {
          for (
            let node: Element | null = element;
            node;
            node = node.parentElement
          ) {
            if (
              node !== element &&
              node instanceof HTMLDetailsElement &&
              !node.open &&
              !node.querySelector(":scope > summary")?.contains(element)
            )
              return false;
            const style = window.getComputedStyle(node);
            if (
              node.hasAttribute("hidden") ||
              style.display === "none" ||
              // Descendants can override an ancestor's CSS visibility.
              (node === element &&
                (style.visibility === "hidden" ||
                  style.visibility === "collapse"))
            )
              return false;
          }
          return true;
        })
      )
        return;
      // Honor existing unsaved-change and undoable-mutation guards without
      // navigating or opening a browser confirmation dialog.
      const guard = new Event("beforeunload", { cancelable: true });
      if (!window.dispatchEvent(guard)) return;
      reloading = true;
      clearPending();
      // This worker has already installed its shell. No second update request,
      // unregister, cache clearing, or recovery round trip is necessary.
      reload();
    };
    // Registration starts before the private layout mounts. Follow the slot
    // across navigation without registering a second service worker listener.
    const syncSlot = () => {
      setSlot(document.getElementById("deployment-notice"));
      // The callback replaces its URL when authentication finishes. Keep the
      // update pending until the workspace renders its new DOM.
      setAvailable(!isOAuthCallback());
    };
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) syncSlot();
      apply();
    });
    const activated = () => {
      activating = undefined;
      if (
        controller !== workers.controller ||
        controller?.state !== "activated"
      )
        return;
      pending = true;
      releaseConnectivity ??= subscribeOnlineStatus(apply);
      syncSlot();
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "aria-busy",
          "contenteditable",
          "role",
          "type",
          "open",
          "hidden",
          "style",
          "class",
        ],
      });
      apply();
    };
    const changed = () => {
      const next = workers.controller;
      if (next === controller || reloading) return;
      const replacement = !!controller;
      controller = next;
      activating?.removeEventListener("statechange", activated);
      activating = undefined;
      if (pending) {
        clearPending();
        setAvailable(false);
      }
      if (!replacement || !next) return;
      // controllerchange can fire during activation. Reloading at that point
      // can leave WebKit's new document with a permanently activating worker.
      if (next.state === "activating") {
        activating = next;
        next.addEventListener("statechange", activated, { once: true });
      } else activated();
    };
    workers.addEventListener("controllerchange", changed);
    document.addEventListener("input", rememberEdit, true);
    document.addEventListener("change", rememberEdit, true);
    document.addEventListener("visibilitychange", apply);
    window.addEventListener("online", apply);
    const stopCheckingUpdates = registerPwaServiceWorker();
    return () => {
      stopCheckingUpdates?.();
      activating?.removeEventListener("statechange", activated);
      clearPending();
      workers.removeEventListener("controllerchange", changed);
      document.removeEventListener("input", rememberEdit, true);
      document.removeEventListener("change", rememberEdit, true);
      document.removeEventListener("visibilitychange", apply);
      window.removeEventListener("online", apply);
    };
  }, [reload]);
  if (!available) return null;
  const notice = (
    <aside
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3"
    >
      <div className="min-w-0 flex-1 basis-96">
        <p className="font-medium">Hay una nueva versión disponible.</p>
        <p className="text-sm text-muted-foreground">
          La aplicación se actualizará automáticamente al cerrar los formularios
          y editores abiertos. Guarda tus cambios antes de cerrarlos.
        </p>
      </div>
      <ReloadButton />
    </aside>
  );
  return slot ? createPortal(notice, slot) : notice;
}
