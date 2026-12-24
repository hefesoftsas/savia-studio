import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { RecordContextProvider } from "ra-core";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import { CRM_INTEGRATION_COLUMN_KEY } from "@savia/studio-shared/record-table-columns";
import { useMessages, type MessageCatalog } from "@/i18n/core";

const messages = {
  "More fields": ["Más campos", "More fields", "Mais campos"],
  Actions: ["Acciones", "Actions", "Ações"],
  "Select %{name}": [
    "Seleccionar %{name}",
    "Select %{name}",
    "Selecionar %{name}",
  ],
  "Open %{name}": ["Abrir %{name}", "Open %{name}", "Abrir %{name}"],
  "Sort records": ["Ordenar registros", "Sort records", "Ordenar registros"],
  "Change sort direction": [
    "Cambiar orden",
    "Change sort direction",
    "Alterar ordem",
  ],
  Ascending: ["Ascendente", "Ascending", "Crescente"],
  Descending: ["Descendente", "Descending", "Decrescente"],
} satisfies MessageCatalog;

function RecordDisclosure({
  label,
  children,
}: {
  label: string;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mobile-record-disclosure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{label}</summary>
      {open && children()}
    </details>
  );
}

/** A touch-friendly projection of the same fields and actions as the table. */
export function MobileRecordList({
  records,
  columns,
  primaryColumn,
  columnLabel,
  recordTitle,
  renderValue,
  renderActions,
  onOpen,
  selectable,
  selectedIds,
  onToggleItem,
  sort,
  onSort,
  sortable,
}: {
  records: StudioRecord[];
  columns: string[];
  primaryColumn?: string;
  columnLabel: (key: string) => string;
  recordTitle: (record: StudioRecord) => string;
  renderValue: (record: StudioRecord, key: string) => ReactNode;
  renderActions?: (record: StudioRecord) => ReactNode;
  onOpen?: (record: StudioRecord) => void;
  selectable: boolean;
  selectedIds: readonly (string | number)[];
  onToggleItem: (id: string) => void;
  sort: { field: string; order: "ASC" | "DESC" };
  onSort: (sort: { field: string; order: "ASC" | "DESC" }) => void;
  sortable: boolean;
}) {
  const t = useMessages(messages);
  const fields = columns.filter((key) => key !== primaryColumn);
  const visible = fields.slice(0, 3);
  const remaining = fields.slice(3);
  const sortFields = columns.filter(
    (key) => key !== CRM_INTEGRATION_COLUMN_KEY,
  );
  return (
    <div className="mobile-record-list">
      {sortable && sortFields.length > 0 && (
        <details className="mobile-record-sort">
          <summary>{t("Sort records")}</summary>
          <select
            aria-label={t("Sort records")}
            value={sort.field}
            onChange={(event) => onSort({ ...sort, field: event.target.value })}
          >
            {!sortFields.includes(sort.field) && (
              <option value={sort.field}>{columnLabel(sort.field)}</option>
            )}
            {sortFields.map((key) => (
              <option key={key} value={key}>
                {columnLabel(key)}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label={t("Change sort direction")}
            onClick={() =>
              onSort({ ...sort, order: sort.order === "ASC" ? "DESC" : "ASC" })
            }
          >
            {sort.order === "ASC" ? t("Ascending") : t("Descending")}
          </button>
        </details>
      )}
      <ul className="mobile-record-cards">
        {records.map((record) => {
          const title = recordTitle(record);
          const fieldList = (keys: string[]) => (
            <dl className="mobile-record-fields">
              {keys.map((key) => (
                <div key={key}>
                  <dt>{columnLabel(key)}</dt>
                  <dd>{renderValue(record, key)}</dd>
                </div>
              ))}
            </dl>
          );
          return (
            <li key={record.id} className="mobile-record-card">
              <div className="mobile-record-heading">
                {selectable && (
                  <label className="mobile-record-select">
                    <input
                      type="checkbox"
                      aria-label={t("Select %{name}", { name: title })}
                      checked={selectedIds.includes(record.id)}
                      onChange={() => onToggleItem(record.id)}
                    />
                  </label>
                )}
                {onOpen ? (
                  <button
                    type="button"
                    className="mobile-record-open"
                    aria-label={t("Open %{name}", { name: title })}
                    onClick={() => onOpen(record)}
                  >
                    <span>{title}</span>
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                ) : (
                  <strong>{title}</strong>
                )}
              </div>
              {visible.length > 0 && fieldList(visible)}
              {remaining.length > 0 && (
                <RecordDisclosure label={t("More fields")}>
                  {() => fieldList(remaining)}
                </RecordDisclosure>
              )}
              {renderActions && (
                <RecordDisclosure label={t("Actions")}>
                  {() => (
                    <div className="mobile-record-actions">
                      <RecordContextProvider value={record}>
                        {renderActions(record)}
                      </RecordContextProvider>
                    </div>
                  )}
                </RecordDisclosure>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
