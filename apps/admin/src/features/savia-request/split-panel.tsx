import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState, type ReactNode, type CSSProperties } from "react";
export function SplitPanel({
  children,
  collapsible,
  initial = 50,
}: {
  children: [ReactNode, ReactNode];
  initial?: number;
  collapsible?: "secuencia" | "entrada";
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(initial);
  const resize = (value: number) =>
    setWidth(Math.min(70, Math.max(25, Math.round(value))));
  return (
    <div className="@container/panels min-w-0">
      <div
        className={
          collapsed
            ? "grid min-h-0 min-w-0 gap-y-4 @min-[52rem]/panels:grid-cols-[2.75rem_minmax(0,1fr)]"
            : "grid min-h-0 min-w-0 gap-y-4 @min-[52rem]/panels:grid-cols-[minmax(0,var(--left))_2.75rem_minmax(0,1fr)]"
        }
        style={{ "--left": `calc(${width}% - 0.625rem)` } as CSSProperties}
      >
        <div
          className={
            collapsed ? "contents @min-[52rem]/panels:hidden" : "contents"
          }
        >
          {children[0]}
        </div>
        <div className="hidden @min-[52rem]/panels:flex flex-col items-center">
          {collapsible && (
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
              title={(collapsed ? "Mostrar " : "Ocultar ") + collapsible}
              aria-label={(collapsed ? "Mostrar " : "Ocultar ") + collapsible}
              className="grid size-11 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4" />
              ) : (
                <PanelLeftClose className="size-4" />
              )}
            </button>
          )}
          {!collapsed && (
            <div
              role="separator"
              aria-label="Ancho del panel izquierdo"
              aria-orientation="vertical"
              aria-valuenow={width}
              aria-valuemin={25}
              aria-valuemax={70}
              tabIndex={0}
              className="group w-full flex-1 hidden cursor-col-resize touch-none items-center justify-center rounded focus-visible:ring-2 focus-visible:ring-ring @min-[52rem]/panels:flex"
              onDoubleClick={() => setWidth(initial)}
              onKeyDown={(e) => {
                if (e.key === "Home" || e.key === "End" || e.key === "Enter") {
                  e.preventDefault();
                  resize(
                    e.key === "Home" ? 25 : e.key === "End" ? 70 : initial,
                  );
                  return;
                }
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  resize(width + (e.key === "ArrowLeft" ? -3 : 3));
                }
              }}
              onPointerDown={(e) =>
                e.currentTarget.setPointerCapture(e.pointerId)
              }
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const bounds =
                  e.currentTarget.parentElement!.getBoundingClientRect();
                if (bounds.width)
                  resize(((e.clientX - bounds.left) * 100) / bounds.width);
              }}
            >
              <span className="h-12 w-1 rounded-full bg-border group-hover:bg-primary" />
            </div>
          )}
        </div>
        {children[1]}
      </div>
    </div>
  );
}
