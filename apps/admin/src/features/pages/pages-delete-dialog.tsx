import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { pagesSidebarMessages } from "./pages-sidebar-messages";

export function PagesDeleteDialog({
  open,
  title,
  deleting,
  error,
  onClose,
  onDelete,
  onCloseAutoFocus,
}: {
  open: boolean;
  title: string;
  deleting: boolean;
  error: boolean;
  onClose(): void;
  onDelete(): void;
  onCloseAutoFocus(): void;
}) {
  const t = useMessages(pagesSidebarMessages);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseAutoFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("Delete")}</DialogTitle>
          <DialogDescription>
            {title}: {t("Delete hint")}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert">{t("Unavailable")}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={deleting} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={deleting} onClick={onDelete}>
            {t("Delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
