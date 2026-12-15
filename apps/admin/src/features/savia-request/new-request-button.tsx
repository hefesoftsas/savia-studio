import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { emptyFlow } from "./empty-flow";
import { useSaviaRequestWorkspace } from "./savia-request-provider";
import type { RequestFlow } from "./types";

export function NewRequestDialog({
  folderPath,
  onClose,
  onCreated,
}: {
  folderPath: string;
  onClose(): void;
  onCreated(): void;
}) {
  const { flows, folders, dirty, busy, createAndSelectFlow } =
    useSaviaRequestWorkspace();
  const [draft, setDraft] = useState<RequestFlow>(() => {
    const blank = emptyFlow();
    return { ...blank, name: "", folderPath: folderPath || blank.folderPath };
  });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const paths = new Set([
    ...folders,
    ...flows.map((item) => item.folderPath),
    "Mis requests",
    draft.folderPath,
  ]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nuevo request</DialogTitle>
          <DialogDescription>
            Se creará un flujo independiente con un paso GET. Podrás configurar
            la URL y el método en el editor.
          </DialogDescription>
        </DialogHeader>
        {dirty ? (
          <p role="alert">
            Guarda o descarta los cambios actuales antes de crear otro request.
          </p>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const name = draft.name.trim();
              if (!name || pending || busy || dirty) return;
              setPending(true);
              try {
                const created = await createAndSelectFlow(
                  {
                    ...draft,
                    name,
                    steps: draft.steps.map((step) => ({ ...step, name })),
                  },
                  failed,
                );
                if (created) {
                  onCreated();
                } else setFailed(true);
              } catch {
                setFailed(true);
              } finally {
                setPending(false);
              }
            }}
          >
            <label className="grid gap-1.5 text-sm">
              Nombre del request
              <input
                required
                className="h-9 rounded-md border bg-background px-3"
                value={draft.name}
                disabled={pending}
                placeholder="Consultar municipios"
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              Carpeta
              <select
                className="h-9 w-full min-w-0 rounded-md border bg-background px-2"
                value={draft.folderPath}
                disabled={pending}
                onChange={(event) =>
                  setDraft({ ...draft, folderPath: event.target.value })
                }
              >
                {[...paths].map(
                  (path) =>
                    path && (
                      <option key={path} value={path}>
                        {path}
                      </option>
                    ),
                )}
              </select>
            </label>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                No se pudo confirmar la creación. Vuelve a intentarlo.
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => onClose()}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={busy || pending || !draft.name.trim()}
              >
                {pending ? "Creando…" : "Crear request"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
