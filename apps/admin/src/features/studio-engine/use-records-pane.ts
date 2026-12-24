import { useLayoutEffect, useRef, useState } from "react";

type RecordsPane = "compact" | "labeled" | "wide";

// The record panel can be narrow even in a large browser window.
export function recordsPaneSize(width: number): RecordsPane {
  if (width <= 0) return "wide";
  if (width <= 640) return "compact";
  if (width <= 1088) return "labeled";
  return "wide";
}

export function useRecordsPane() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<RecordsPane>("wide");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () =>
      setSize(recordsPaneSize(element.getBoundingClientRect().width));
    update();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(update);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return { ref, size };
}
