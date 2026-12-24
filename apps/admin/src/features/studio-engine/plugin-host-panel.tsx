import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { PluginPanelRequest } from "@savia/studio-shared/plugin-panels";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { useMessages, type MessageCatalog } from "@/i18n/core";
const messages = {
  Close: ["Cerrar", "Close", "Fechar"],
  "Discard changes?": [
    "¿Descartar los cambios?",
    "Discard changes?",
    "Descartar alterações?",
  ],
  "Your unsaved changes will be lost.": [
    "Se perderán los cambios sin guardar.",
    "Your unsaved changes will be lost.",
    "As alterações não salvas serão perdidas.",
  ],
  "Keep editing": ["Seguir editando", "Keep editing", "Continuar editando"],
  Discard: ["Descartar", "Discard", "Descartar"],
} satisfies MessageCatalog;
export function PluginHostPanel({
  title,
  presentation,
  open = true,
  retained = false,
  busy,
  confirming,
  onClose,
  onDiscard,
  onKeep,
  closeRef,
  onFocusEditor,
  children,
}: {
  title: string;
  presentation?: PluginPanelRequest["presentation"];
  open?: boolean;
  retained?: boolean;
  busy: boolean;
  confirming: boolean;
  onClose: () => void;
  onDiscard: () => void;
  onKeep: () => void;
  closeRef: RefObject<HTMLButtonElement | null>;
  onFocusEditor: (backwards: boolean) => boolean;
  children: ReactNode;
}) {
  const t = useMessages(messages);
  const fullscreen = presentation === "fullscreen";
  const contentRef = useRef<HTMLDivElement>(null);
  const confirmingRef = useRef(confirming);
  confirmingRef.current = confirming;
  useEffect(() => {
    if (!retained || !open) return;
    const content = contentRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    const siblings = Array.from(document.body.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        !el.contains(content) &&
        !el.hasAttribute("data-plugin-overlay"),
    );
    const prior = siblings.map((el) => ({ el, inert: el.inert }));
    for (const { el } of prior) el.inert = true;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const trap = (event: FocusEvent) => {
      if (!content?.contains(event.target as Node) && !confirmingRef.current)
        closeRef.current?.focus();
    };
    document.addEventListener("focusin", trap);
    return () => {
      for (const { el, inert } of prior) el.inert = inert;
      document.body.style.overflow = overflow;
      document.removeEventListener("focusin", trap);
      previousFocus?.focus();
    };
  }, [retained, open, closeRef]);
  return (
    <Dialog.Root
      open={open}
      modal={!retained}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal forceMount={retained ? true : undefined}>
        {retained ? (
          open && (
            <div
              data-plugin-overlay
              className="fixed inset-0 z-[150] bg-black/35 backdrop-blur-[1px]"
              onClick={() => {
                if (!confirming) onClose();
              }}
            />
          )
        ) : (
          <Dialog.Overlay className="fixed inset-0 z-[150] bg-black/35 backdrop-blur-[1px]" />
        )}
        <Dialog.Content
          ref={contentRef}
          forceMount={retained ? true : undefined}
          hidden={!open}
          inert={!open}
          style={!open ? { display: "none" } : undefined}
          aria-modal={open ? true : undefined}
          aria-describedby={undefined}
          className={
            fullscreen
              ? "fixed inset-0 z-[151] flex h-dvh w-screen max-w-none flex-col overflow-hidden bg-background text-foreground outline-none"
              : "fixed inset-y-0 right-0 z-[151] flex h-dvh w-full max-w-[640px] flex-col border-l border-border bg-background text-foreground shadow-xl outline-none motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:duration-200 max-md:max-w-none max-md:border-0"
          }
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            if (!confirming) onClose();
          }}
          onPointerDownOutside={(event) => {
            event.preventDefault();
            if (!confirming) onClose();
          }}
          onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeRef.current?.focus();
          }}
        >
          <header className="flex shrink-0 items-center justify-between gap-4 border-b bg-background px-6 py-3.5 max-md:px-4 max-md:pt-[max(12px,env(safe-area-inset-top))]">
            <Dialog.Title className="min-w-0 break-words text-base font-semibold tracking-tight">
              {title}
            </Dialog.Title>
            <Button
              ref={closeRef}
              variant="outline"
              size="sm"
              className="h-8 shrink-0 px-3 text-xs max-md:h-11 max-md:text-sm"
              aria-disabled={busy}
              onClick={onClose}
              onKeyDown={(event) => {
                if (
                  event.key === "Tab" &&
                  !confirming &&
                  onFocusEditor(event.shiftKey)
                )
                  event.preventDefault();
              }}
            >
              {t("Close")}
            </Button>
          </header>
          <div
            className={`relative min-h-0 flex-1 max-md:pb-[env(safe-area-inset-bottom)] ${fullscreen ? "overflow-auto overscroll-contain" : ""}`}
          >
            {children}
          </div>
          <Dialog.Root
            open={confirming}
            onOpenChange={(open) => {
              if (!open) onKeep();
            }}
          >
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-[152] bg-black/35 backdrop-blur-[1px]" />
              <Dialog.Content
                className="fixed left-1/2 top-1/2 z-[153] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-lg border bg-background p-6 shadow-xl"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  closeRef.current?.focus();
                }}
              >
                <Dialog.Title className="text-base font-semibold tracking-tight">
                  {t("Discard changes?")}
                </Dialog.Title>
                <Dialog.Description className="text-sm text-muted-foreground">
                  {t("Your unsaved changes will be lost.")}
                </Dialog.Description>
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button size="sm" onClick={onKeep}>
                    {t("Keep editing")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={onDiscard}>
                    {t("Discard")}
                  </Button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
