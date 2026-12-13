import { useLayoutEffect, useRef, useState } from "react";

// Keep editors mounted so expanding the workspace does not reset unsaved text or selection.
export function useWorkspaceFocus(enabled: boolean) {
  const root = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) setExpanded(false);
    const main = root.current;
    if (!main || !enabled || !expanded) return;
    const siblings: HTMLElement[] = [];
    for (
      let node: HTMLElement | null = main;
      node?.parentElement && node !== document.body;
      node = node.parentElement
    ) {
      for (const other of Array.from(node.parentElement.children)) {
        if (
          other !== node &&
          other instanceof HTMLElement &&
          !other.inert &&
          !other.matches("script,style,link,[aria-live]")
        ) {
          siblings.push(other);
          other.inert = true;
        }
      }
    }
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const close = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="listbox"]',
        )
      ) {
        setExpanded(false);
        toggle.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", close);
    return () => {
      siblings.forEach((node) => {
        node.inert = false;
      });
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", close);
    };
  }, [enabled, expanded]);
  return { root, toggle, expanded, setExpanded };
}
