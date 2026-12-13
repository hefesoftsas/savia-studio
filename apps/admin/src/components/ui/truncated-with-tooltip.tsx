import { useCallback, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SidebarTooltip } from "./sidebar-tooltip";
export function TruncatedWithTooltip({
  children,
  className,
  side = "top",
}: {
  children: string;
  className?: string;
  side?: "top" | "right" | "bottom" | "left";
}) {
  const observer = useRef<ResizeObserver | null>(null);
  const [truncated, setTruncated] = useState(false);

  // The trigger may be reparented as its controls finish loading.
  const observe = useCallback(
    (node: HTMLSpanElement | null) => {
      observer.current?.disconnect();
      if (!node) return;
      const update = () => setTruncated(node.scrollWidth > node.clientWidth);
      update();
      observer.current = new ResizeObserver(update);
      observer.current.observe(node);
    },
    [children],
  );

  const label = (
    <span ref={observe} className={cn("block min-w-0 truncate", className)}>
      {children}
    </span>
  );

  if (!truncated) return label;

  return (
    <SidebarTooltip trigger={label} side={side}>
      {children}
    </SidebarTooltip>
  );
}
