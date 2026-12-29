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
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const host = wrapper.current;
    if (!host) return;
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      setAvailable((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    };
    measure();
    // A split pane can resize repeatedly during ResizeObserver delivery.
    // Keep the nested document at its last measured size until the next frame.
    // Otherwise browsers report a resize loop as a plugin runtime error.
    const observer = new ResizeObserver(() => {
      if (frame === undefined) frame = requestAnimationFrame(measure);
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);
  const scale =
    width && available.width ? Math.min(1, available.width / width) : 1;
  return (
    <div ref={wrapper} className="plugin-preview-viewport" data-width={width}>
      <div
        className="plugin-preview-surface"
        style={
          available.width
            ? {
                width: width || available.width,
                height: available.height / scale,
                transform: scale === 1 ? undefined : "scale(" + scale + ")",
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}
