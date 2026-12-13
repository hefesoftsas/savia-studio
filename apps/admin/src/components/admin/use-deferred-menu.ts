import { useEffect, useState } from "react";

// Warm on intent without replacing the focused trigger. Once mounted, Radix
// owns the trigger, focus restoration and all subsequent open/close events.
export function useDeferredMenu<Menu>(
  loadMenu: () => Promise<Menu>,
  disabled = false,
) {
  const [Menu, setMenu] = useState<Menu>();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!opening || Menu) return;
    if (disabled) {
      setOpening(false);
      return;
    }
    let active = true;
    const cancel = () => {
      active = false;
      setOpening(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") cancel();
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", cancel, true);
    void loadMenu().then(
      (menu) => {
        if (active) setMenu(() => menu);
      },
      () => {
        if (active) {
          setFailed(true);
          setOpening(false);
        }
      },
    );
    return () => {
      active = false;
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", cancel, true);
    };
  }, [opening, Menu, disabled, loadMenu]);

  const warmMenu = () => {
    void loadMenu().catch(() => undefined);
  };
  const open = () => {
    setFailed(false);
    setOpening(true);
  };
  const triggerProps = Menu
    ? undefined
    : {
        "aria-haspopup": "menu" as const,
        "aria-expanded": false,
        "aria-busy": opening,
        onPointerEnter: warmMenu,
        onFocus: warmMenu,
        onPointerDown: (event: React.PointerEvent) => {
          if (event.button === 0 && !event.ctrlKey) {
            event.preventDefault();
            open();
          }
        },
        onClick: (event: React.MouseEvent) => {
          if (event.detail === 0) open();
        },
        onKeyDown: (event: React.KeyboardEvent) => {
          if (["ArrowDown", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            open();
          }
        },
      };
  return { Menu, opening: opening && !Menu, failed, triggerProps };
}
