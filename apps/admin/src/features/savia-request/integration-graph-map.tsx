import {
  GitBranch,
  PlugZap,
  GripVertical,
  Minus,
  Plus,
  Maximize,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { GraphNode } from "./integration-graph-model";
import { ActionTip, RequestHelp } from "./request-help";

export type Point = { x: number; y: number };
const cardWidth = 220;
const cardHeight = 82;

const initialPoint = (index: number): Point => ({
  x: 38 + Math.floor(index / 3) * 290,
  y: 28 + (index % 3) * 134,
});

// Assign one row per dependency level, keeping siblings in definition order.
export function arrangeGraph(nodes: GraphNode[]) {
  const levels = new Map(nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const node of nodes) {
      for (const target of [
        node.next,
        node.kind === "condition" ? node.otherwise : undefined,
      ]) {
        if (!target || !levels.has(target)) continue;
        const depth = levels.get(node.id)! + 1;
        if (depth > levels.get(target)!) {
          levels.set(target, depth);
          changed = true;
        }
      }
    }
    if (!changed) break;
    if (i === nodes.length - 1)
      return Object.fromEntries(nodes.map((n, i) => [n.id, initialPoint(i)]));
  }
  const rows = new Map<number, number>();
  return Object.fromEntries(
    nodes.map((n) => {
      const row = levels.get(n.id)!;
      const col = rows.get(row) ?? 0;
      rows.set(row, col + 1);
      return [n.id, { x: 38 + col * 290, y: 28 + row * 134 }];
    }),
  );
}

