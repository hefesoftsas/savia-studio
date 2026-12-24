import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Monitor, MoveHorizontal, Smartphone, Tablet } from "lucide-react";
import { useMessages } from "@/i18n/core";
import { visualMessages } from "./plugin-visual-messages";

export const previewSizes = [
  { width: 0, label: "fit", Icon: MoveHorizontal },
  { width: 1280, label: "desktop", Icon: Monitor },
  { width: 768, label: "tablet", Icon: Tablet },
  { width: 390, label: "mobile", Icon: Smartphone },
] as const;

export type PreviewWidth = (typeof previewSizes)[number]["width"];

export function PreviewSizePicker({
  width,
  onChange,
  disabled,
}: {
  width: PreviewWidth;
  onChange(width: PreviewWidth): void;
  disabled?: boolean;
}) {
  const t = useMessages(visualMessages);
  return (
    <div role="group" aria-label={t("device")} className="plugin-preview-sizes">
      {previewSizes.map(({ label, width: value, Icon }) => {
        const description = t(label) + (value ? " · " + value + " px" : "");
        return (
          <button
            type="button"
            key={label}
            aria-pressed={width === value}
            aria-label={description}
            title={description}
            disabled={disabled}
            onClick={() => {
              if (width !== value) onChange(value);
            }}
          >
            <Icon aria-hidden="true" />
            {width === value && !!width && <span>{value}</span>}
          </button>
        );
      })}
    </div>
  );
}

// The iframe really lays out at the requested CSS width, including media
// queries. Only the outside surface is scaled when the Studio pane is narrower.
export function PreviewViewport({
  width,
  children,
}: {
  width: PreviewWidth;
  children: ReactNode;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const host = wrapper.current;
    if (!host) return;
    function measure() {
      if (host?.clientWidth) setAvailable(host.clientWidth);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const scale = width && available ? Math.min(1, available / width) : 1;
  return (
    <div ref={wrapper} className="plugin-preview-viewport" data-width={width}>
      <div
        className="plugin-preview-surface"
        style={
          width
            ? {
                width,
                height: 100 / scale + "%",
                transform: "scale(" + scale + ")",
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}
