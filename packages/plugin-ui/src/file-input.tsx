import { useId, useState, type ComponentProps } from "react";
import { useWorkbenchMessages } from "./localization";
import "./file-input.css";

export function WorkbenchFileInput({
  className,
  label,
  onChange,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  const t = useWorkbenchMessages();
  const labelId = useId();
  const [selection, setSelection] = useState("");

  return (
    <label className="savia-plugin-file-field">
      <span id={labelId}>{label}</span>
      <span className="savia-plugin-file">
        <input
          aria-labelledby={labelId}
          {...props}
          type="file"
          className={["savia-plugin-file-native", className]
            .filter(Boolean)
            .join(" ")}
          onChange={(event) => {
            const input = event.currentTarget;
            onChange?.(event);
            setSelection(
              Array.from(input.files ?? [], (file) => file.name).join(", "),
            );
          }}
        />
        <span className="savia-plugin-file-action" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            focusable="false"
          >
            <path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7L9.6 17.8a2 2 0 0 1-2.8-2.8l9.2-9.2" />
          </svg>
          {t(props.multiple ? "Seleccionar archivos" : "Seleccionar archivo")}
        </span>
        <span className="savia-plugin-file-name" aria-hidden="true">
          {selection || t("Ningún archivo seleccionado")}
        </span>
      </span>
    </label>
  );
}
