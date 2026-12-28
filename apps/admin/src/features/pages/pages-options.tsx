import { useId, useLayoutEffect, useRef, useState } from "react";
import { Download, MoreHorizontal, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { pagesHomeMessages } from "./home-messages";

export function PagesOptions({
  disabled,
  onExport,
  onImport,
}: {
  disabled: boolean;
  onExport: () => void;
  onImport: () => void;
}) {
  const t = useMessages(pagesHomeMessages);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const handledPointer = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<0 | 1 | null>(null);
  const open = start !== null && !disabled;
  const items = [
    { label: t("Export all my pages"), icon: Download, action: onExport },
    { label: t("Import pages"), icon: Upload, action: onImport },
  ];

  useLayoutEffect(() => {
    if (disabled) setStart(null);
    const panel = menu.current;
    if (!panel || start === null) return;
    // The action group can wrap to the left on narrow screens.
    const bounds = panel.getBoundingClientRect();
    if (bounds.left < 8) panel.style.right = `${bounds.left - 8}px`;
    if (bounds.bottom > window.innerHeight && bounds.top > bounds.height + 56) {
      panel.style.top = "auto";
      panel.style.bottom = "calc(100% + 4px)";
    }
    panel.querySelectorAll("button")[start]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!panel.parentElement?.contains(event.target as Node)) setStart(null);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [disabled, start]);

  function close() {
    setStart(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function toggle() {
    if (open) close();
    else setStart(0);
  }

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setStart(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Tab" && open) {
          // Let the native tab order continue from the trigger in either direction.
          close();
          return;
        }
        const buttons = menu.current?.querySelectorAll("button");
        let index = -1;
        if (event.key === "Home" || event.key === "ArrowDown")
          index =
            buttons?.[0] === event.target && event.key === "ArrowDown" ? 1 : 0;
        else if (event.key === "End" || event.key === "ArrowUp")
          index =
            buttons?.[1] === event.target && event.key === "ArrowUp" ? 0 : 1;
        else if (open && event.key.length === 1 && event.key !== " ")
          index = items.findIndex(({ label }) =>
            label.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
          );
        if (index < 0) return;
        event.preventDefault();
        if (buttons) buttons[index]?.focus();
        else setStart(index === 1 ? 1 : 0);
      }}
    >
      <Button
        ref={trigger}
        variant="outline"
        size="icon"
        className="max-md:w-full"
        aria-label={t("Pages options")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onPointerDown={(event) => {
          // Wait for a completed tap on touch screens so scrolling past
          // the trigger never opens the menu.
          handledPointer.current = event.pointerType !== "touch";
          if (!handledPointer.current || event.button !== 0 || event.ctrlKey)
            return;
          event.preventDefault();
          toggle();
        }}
        onClick={(event) => {
          if (event.detail === 0 || !handledPointer.current) toggle();
          handledPointer.current = false;
        }}
      >
        <MoreHorizontal size={16} />
        <span className="md:hidden">{t("More")}</span>
      </Button>
      {open && (
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={t("Pages options")}
          className="absolute right-0 top-[calc(100%+4px)] z-50 w-max max-w-[calc(100vw-16px)] animate-none! rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {items.map(({ label, icon: Icon, action }) => (
            <button
              type="button"
              role="menuitem"
              key={label}
              tabIndex={-1}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden hover:bg-accent focus:bg-accent focus:text-accent-foreground max-sm:min-h-11"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                close();
                action();
              }}
            >
              <Icon size={16} className="shrink-0 text-muted-foreground" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
