import { ActionTip } from "./request-help";
import { useEffect, useState } from "react";
import { Star, X, Rows3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaviaRequestApi } from "./savia-request-api";
import type { FlowSummary } from "./types";

export function FlowTabs({
  api,
  compact,
  setCompact,
  flow,
  flows,
  stepIndex,
  working,
  select,
  onClose,
}: {
  api: SaviaRequestApi;
  compact: boolean;
  setCompact: (value: boolean) => void;
  flow: FlowSummary;
  flows: FlowSummary[];
  stepIndex: number;
  working: boolean;
  onClose(id: string): void;
  select(id: string, index?: number): Promise<void>;
}) {
  const [tabs, setTabs] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  useEffect(() => {
    setTabs((current) => ({ ...current, [flow.id]: stepIndex }));
    setRecent((current) =>
      [flow.id, ...current.filter((id) => id !== flow.id)].slice(0, 10),
    );
  }, [flow.id, stepIndex]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void api
      .readPrivate<{
        tabs: Record<string, number>;
        favorites: string[];
        recent: string[];
        compact: boolean;
      }>("preferences")
      .then((data) => {
        if (!active) return;
        if (
          data &&
          Array.isArray(data.favorites) &&
          Array.isArray(data.recent) &&
          data.tabs
        ) {
          setTabs((current) => ({ ...data.tabs, ...current }));
          setFavorites((current) => [
            ...new Set([...current, ...data.favorites]),
          ]);
          setRecent((current) =>
            [...new Set([...current, ...data.recent])].slice(0, 10),
          );
          setCompact(Boolean(data.compact));
        }
        setReady(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, setCompact]);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      void api
        .writePrivate("preferences", { tabs, favorites, recent, compact })
        .then(
          () => setFailed(false),
          () => setFailed(true),
        );
    }, 250);
    return () => clearTimeout(timer);
  }, [api, ready, tabs, favorites, recent, compact]);
  const names = new Map(flows.map((item) => [item.id, item.name]));
  const visible = Object.keys(tabs).filter((id) => names.has(id));
  const starred = favorites.includes(flow.id);
  return (
    <nav
      aria-label="Flows abiertos"
      className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-1 py-1"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto min-w-16">
        {visible.map((id, index) => (
          <div
            key={id}
            className={`flex shrink-0 items-center rounded-md ${id === flow.id ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
          >
            <Button
              size="sm"
              variant="ghost"
              disabled={working}
              type="button"
              data-request-tab=""
              title={names.get(id)}
              onKeyDown={(event) => {
                if (event.altKey || event.metaKey || event.ctrlKey) return;
                const offset =
                  event.key === "ArrowLeft"
                    ? -1
                    : event.key === "ArrowRight"
                      ? 1
                      : 0;
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? visible.length - 1
                      : offset
                        ? (index + offset + visible.length) % visible.length
                        : -1;
                if (next < 0) return;
                event.preventDefault();
                event.currentTarget
                  .closest("nav")
                  ?.querySelectorAll<HTMLButtonElement>("[data-request-tab]")
                  [next]?.focus();
              }}
              aria-current={id === flow.id ? "page" : undefined}
              aria-label={`Abrir pestaña ${names.get(id)}`}
              onClick={() => void select(id, tabs[id])}
            >
              <span className="max-w-28 truncate sm:max-w-40">
                {names.get(id)}
              </span>
            </Button>
            {flow.id !== id && (
              <ActionTip label={"Cerrar pestaña"}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 pointer-coarse:size-11"
                  aria-label={`Cerrar pestaña ${names.get(id)}`}
                  onClick={() => {
                    onClose(id);
                    setTabs((current) => {
                      const next = { ...current };
                      delete next[id];
                      return next;
                    });
                  }}
                >
                  <X />
                </Button>
              </ActionTip>
            )}
          </div>
        ))}
      </div>
      <ActionTip label={starred ? "Quitar de favoritos" : "Añadir a favoritos"}>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="pointer-coarse:size-11"
          aria-pressed={starred}
          aria-label="Marcar como favorito"
          onClick={() =>
            setFavorites(
              starred
                ? favorites.filter((id) => id !== flow.id)
                : [...favorites, flow.id],
            )
          }
        >
          <Star className={starred ? "fill-amber-400 text-amber-600" : ""} />
        </Button>
      </ActionTip>
      <ActionTip label={compact ? "Ampliar vista" : "Compactar vista"}>
        <Button
          size="sm"
          variant="ghost"
          type="button"
          className="aria-pressed:bg-accent pointer-coarse:min-h-11"
          aria-pressed={compact}
          onClick={() => setCompact(!compact)}
        >
          <Rows3 className="sm:hidden" aria-hidden />
          <span className="max-sm:sr-only">Compacto</span>
        </Button>
      </ActionTip>
      {failed && (
        <span role="status" className="text-xs">
          Preferencias solo en esta sesión
        </span>
      )}
      <select
        className="h-8 max-w-40 rounded-md border bg-background px-2 text-xs"
        disabled={working}
        aria-label="Favoritos y recientes"
        value=""
        onChange={(e) => void select(e.target.value, tabs[e.target.value])}
      >
        <option value="">Acceso rápido</option>
        {(
          [
            ["Favoritos", favorites],
            ["Recientes", recent],
          ] as const
        ).map(([label, ids]) => (
          <optgroup key={label} label={label}>
            {ids
              .filter((id) => names.has(id) && id !== flow.id)
              .map((id) => (
                <option key={id} value={id}>
                  {names.get(id)}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </nav>
  );
}
