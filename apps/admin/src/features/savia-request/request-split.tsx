import { useRef, useState, type ReactNode } from "react";
import { GripVertical } from "lucide-react";

export function RequestSplit({
  children,
  enabled,
}: {
  children: [ReactNode, ReactNode];
  enabled: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [percent, setPercent] = useState(58);
  const adjust = (n: number) =>
    setPercent(Math.round(Math.max(40, Math.min(66, n))));
  return (
    <div ref={frame} className="@container">
      <div
        className={
          enabled
            ? "grid min-w-0 gap-y-3 @4xl:grid-cols-[minmax(0,var(--request-width))_1.5rem_minmax(0,1fr)]"
            : ""
        }
        style={{ "--request-width": percent + "%" } as React.CSSProperties}
      >
        {children[0]}
        {enabled && (
          <div
            role="separator"
            aria-orientation="vertical"
            tabIndex={0}
            aria-label="Ancho de la solicitud"
            aria-valuemin={40}
            aria-valuemax={66}
            aria-valuenow={percent}
            className="hidden touch-none cursor-col-resize select-none items-center justify-center text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring @4xl:flex"
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              const box = frame.current?.getBoundingClientRect();
              if (box?.width && e.currentTarget.hasPointerCapture(e.pointerId))
                adjust((100 * (e.clientX - box.left - 12)) / box.width);
            }}
            onDoubleClick={() => adjust(58)}
            onKeyDown={(e) => {
              const target = (
                {
                  ArrowLeft: percent - 2,
                  ArrowRight: percent + 2,
                  Home: 40,
                  End: 66,
                  Enter: 58,
                } as Record<string, number>
              )[e.key];
              if (typeof target === "number") {
                e.preventDefault();
                adjust(target);
              }
            }}
          >
            <div className="relative flex h-full items-center justify-center before:absolute before:h-full before:w-px before:bg-border">
              <GripVertical
                className="sticky top-1/2 z-10 size-5 rounded bg-background"
                aria-hidden
              />
            </div>
          </div>
        )}
        {children[1]}
      </div>
    </div>
  );
}
