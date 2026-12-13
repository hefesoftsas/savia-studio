import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
} from "react";
import { Slot } from "@radix-ui/react-slot";
import type { TooltipContent } from "./tooltip";

type TooltipModule = typeof import("./tooltip");
let loaded: TooltipModule | undefined;

// Expanded navigation needs no positioning engine. Keep the original control
// usable even if the optional label cannot be downloaded.
export function SidebarTooltip({
  trigger,
  ...props
}: ComponentProps<typeof TooltipContent> & { trigger: ReactElement }) {
  const fallback = useRef<HTMLElement>(null);
  const [controls, setControls] = useState(() => loaded);
  useEffect(() => {
    if (controls) return;
    let active = true;
    const node = fallback.current;
    const mount = () => {
      if (active) setControls(loaded);
    };
    void import("./tooltip").then(
      (module) => {
        loaded = module;
        if (!active) return;
        // Do not replace a keyboard user's focused button during the import.
        if (node && node.contains(document.activeElement))
          node.addEventListener("blur", mount, { once: true, capture: true });
        else mount();
      },
      () => undefined,
    );
    return () => {
      active = false;
      node?.removeEventListener("blur", mount, true);
    };
  }, [controls]);
  if (!controls)
    return (
      <Slot
        ref={fallback}
        title={typeof props.children === "string" ? props.children : undefined}
      >
        {trigger}
      </Slot>
    );
  const { Tooltip, TooltipContent, TooltipTrigger } = controls;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent {...props} />
    </Tooltip>
  );
}
