import { useLoadingDelay } from "@/components/admin/use-loading-delay";
import { Suspense, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { ScreenListSkeleton } from "@/components/admin/page-skeletons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StudioDrawer } from "./studio-drawer";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";

export const Loading = () => {
  const t = useMessages(studioWorkspaceMessages);

  const visible = useLoadingDelay();
  if (!visible) return null;
  return (
    <div
      className="w-full space-y-4 py-4"
      role="status"
      aria-label={t("Cargando espacio de trabajo…")}
    >
      <span className="sr-only">{t("Cargando espacio de trabajo…")}</span>
      <ScreenListSkeleton count={4} />
    </div>
  );
};

export function Modal({
  title,
  description,
  children,
  onClose,
  wide = false,
  conversational = false,
  page = false,
  drawer = false,
  drawerLong = false,
  saving = false,
  dialogClassName = "",
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  conversational?: boolean;
  page?: boolean;
  drawer?: boolean;
  drawerLong?: boolean;
  saving?: boolean;
  dialogClassName?: string;
}) {
  const t = useMessages(studioWorkspaceMessages);
  const ui = useMessages(shellUiMessages);

  if (page)
    return (
      <section
        className={
          "record-page " + (conversational ? "record-page-conversation" : "")
        }
      >
        <Button variant="ghost" disabled={saving} onClick={onClose}>
          <ArrowLeft size={16} />
          {t("Volver a")}{" "}
          {title.split(" · ").slice(1).join(" · ") || t("la lista")}
        </Button>
        <header className="record-page-heading">
          <h1>{title}</h1>
          <p>
            {conversational
              ? t(
                  "Vamos paso a paso. Podrás revisar tus respuestas antes de guardar.",
                )
              : description}
          </p>
        </header>
        <Suspense fallback={<Loading />}>{children}</Suspense>
      </section>
    );

  const copy = conversational
    ? t("Vamos paso a paso. Podrás revisar tus respuestas antes de guardar.")
    : description;
  if (drawer)
    return (
      <StudioDrawer
        title={title}
        saving={saving}
        onClose={onClose}
        className={
          drawerLong
            ? "record-drawer record-drawer-long data-[vaul-drawer-direction=right]:w-[min(48rem,92vw)] data-[vaul-drawer-direction=right]:sm:max-w-3xl"
            : "record-drawer record-drawer-short data-[vaul-drawer-direction=right]:w-[min(24rem,92vw)] data-[vaul-drawer-direction=right]:sm:max-w-md"
        }
        header={({ DrawerHeader, DrawerTitle, DrawerDescription }) => (
          <DrawerHeader>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="studio-drawer-close"
              aria-label={ui("Close")}
              disabled={saving}
              onClick={onClose}
            >
              <X aria-hidden="true" size={18} />
            </Button>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{copy}</DrawerDescription>
          </DrawerHeader>
        )}
      >
        <div className="record-drawer-body">
          <Suspense fallback={<Loading />}>{children}</Suspense>
        </div>
      </StudioDrawer>
    );
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        closeDisabled={saving}
        className={
          "savia-crm-record-dialog " +
          dialogClassName +
          " " +
          (conversational
            ? "record-dialog conversation-dialog"
            : wide
              ? "wide-dialog"
              : "record-dialog")
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{copy}</DialogDescription>
        </DialogHeader>
        <Suspense fallback={<Loading />}>{children}</Suspense>
      </DialogContent>
    </Dialog>
  );
}