export function IntegrationGraphMap({
  nodes,
  initialPositions = {},
  onPositions,
  onLayoutChange,
  expanded,
  onJump,
  dragEnabled,
  selectedNodeId,
}: {
  nodes: GraphNode[];
  initialPositions?: Record<string, Point>;
  onPositions?: (positions: Record<string, Point>) => void;
  onLayoutChange?: () => void;
  expanded?: boolean;
  onJump(index: number): void;
  dragEnabled: boolean;
  selectedNodeId: string;
}) {
  const id = `route-arrow-${useId().replace(/:/g, "")}`;
  const viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [points, setPoints] = useState<Record<string, Point>>(initialPositions);
  useEffect(() => {
    onPositions?.(points);
  }, [points, onPositions]);
  const [drag, setDrag] = useState<{
    id: string;
    x: number;
    y: number;
    origin: Point;
  } | null>(null);
  const [previous, setPrevious] = useState<Record<string, Point> | null>(null);
  const [mapMessage, setMapMessage] = useState("");
  const worldWidth = Math.max(
    720,
    Math.ceil(nodes.length / 3) * 290 + 50,
    ...Object.values(points).map((p) => Math.min(15000, p.x + cardWidth)),
  );
  const height = Math.max(
    expanded ? 640 : 430,
    ...Object.values(points).map((point) => point.y + cardHeight),
  );
  const positions = Object.fromEntries(
    nodes.map((node, index) => [
      node.id,
      points[node.id] ?? initialPoint(index),
    ]),
  );

  useEffect(() => {
    setPoints((current) =>
      Object.fromEntries(
        nodes.map((node, index) => [
          node.id,
          current[node.id]
            ? {
                ...current[node.id],
                x: Math.min(current[node.id]!.x, worldWidth - cardWidth),
                y: Math.min(current[node.id]!.y, height - cardHeight),
              }
            : initialPoint(index),
        ]),
      ),
    );
  }, [nodes, worldWidth, height]);

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      onLayoutChange?.();
      setPoints((current) => ({
        ...current,
        [drag.id]: {
          x: Math.max(
            0,
            Math.min(
              worldWidth - cardWidth,
              drag.origin.x + (event.clientX - drag.x) / zoom,
            ),
          ),
          y: Math.min(
            height - cardHeight,
            Math.max(0, drag.origin.y + (event.clientY - drag.y) / zoom),
          ),
        },
      }));
    };
    const stop = () => {
      setMapMessage("Posición de la tarjeta actualizada.");
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("pointerup", stop, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("pointerup", stop);
    };
  }, [drag, zoom, height, worldWidth, onLayoutChange]);

  const target = (edge?: string) =>
    edge ? nodes.findIndex((node) => node.id === edge) : -1;
  const connector = (
    from: GraphNode,
    edge: string | undefined,
    branch: number,
  ) => {
    const toIndex = target(edge);
    if (toIndex < 0) return null;
    const source = positions[from.id]!;
    const destination = positions[nodes[toIndex]!.id]!;
    const x1 =
      source.x +
      cardWidth * (from.kind === "request" ? 0.5 : branch ? 0.75 : 0.25);
    const y1 = source.y + cardHeight;
    const x2 = destination.x + cardWidth / 2;
    const y2 = destination.y;
    const bend = (y1 + y2) / 2;
    const side = Math.min(
      worldWidth - 4,
      Math.max(source.x, destination.x) + cardWidth + 18 + branch * 14,
    );
    const path =
      y2 > y1
        ? `M${x1} ${y1} C${x1} ${bend}, ${x2} ${bend}, ${x2} ${y2}`
        : `M${x1} ${y1} v10 H${side} V${y2 - 10} H${x2} V${y2}`;
    return (
      <path
        key={`${from.id}-${branch}`}
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray={branch ? "6 4" : undefined}
        markerEnd={`url(#${id})`}
        className={
          branch ? "text-amber-600 dark:text-amber-400" : "text-primary"
        }
      />
    );
  };

  function zoomBy(delta: number) {
    setZoom((current) =>
      Math.max(0.55, Math.min(1.5, Math.round((current + delta) * 100) / 100)),
    );
  }

  return (
    <section aria-label="Mapa de rutas" className="mt-2 min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-2 sm:p-3">
        <div className="flex items-center gap-2">
          <h4 className="font-semibold">Mapa de rutas</h4>
          <RequestHelp
            label="Ayuda del mapa"
            children="Arrastra una tarjeta para moverla. Usa el control de agarre para conectarla a una salida o cambiar el orden. También puedes elegir los destinos en las propiedades del paso. Usa Mayús y las flechas para mover la tarjeta seleccionada."
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {dragEnabled && nodes.length > 1 && (
            <>
              <button
                type="button"
                className="min-h-9 rounded border bg-background px-3 py-1.5 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={!dragEnabled}
                onClick={() => {
                  setPrevious(positions);
                  setPoints(arrangeGraph(nodes));
                  onLayoutChange?.();
                  viewport.current?.scrollTo?.(0, 0);
                  setMapMessage("Se ordenaron las rutas.");
                }}
              >
                Ordenar rutas
              </button>
              {previous && (
                <button
                  type="button"
                  className="min-h-9 rounded px-2 text-xs underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={!dragEnabled}
                  onClick={() => {
                    setPoints(previous);
                    setPrevious(null);
                    setMapMessage("Se restauró el orden anterior.");
                  }}
                >
                  Deshacer orden
                </button>
              )}
            </>
          )}
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Zoom del mapa"
          >
            {" "}
            <ActionTip label="Alejar mapa">
              <button
                type="button"
                className="size-9 rounded border bg-background p-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                aria-label="Alejar mapa"
                disabled={zoom <= 0.55}
                onClick={() => zoomBy(-0.1)}
              >
                <Minus className="size-4" aria-hidden />
              </button>
            </ActionTip>
            <span
              className="min-w-12 text-center text-xs tabular-nums"
              aria-live="polite"
            >
              {Math.round(zoom * 100)}%
            </span>
            <ActionTip label="Acercar mapa">
              <button
                type="button"
                className="size-9 rounded border bg-background p-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                aria-label="Acercar mapa"
                disabled={zoom >= 1.5}
                onClick={() => zoomBy(0.1)}
              >
                <Plus className="size-4" aria-hidden />
              </button>
            </ActionTip>
            <ActionTip label="Restablecer zoom">
              <button
                type="button"
                className="size-9 rounded border bg-background p-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                aria-label="Restablecer zoom"
                disabled={zoom === 1}
                onClick={() => setZoom(1)}
              >
                <Maximize className="size-4" aria-hidden />
              </button>
            </ActionTip>
          </div>
        </div>
      </div>
      {mapMessage && (
        <p role="status" className="sr-only">
          {mapMessage}
        </p>
      )}
      <div
        ref={viewport}
        role="region"
        tabIndex={0}
        className="relative min-h-[16rem] overflow-auto rounded-lg border bg-muted/25 shadow-inner focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{
          maxHeight: expanded
            ? "clamp(16rem,calc(100dvh - 26rem),40rem)"
            : "30rem",
        }}
        aria-label="Lienzo del workflow"
        aria-description="Desplázate para recorrer el mapa."
      >
        <div
          className="relative"
          style={{ width: worldWidth * zoom, height: height * zoom }}
        >
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{
              width: worldWidth,
              height,
              transform: `scale(${zoom})`,
              backgroundImage:
                "radial-gradient(color-mix(in srgb, var(--muted-foreground) 18%, transparent) 1px, transparent 1px)",
              backgroundSize: "20px 20px",
            }}
          >
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              viewBox={`0 0 ${worldWidth} ${height}`}
            >
              <defs>
                <marker
                  id={id}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0 0L8 4L0 8Z" fill="var(--primary)" />
                </marker>
              </defs>
              {nodes.flatMap((node) =>
                node.kind === "condition"
                  ? [
                      connector(node, node.next, 0),
                      connector(node, node.otherwise, 1),
                    ]
                  : [connector(node, node.next, 0)],
              )}
            </svg>
            {nodes.map((node, index) => {
              const point = positions[node.id]!;
              const Icon = node.kind === "condition" ? GitBranch : PlugZap;
              return (
                <div
                  key={node.id}
                  className="absolute"
                  style={{ left: point.x, top: point.y, width: cardWidth }}
                >
                  <MapStep
                    id={node.id}
                    index={index}
                    label={node.label}
                    onJump={onJump}
                    enabled={dragEnabled}
                    selected={selectedNodeId === node.id}
                  >
                    <button
                      type="button"
                      aria-label={`Ir al paso ${index + 1} · ${node.label}`}
                      onClick={() => onJump(index)}
                      onKeyDown={(event) => {
                        if (
                          !dragEnabled ||
                          !event.shiftKey ||
                          ![
                            "ArrowUp",
                            "ArrowDown",
                            "ArrowLeft",
                            "ArrowRight",
                          ].includes(event.key)
                        )
                          return;
                        event.preventDefault();
                        onLayoutChange?.();
                        setPoints((current) => ({
                          ...current,
                          [node.id]: {
                            x: Math.max(
                              0,
                              Math.min(
                                worldWidth - cardWidth,
                                point.x +
                                  (event.key === "ArrowLeft"
                                    ? -16
                                    : event.key === "ArrowRight"
                                      ? 16
                                      : 0),
                              ),
                            ),
                            y: Math.max(
                              0,
                              Math.min(
                                height - cardHeight,
                                point.y +
                                  (event.key === "ArrowUp"
                                    ? -16
                                    : event.key === "ArrowDown"
                                      ? 16
                                      : 0),
                              ),
                            ),
                          },
                        }));
                      }}
                      onPointerDown={(event) => {
                        if (!dragEnabled || event.button !== 0) return;
                        setDrag({
                          id: node.id,
                          x: event.clientX,
                          y: event.clientY,
                          origin: point,
                        });
                      }}
                      className="flex touch-none w-full cursor-grab items-center gap-2 pl-3 pr-8 py-3 text-left active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      title="Arrastra para mover esta tarjeta"
                    >
                      <Icon
                        className="size-4 shrink-0 text-primary"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {index + 1}. {node.label}
                      </span>
                    </button>
                    <div className="flex gap-1 border-t px-2 py-1.5">
                      <RouteDropTarget
                        id={`route:${node.id}:next`}
                        current={`${node.kind === "condition" ? "Sí" : "Siguiente"} → ${target(node.next) < 0 ? "Fin" : `Paso ${target(node.next) + 1}`}`}
                        enabled={dragEnabled}
                      />
                      {node.kind === "condition" && (
                        <RouteDropTarget
                          id={`route:${node.id}:otherwise`}
                          current={`No → ${target(node.otherwise) < 0 ? "Fin" : `Paso ${target(node.otherwise) + 1}`}`}
                          enabled={dragEnabled}
                        />
                      )}
                    </div>
                  </MapStep>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <MiniMap
        nodes={nodes}
        positions={positions}
        width={worldWidth}
        height={height}
        onNavigate={(x, y) =>
          viewport.current?.scrollTo({
            left: Math.max(0, x * zoom - viewport.current.clientWidth / 2),
            top: Math.max(0, y * zoom - viewport.current.clientHeight / 2),
            behavior: "smooth",
          })
        }
      />
    </section>
  );
}

function MiniMap({
  nodes,
  positions,
  width,
  height,
  onNavigate,
}: {
  nodes: GraphNode[];
  positions: Record<string, Point>;
  width: number;
  height: number;
  onNavigate(x: number, y: number): void;
}) {
  return (
    <div
      role="region"
      className="mt-2 overflow-hidden rounded-md border bg-background p-2"
      aria-label="Minimapa"
    >
      <p className="mb-1 text-xs font-medium text-muted-foreground">Minimapa</p>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Vista general del lienzo. Haz clic para centrar el mapa"
        onClick={(event) => {
          const screenTransform = event.currentTarget.getScreenCTM();
          if (!screenTransform) return;
          const at = screenTransform.inverse().transformPoint({
            x: event.clientX,
            y: event.clientY,
          });
          onNavigate(at.x, at.y);
        }}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onNavigate(width / 2, height / 2);
          }
        }}
        className="h-16 w-full cursor-crosshair"
      >
        {nodes.flatMap((node) =>
          [node.next, ...(node.kind === "condition" ? [node.otherwise] : [])]
            .filter((target): target is string => !!target)
            .map((target) => {
              const from = positions[node.id]!;
              const to = positions[target];
              if (!to) return null;
              return (
                <line
                  key={`${node.id}-${target}`}
                  x1={from.x + cardWidth / 2}
                  y1={from.y + cardHeight}
                  x2={to.x + cardWidth / 2}
                  y2={to.y}
                  stroke="var(--muted-foreground)"
                  strokeWidth="3"
                />
              );
            }),
        )}
        {nodes.map((node) => (
          <rect
            key={node.id}
            x={positions[node.id]!.x}
            y={positions[node.id]!.y}
            width={cardWidth}
            height={cardHeight}
            rx="8"
            fill="var(--card)"
            stroke="var(--primary)"
            strokeWidth="3"
          />
        ))}
      </svg>
    </div>
  );
}

