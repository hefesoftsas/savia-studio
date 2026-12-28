import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function HelpTooltip({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    above: boolean;
  } | null>(null);
  const show = () => {
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(270, window.innerWidth - 32);
    const above = rect.top > window.innerHeight - rect.bottom;
    setPosition({
      left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)),
      top: above ? rect.top - 7 : rect.bottom + 7,
      above,
    });
  };
  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
    };
  }, [position]);
  return (
    <span
      className="help-tooltip"
      onMouseEnter={show}
      onMouseLeave={() => setPosition(null)}
    >
      <button
        ref={anchor}
        type="button"
        aria-label={label}
        aria-describedby={position ? id : undefined}
        onFocus={show}
        onBlur={() => setPosition(null)}
        onClick={show}
      >
        <span aria-hidden="true">?</span>
      </button>
      {position &&
        createPortal(
          <span
            id={id}
            className="help-tooltip__content"
            role="tooltip"
            style={{
              left: position.left,
              top: position.top,
              transform: position.above ? "translateY(-100%)" : undefined,
            }}
          >
            {children}
          </span>,
          anchor.current?.closest(
            "main, header, footer, nav, section[aria-label]",
          ) ?? document.body,
        )}
    </span>
  );
}
