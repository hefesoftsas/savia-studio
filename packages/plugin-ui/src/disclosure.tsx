import "./disclosure.css";
import type { ComponentProps, ReactNode } from "react";

export function WorkbenchDisclosure({
  label,
  children,
  className,
  ...props
}: ComponentProps<"details"> & { label: ReactNode }) {
  return (
    <details
      className={["iw-disclosure", className].filter(Boolean).join(" ")}
      {...props}
    >
      <summary>
        <span>{label}</span>
      </summary>
      <div className="iw-disclosure-content">{children}</div>
    </details>
  );
}

export function WorkbenchDisclosureTrigger({
  className,
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={["iw-disclosure-trigger", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}
