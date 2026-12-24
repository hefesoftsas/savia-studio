import { useLayoutEffect, useState, type RefObject } from "react";

/** Reserve room for readable columns and the row's action. */
export function minimumTableWidth(columns: number) {
  return 128 + Math.max(1, columns) * 112;
}

/** Measure the workbench itself, including when the host opens a side pane. */
export function useWorkbenchWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const contentWidth =
        element.clientWidth -
        parseFloat(style.paddingLeft || "0") -
        parseFloat(style.paddingRight || "0");
      if (contentWidth > 0) setWidth(contentWidth);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(([entry]) => {
        if (entry && entry.contentRect.width > 0)
          setWidth(entry.contentRect.width);
      });
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ref]);
  return width;
}
