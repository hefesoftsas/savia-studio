import { createPortal } from "react-dom";
import { useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { recordListMessages } from "@/i18n/locales/record-list";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { preloadablePage } from "@/preloadable-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Columns3,
  FileSpreadsheet,
  FileUp,
  ListFilter,
  LoaderCircle,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Loading, Modal } from "./record-editor-surface";
import type { CollectionCapabilities } from "./collection-capabilities";
import {
  RecordsFiltersPanel,
  hasIncompleteNumericFilter,
  type RecordsFilterCondition,
  type RecordsFilters,
} from "./records-filters-panel";
import type { StudioObject } from "@savia/studio-shared/metadata";
import "./records.css";

const transferPage = preloadablePage(async () => ({
  default: (await import("./operations")).ImportExport,
}));
const ImportExport = transferPage.withLoading(Loading);

export function ScreenTransfer({ object }: { object: StudioObject }) {
  const header = document.getElementById("header-actions");
  const action = <ImportButton object={object} transfer />;
  return header ? (
    createPortal(action, header)
  ) : (
    <div className="flex justify-end">{action}</div>
  );
}
function ImportButton({
  object,
  transfer = false,
  showLabel = false,
}: {
  object: StudioObject;
  transfer?: boolean;
  showLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const mobile = useIsMobile();
  const t = useMessages(automationMessages);
  const label = t(transfer ? "Importar y exportar" : "Importar");
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={label}
            aria-haspopup="dialog"
            onClick={() => {
              // Load the importer alongside the drawer on first use.
              void transferPage.preload().catch(() => undefined);
              setOpen(true);
            }}
          >
            {transfer ? (
              <FileSpreadsheet aria-hidden className="size-4" />
            ) : (
              <FileUp aria-hidden className="size-4" />
            )}
            {(mobile || showLabel) && (
              <span className="mobile-command-label">{label}</span>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      {open && (
        <Modal
          drawer
          drawerLong
          title={label}
          description={object.label}
          onClose={() => setOpen(false)}
        >
          <ImportExport objects={[object]} />
        </Modal>
      )}
    </>
  );
}

const emptyFilters = (): RecordsFilters => ({
  logic: "and",
  conditions: [],
});

export function RecordsCommandToolbar({
  object,
  showControlLabels = false,
  compact = false,
  capabilities,
  searchField,
  searchQuery,
  onSearchFieldChange,
  onSearchQueryChange,
  searchOptions,
  filters,
  onFiltersChange,
  canImportCsv,
  canExportCsv,
  csvExportBlocked,
  exportingCsv,
  onExportCsv,
  trash,
  onTrashToggle,
  showPipelineToggle,
  mode,
  onModeChange,
  stage,
  onStageChange,
  pipelineFieldLabel,
  stageOptions,
  showTrash,
  secondaryActions: extraActions,
}: {
  object: StudioObject;
  showControlLabels?: boolean;
  compact?: boolean;
  capabilities: CollectionCapabilities;
  searchField: string;
  searchQuery: string;
  onSearchFieldChange: (field: string) => void;
  onSearchQueryChange: (query: string) => void;
  searchOptions: Array<{ key: string; label: string }>;
  filters: RecordsFilters;
  onFiltersChange: (next: RecordsFilters) => void;
  canImportCsv: boolean;
  canExportCsv: boolean;
  csvExportBlocked: boolean;
  exportingCsv: boolean;
  onExportCsv: () => void;
  trash: boolean;
  onTrashToggle: () => void;
  showPipelineToggle: boolean;
  mode: "table" | "pipeline";
  onModeChange: (mode: "table" | "pipeline") => void;
  stage: string;
  onStageChange: (stage: string) => void;
  pipelineFieldLabel?: string;
  stageOptions: Array<{ value: string; label: string }>;
  showTrash: boolean;
  secondaryActions?: ReactNode;
}) {
  const t = useMessages(recordListMessages);
  const phone = useIsMobile();
  const mobile = phone || compact;

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draftFilters, setDraftFilters] = useState(filters);
  const activeFilters = filters.conditions.length;
  const searchEnabled = capabilities.search !== false;
  const supportsFieldSearch = object.config.studio?.collection?.kind !== "crm";
  const selectedField =
    searchField && Object.hasOwn(object.config.fields, searchField)
      ? object.config.fields[searchField]
      : undefined;
  const selectedOption = searchOptions.find(
    (option) => option.key === searchField,
  );
  const searchLabel =
    (supportsFieldSearch && (selectedOption?.label ?? selectedField?.label)) ||
    object.label.toLowerCase();
  const filtersEnabled = capabilities.filter !== false;

  useEffect(() => {
    if (filtersOpen) setDraftFilters(filters);
  }, [filtersOpen, filters]);

  const updateDraftCondition = (
    index: number,
    value: Partial<RecordsFilterCondition>,
  ) => {
    setDraftFilters({
      ...draftFilters,
      conditions: draftFilters.conditions.map((condition, current) =>
        current === index ? { ...condition, ...value } : condition,
      ),
    });
  };

  const applyFilters = () => {
    onFiltersChange(draftFilters);
    setFiltersOpen(false);
  };

  const clearFilters = () => {
    const cleared = emptyFilters();
    setDraftFilters(cleared);
    onFiltersChange(cleared);
    setFiltersOpen(false);
  };

  const secondaryActions = (
    <>
      {!trash && canImportCsv && (
        <ImportButton
          key={object.name}
          object={object}
          showLabel={showControlLabels}
        />
      )}
      {canExportCsv && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t("Exportar a CSV")}
              aria-busy={exportingCsv}
              disabled={exportingCsv || csvExportBlocked}
              onClick={onExportCsv}
            >
              {exportingCsv ? (
                <LoaderCircle
                  aria-hidden
                  className="size-4 motion-safe:animate-spin"
                />
              ) : (
                <FileSpreadsheet aria-hidden className="size-4" />
              )}
              {(mobile || showControlLabels) && (
                <span className="mobile-command-label">
                  {t("Exportar a CSV")}
                </span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t("Exportar a CSV")}
          </TooltipContent>
        </Tooltip>
      )}
      {showTrash && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={trash ? "secondary" : "ghost"}
              size="icon"
              aria-label={t("Papelera")}
              aria-pressed={trash}
              onClick={onTrashToggle}
            >
              <Trash2 size={15} />
              {(mobile || showControlLabels) && (
                <span className="mobile-command-label">{t("Papelera")}</span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t("Papelera")}
          </TooltipContent>
        </Tooltip>
      )}
      {extraActions}
    </>
  );

  const searchInput = (
    <div className="search-wrap">
      <Search size={17} aria-hidden="true" />
      <Input
        aria-label={t("Buscar en %{p0}", { p0: searchLabel })}
        placeholder={t("Buscar en %{p0}…", { p0: searchLabel })}
        value={searchQuery}
        onChange={(event) => onSearchQueryChange(event.target.value)}
      />
    </div>
  );

  return (
    <section
      className="records-command-toolbar"
      aria-label={t("Comandos de la tabla")}
    >
      {searchEnabled && (
        <div className="records-command-search">
          {mobile && searchInput}
          {supportsFieldSearch && (
            <label className="records-command-field">
              <span className="view-config-sr-only">
                {t("Buscar por campo")}
              </span>
              <select
                aria-label={t("Buscar por campo")}
                aria-invalid={!!searchField && !selectedField}
                className="select-input"
                value={searchField}
                onChange={(event) => onSearchFieldChange(event.target.value)}
              >
                <option value="">{t("Todos los campos")}</option>
                {searchField && !selectedOption && (
                  <option value={searchField} disabled={!selectedField}>
                    {selectedField?.label ??
                      t("Campo no disponible (%{p0})", { p0: searchField })}
                  </option>
                )}
                {searchOptions.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!mobile && searchInput}
        </div>
      )}
      <div className="records-command-actions">
        {stageOptions.length > 0 && capabilities.filter !== false && (
          <label className="records-command-field">
            <span className="view-config-sr-only">
              {pipelineFieldLabel ?? t("Etapa")}
            </span>
            <select
              aria-label={pipelineFieldLabel ?? t("Filtrar por etapa")}
              className="select-input"
              value={stage}
              onChange={(event) => onStageChange(event.target.value)}
            >
              <option value="">{t("Todas las etapas")}</option>
              {stageOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {filtersEnabled && (
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="records-command-filter-trigger"
                    aria-label={t("Filtros")}
                  >
                    <ListFilter size={15} />
                    {(mobile || showControlLabels) && (
                      <span className="mobile-command-label">
                        {t("Filtros")}
                      </span>
                    )}
                    {activeFilters > 0 && (
                      <span className="records-command-badge">
                        {activeFilters}
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t("Filtros")}
              </TooltipContent>
            </Tooltip>
            <PopoverContent
              align="end"
              className="records-filters-popover"
              sideOffset={8}
            >
              <div className="records-filters-popover-header">
                <h3>{t("Filtros")}</h3>
                <p>
                  {t("Combina condiciones para acotar los registros visibles.")}
                </p>
              </div>
              <RecordsFiltersPanel
                object={object}
                filters={draftFilters}
                onFiltersChange={setDraftFilters}
                onConditionChange={updateDraftCondition}
              />
              <div className="records-filters-popover-footer">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  disabled={
                    !draftFilters.conditions.length &&
                    !filters.conditions.length
                  }
                >
                  {t("Limpiar")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={hasIncompleteNumericFilter(object, draftFilters)}
                  onClick={applyFilters}
                >
                  {t("Aplicar")}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
        {mobile &&
        (canImportCsv || canExportCsv || showTrash || extraActions) ? (
          <details className="records-command-more">
            <summary>{t("Acciones")}</summary>
            <div className="records-command-more-items">{secondaryActions}</div>
          </details>
        ) : !mobile ? (
          secondaryActions
        ) : null}
        {showPipelineToggle && !trash && (
          <div className="segmented">
            <button
              type="button"
              className={mode === "table" ? "selected" : ""}
              onClick={() => onModeChange("table")}
            >
              <Table2 size={15} />
              {t("Tabla")}
            </button>
            <button
              type="button"
              className={mode === "pipeline" ? "selected" : ""}
              onClick={() => onModeChange("pipeline")}
            >
              <Columns3 size={15} />
              {t("Pipeline")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
