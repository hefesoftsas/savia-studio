import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { canPreloadRoutes } from "@/route-preload";

type DrawerModule = typeof import("@/components/ui/drawer");

// Only cache code. Each opening gets fresh children and close handlers.
let loaded: DrawerModule | undefined;
let pending: Promise<DrawerModule> | undefined;
function loadDrawer() {
  return (pending ??= import("@/components/ui/drawer").then(
    (module) => (loaded = module),
    (error: unknown) => {
      pending = undefined;
      throw error;
    },
  ));
}

export function prepareStudioDrawer() {
  if (canPreloadRoutes()) void loadDrawer().catch(() => undefined);
}

// Touch users cannot signal intent by hovering. Wait for the grid to commit
// and cancel pending work if the user moves to another view.
export function prepareTouchDrawer() {
  if (
    pending ||
    !window.matchMedia?.("(hover: none) and (pointer: coarse)").matches ||
    !canPreloadRoutes()
  )
    return;
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(prepareStudioDrawer);
    return () => window.cancelIdleCallback(id);
  }
  const timer = window.setTimeout(prepareStudioDrawer, 250);
  return () => window.clearTimeout(timer);
}

export function StudioDrawer({
  title,
  className,
  saving,
  onClose,
  header,
  children,
}: {
  title: string;
  className: string;
  saving?: boolean;
  onClose: () => void;
  header: (
    parts: Pick<
      DrawerModule,
      "DrawerHeader" | "DrawerTitle" | "DrawerDescription"
    >,
  ) => ReactNode;
  children: ReactNode;
}) {
  const t = useMessages(studioWorkspaceMessages);
  const [parts, setParts] = useState(() => loaded);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (parts || failed) return;
    let active = true;
    void loadDrawer().then(
      (module) => {
        if (active) setParts(module);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [parts, failed]);
  const change = (open: boolean) => {
    if (!open && !saving) onClose();
  };
  if (!parts)
    return (
      <Dialog open onOpenChange={change}>
        <DialogContent closeDisabled={saving}>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription role={failed ? "alert" : "status"}>
            {failed ? t("Could not load the panel.") : t("Cargando…")}
          </DialogDescription>
          {failed && (
            <Button onClick={() => setFailed(false)}>{t("Reintentar")}</Button>
          )}
        </DialogContent>
      </Dialog>
    );
  const { Drawer, DrawerContent } = parts;
  return (
    <Drawer open direction="right" dismissible={!saving} onOpenChange={change}>
      <DrawerContent className={className}>
        {header(parts)}
        {children}
      </DrawerContent>
    </Drawer>
  );
}