function RouteDropTarget({
  id,
  current,
  enabled,
}: {
  id: string;
  current: string;
  enabled: boolean;
}) {
  const { isOver, setNodeRef } = useDroppable({ id, disabled: !enabled });
  return (
    <span
      ref={setNodeRef}
      data-route={id}
      className={`flex min-h-9 flex-1 items-center justify-center rounded border border-dashed px-1 py-1 text-center text-xs ${isOver ? "border-primary bg-primary/10 text-primary" : "border-muted-foreground/40 text-muted-foreground"} ${enabled ? "" : "opacity-60"}`}
      aria-disabled={!enabled}
      data-active={isOver ? "true" : undefined}
    >
      {current}
    </span>
  );
}

function MapStep({
  id,
  index,
  label,
  enabled,
  onJump,
  selected,
  children,
}: {
  id: string;
  index: number;
  label: string;
  enabled: boolean;
  onJump: (index: number) => void;
  selected: boolean;
  children: React.ReactNode;
}) {
  const drag = useDraggable({ id: `map:${id}`, disabled: !enabled });
  const drop = useDroppable({ id: `map:${id}`, disabled: !enabled });
  return (
    <div
      ref={drop.setNodeRef}
      className={`relative overflow-hidden rounded-lg border bg-card text-card-foreground shadow-md ${drop.isOver ? "border-primary ring-2 ring-primary/30" : selected ? "border-primary ring-1 ring-primary/30" : "border-border"}`}
    >
      {children}
      {enabled && (
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.attributes}
          {...drag.listeners}
          aria-label={`Mover paso ${index + 1} en el mapa`}
          className="touch-none absolute right-1 top-1 rounded bg-background/90 p-1 text-muted-foreground shadow hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
