import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Trash2,
  Undo2,
} from "lucide-react";
import { useMessages } from "@/i18n/core";
import { visualMessages } from "./plugin-visual-messages";
import type {
  VisualStructureEdit,
  VisualStyle,
  VisualTarget,
} from "./plugin-visual-source";

function ColorField({
  name,
  value,
  onChange,
}: {
  name: "color" | "backgroundColor";
  value?: string;
  onChange(value?: string): void;
}) {
  const t = useMessages(visualMessages);
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  const swatch = value
    ?.replace(/^#(.)(.)(.)(.?)$/, "#$1$1$2$2$3$3")
    .slice(0, 7);
  return (
    <div className="plugin-visual-color">
      <span>{t(name)}</span>
      <span className="plugin-visual-control">
        <input
          type="color"
          aria-label={t(name)}
          value={swatch || (name === "color" ? "#222222" : "#ffffff")}
          onChange={(event) => onChange(event.target.value)}
        />
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={9}
          aria-label={t(name) + " HEX"}
          value={text}
          placeholder={t("automatic")}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            if (!next) onChange();
            else if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(next))
              onChange(next);
          }}
          onBlur={() => setText(value ?? "")}
        />
      </span>
    </div>
  );
}

const dimensions = [
  "fontSize",
  "borderRadius",
  "margin",
  "padding",
  "width",
  "height",
] as const;

export function VisualStyleControls({
  target,
  changes,
  disabled,
  onChange,
}: {
  target: VisualTarget;
  changes: VisualStyle;
  disabled: boolean;
  onChange(style: VisualStyle): void;
}) {
  const t = useMessages(visualMessages);
  const values = { ...target.style, ...changes };
  function update(key: keyof VisualStyle, value?: number | string) {
    const next = { ...changes };
    if (value === undefined || value === target.style?.[key]) delete next[key];
    else Object.assign(next, { [key]: value });
    onChange(next);
  }
  return (
    <details className="plugin-visual-section" open>
      <summary>{t("style")}</summary>
      <fieldset className="plugin-visual-styles" disabled={disabled}>
        {(["color", "backgroundColor"] as const).map((name) => (
          <ColorField
            key={name}
            name={name}
            value={values[name]}
            onChange={(value) => update(name, value)}
          />
        ))}
        {dimensions.map((name) => (
          <label key={name}>
            <span>{t(name)}</span>
            <span className="plugin-visual-control">
              <input
                type="number"
                aria-label={t(name)}
                inputMode="numeric"
                min={name === "fontSize" ? 1 : 0}
                max={name === "width" || name === "height" ? 4096 : 256}
                step="any"
                value={values[name] ?? ""}
                placeholder={t("automatic")}
                onChange={(event) =>
                  update(
                    name,
                    event.target.value === ""
                      ? undefined
                      : event.target.valueAsNumber,
                  )
                }
              />
              <span aria-hidden="true">{t("pixels")}</span>
            </span>
          </label>
        ))}
        {!!Object.keys(changes).length && (
          <button
            type="button"
            className="plugin-visual-reset"
            onClick={() => onChange({})}
          >
            <Undo2 />
            {t("resetStyle")}
          </button>
        )}
      </fieldset>
    </details>
  );
}

export function VisualStructureControls({
  selected,
  visible,
  disabled,
  label,
  onSelect,
  onChange,
}: {
  selected: VisualTarget;
  visible: readonly VisualTarget[];
  disabled: boolean;
  label(item: VisualTarget): string;
  onSelect(item: VisualTarget): void;
  onChange(operation: VisualStructureEdit): void;
}) {
  const t = useMessages(visualMessages);
  const siblings = selected.group
    ? visible.filter((item) => item.group === selected.group)
    : [];
  const index = siblings.indexOf(selected);
  const dragged = useRef<VisualTarget | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (item: VisualTarget, to?: VisualTarget) => {
    if (
      !to ||
      item === to ||
      !siblings.includes(item) ||
      !siblings.includes(to) ||
      disabled
    )
      return;
    onChange({
      kind: "move",
      id: item.id,
      to: to.id,
      position:
        siblings.indexOf(item) < siblings.indexOf(to) ? "after" : "before",
    });
  };
  if (!selected.canDelete && !selected.canDuplicate && !siblings.length)
    return null;
  return (
    <details className="plugin-visual-section" open>
      <summary>{t("structure")}</summary>
      {siblings.length > 1 && (
        <ol className="plugin-visual-order" aria-label={t("reorder")}>
          {siblings.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                disabled={disabled}
                draggable={!disabled}
                aria-pressed={item === selected}
                title={t("reorder")}
                data-over={over === item.id}
                onClick={() => onSelect(item)}
                onDragStart={(event) => {
                  dragged.current = item;
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", item.id);
                }}
                onDragOver={(event) => {
                  if (!dragged.current || dragged.current === item) return;
                  event.preventDefault();
                  setOver(item.id);
                }}
                onDragLeave={() => setOver(null)}
                onDragEnd={() => {
                  dragged.current = null;
                  setOver(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const from = dragged.current;
                  dragged.current = null;
                  setOver(null);
                  if (from) move(from, item);
                }}
              >
                <GripVertical />
                <span>{label(item)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="plugin-visual-structure">
        {siblings.length > 1 && (
          <>
            <button
              type="button"
              aria-label={t("moveUp")}
              title={t("moveUp")}
              disabled={disabled || index <= 0}
              onClick={() => move(selected, siblings[index - 1])}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              aria-label={t("moveDown")}
              title={t("moveDown")}
              disabled={disabled || index >= siblings.length - 1}
              onClick={() => move(selected, siblings[index + 1])}
            >
              <ArrowDown />
            </button>
          </>
        )}
        {selected.canDuplicate && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ kind: "duplicate", id: selected.id })}
          >
            <Copy />
            {t("duplicate")}
          </button>
        )}
        {selected.canDelete && (
          <button
            type="button"
            disabled={disabled}
            aria-label={t("remove")}
            title={t("remove")}
            onClick={() => onChange({ kind: "delete", id: selected.id })}
          >
            <Trash2 />
          </button>
        )}
      </div>
    </details>
  );
}
