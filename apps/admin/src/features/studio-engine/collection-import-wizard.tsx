import { useMessages } from "@/i18n/core";
import { studioMessages } from "@/i18n/locales/studio";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { useDropzone } from "react-dropzone";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Upload,
  FileSpreadsheet,
  Layers,
  ArrowRight,
  ArrowLeft,
  Check,
  Sparkles,
  AlertCircle,
  Table,
  LoaderCircle,
  Kanban,
  Columns,
  Calculator,
  Link2,
  FolderTree,
  Download,
} from "lucide-react";
import { toast } from "@/components/admin/toast";
import { api } from "./api";
import {
  parseSpreadsheetFile,
  type ParsedSpreadsheet,
} from "./spreadsheet-parser";
import {
  generateFormSections,
  inferSpreadsheetSchema,
  type InferredColumn,
} from "@savia/studio-shared/spreadsheet-inference";
import {
  COLLECTION_CREATION_KEY_HEADER,
  objectSchema,
  screenNavigationSections,
  type RecordSurface,
  type ScreenNavigationIcon,
  type ScreenNavigationSection,
  type StudioConfig,
  type StudioObject,
} from "@savia/studio-shared/metadata";
import {
  collectionImportReport,
  planCollectionImport,
  readCollectionImportResult,
  type ImportBatch,
  type ImportFailure,
  type ImportSourceRow,
} from "./collection-import-recovery";
import { importRecoveryMessages } from "./collection-import-recovery-messages";
import { LookupIconPicker } from "./lookup-icon-picker";
import { CSV_IMPORT_MAX_ROWS } from "@savia/studio-shared/csv";
import "./collection-import-wizard.css";

type WizardStep = "upload" | "screen" | "fields" | "confirm";

type ExtendedColumn = InferredColumn & {
  included: boolean;
};
type ImportColumn = ExtendedColumn & { sourceIndex: number };
type ImportCounts = { created: number; skipped: number; errors: number };
type ImportOutcome = ImportCounts & { failures: ImportFailure[] };
type ImportRun = {
  batches: ImportBatch[];
  nextBatch: number;
  importId?: string;
  created: number;
  failures: Map<number, ImportFailure>;
  recovery?: boolean;
};

const FIELD_TYPES = [
  { value: "Textbox", label: "Texto corto" },
  { value: "Textarea", label: "Texto largo" },
  { value: "Number", label: "Número" },
  { value: "Currency", label: "Moneda ($ / €)" },
  { value: "DateControl", label: "Fecha" },
  { value: "Toggle", label: "Interruptor (Sí/No)" },
  { value: "Dropdown", label: "Menú desplegable" },
  { value: "Email", label: "Correo electrónico" },
  { value: "Phone", label: "Teléfono" },
  { value: "Url", label: "Enlace web (URL)" },
] as const;

const surfaceLabels: Record<RecordSurface, keyof typeof studioMessages> = {
  "drawer-long": "Panel lateral largo (Recomendado)",
  modal: "Ventana modal",
  drawer: "Panel lateral corto",
  page: "Página completa",
};

const screenNavigationSectionLabels: Record<
  ScreenNavigationSection,
  keyof typeof studioMessages
> = {
  operation: "Trabajo",
  productivity: "Construir",
  administration: "Administración",
  management: "Plataforma",
};

export function CollectionImportWizard({
  onClose,
  onCreated,
  onSwitchToBlank,
}: {
  onClose: () => void;
  onCreated: (
    name: string,
    createdObject?: StudioObject,
  ) => void | Promise<void>;
  onSwitchToBlank?: () => void;
}) {
  const t = useMessages(studioMessages);
  const recoveryText = useMessages(importRecoveryMessages);
  const [step, setStep] = useState<WizardStep>("upload");
  const [parsing, setParsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [importProgress, setImportProgress] = useState(0);
  const [error, setError] = useState("");

  // Known collections for relation detection
  const [knownCollections, setKnownCollections] = useState<
    Array<{ name: string; label: string }>
  >([]);
  const knownCollectionsRef = useRef<Array<{ name: string; label: string }>>(
    [],
  );
  knownCollectionsRef.current = knownCollections;

  useEffect(() => {
    Promise.resolve(
      api<{ data: Array<{ name: string; label: string }> }>("/objects"),
    )
      .then((res) => {
        if (Array.isArray(res?.data)) {
          const mapped = res.data.map((o) => ({
            name: o.name,
            label: o.label || o.name,
          }));
          setKnownCollections(mapped);
          knownCollectionsRef.current = mapped;
        }
      })
      .catch(() => {});
  }, []);

  // Parsed spreadsheet state
  const [spreadsheet, setSpreadsheet] = useState<ParsedSpreadsheet | null>(
    null,
  );
  const spreadsheetFile = useRef<File | null>(null);

  // Collection & Screen setup state
  const [collectionLabel, setCollectionLabel] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [collectionDescription, setCollectionDescription] = useState("");
  const [menuSection, setMenuSection] =
    useState<ScreenNavigationSection>("operation");
  const [menuIcon, setMenuIcon] =
    useState<ScreenNavigationIcon>("file-spreadsheet");
  const [formMode, setFormMode] = useState<RecordSurface>("drawer-long");
  const [formColumns, setFormColumns] = useState<1 | 2>(2);

  // Sections layout state
  const [enableSections, setEnableSections] = useState(true);

  // Pipeline detection state
  const [enablePipeline, setEnablePipeline] = useState(false);
  const [pipelineStageField, setPipelineStageField] = useState("");
  const [pipelineAmountField, setPipelineAmountField] = useState("");

  // Field columns state
  const [columns, setColumns] = useState<ExtendedColumn[]>([]);
  const includedColumns = useMemo(
    () =>
      columns.flatMap((column, sourceIndex) =>
        column.included ? [{ ...column, sourceIndex }] : [],
      ),
    [columns],
  );
  const recordsToImport = useMemo(
    () =>
      spreadsheet?.rows.flatMap((row, index) =>
        includedColumns.some(({ sourceIndex }) => {
          const value = row[sourceIndex];
          return value != null && value !== "";
        })
          ? [
              {
                position: spreadsheet.sourceRows[index],
                values: includedColumns.map(({ sourceIndex, type }) => {
                  const value = row[sourceIndex];
                  if (value instanceof Date) {
                    const iso = value.toISOString();
                    return type === "DateControl" ? iso.slice(0, 10) : iso;
                  }
                  return String(value ?? "");
                }),
              },
            ]
          : [],
      ) ?? [],
    [spreadsheet, includedColumns],
  );
  const omittedRows = (spreadsheet?.rows.length ?? 0) - recordsToImport.length;
  const sectionColumns =
    enableSections && columns.length > 6
      ? includedColumns.map((column) => ({ ...column }))
      : [];
  const sections = generateFormSections(sectionColumns);
  const fieldSections = new Map(
    sectionColumns.map(({ key, section }) => [
      key,
      sections.find(({ id }) => id === section),
    ]),
  );
  const numericColumns = includedColumns.filter(
    ({ type }) => type === "Number" || type === "Currency",
  );
  const numericKeys = new Set(numericColumns.map(({ key }) => key));
  const validFormulas = new Map(
    numericColumns.flatMap(({ key, formula }) =>
      formula?.fields.every((field) => numericKeys.has(field))
        ? [[key, formula] as const]
        : [],
    ),
  );
  const stageColumns = includedColumns.filter(
    ({ type, relation }) => type === "Dropdown" && !relation,
  );
  const stageField =
    stageColumns.find(({ key }) => key === pipelineStageField)?.key ?? "";
  const amountField = numericKeys.has(pipelineAmountField)
    ? pipelineAmountField
    : "";

  // Import options state
  const [importRows, setImportRows] = useState(true);
  const importPlan = useMemo(
    () =>
      step === "confirm" && importRows && recordsToImport.length
        ? planCollectionImport(
            includedColumns.map(({ originalHeader }) => originalHeader),
            recordsToImport,
          )
        : undefined,
    [step, importRows, includedColumns, recordsToImport],
  );
  const plannedRecords =
    importPlan?.batches.reduce((n, b) => n + b.rows.length, 0) ?? 0;
  const totalBatches = importPlan?.batches.length ?? 0;
  const oversizedMessage = importPlan?.oversized[0]
    ? t("El registro %{v1} supera el tamaño máximo de un lote.", {
        v1: importPlan.oversized[0].position,
      })
    : undefined;
  const [createdObject, setCreatedObject] = useState<StudioObject | null>(null);
  const collectionCreationAttempts = useRef(
    new Map<string, { key: string; ambiguous: boolean }>(),
  );
  const [importOutcome, setImportOutcome] = useState<ImportOutcome | null>(
    null,
  );
  const importRun = useRef<ImportRun | null>(null);
  const [importPending, setImportPending] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [recoveryPage, setRecoveryPage] = useState(0);

  const readSpreadsheet = async (file: File, sheetName?: string) => {
    setError("");
    setParsing(true);
    try {
      let currentKnown = knownCollectionsRef.current;
      if (!sheetName && currentKnown.length === 0) {
        try {
          const res = await Promise.resolve(
            api<{ data: Array<{ name: string; label: string }> }>("/objects"),
          );
          if (Array.isArray(res?.data)) {
            currentKnown = res.data.map((o) => ({
              name: o.name,
              label: o.label || o.name,
            }));
            setKnownCollections(currentKnown);
            knownCollectionsRef.current = currentKnown;
          }
        } catch {}
      }

      const parsed = await parseSpreadsheetFile(file, sheetName);
      processInferredSchema(parsed, currentKnown);
      spreadsheetFile.current = file;
      setSpreadsheet(parsed);
    } catch (err) {
      setError((err as Error).message || t("No se pudo leer el archivo."));
    } finally {
      setParsing(false);
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: ([file]) => {
      if (file) void readSpreadsheet(file);
    },
    disabled: parsing,
    accept: {
      "text/csv": [".csv"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
      "application/vnd.ms-excel": [".xls"],
    },
    maxFiles: 1,
    multiple: false,
  });

  const processInferredSchema = (
    parsed: ParsedSpreadsheet,
    knownCols: typeof knownCollections,
  ) => {
    const inferred = inferSpreadsheetSchema({
      fileName: parsed.fileName,
      sheetName: parsed.selectedSheet,
      headers: parsed.headers,
      rows: parsed.rows,
      knownCollections: knownCols,
      enableSections: false,
    });

    setCollectionLabel(inferred.collectionLabel);
    setCollectionName(inferred.collectionName);
    setCollectionDescription(inferred.description);
    setMenuSection(inferred.suggestedMenuSection);
    setMenuIcon(inferred.suggestedIcon);
    setFormColumns(inferred.config.studio?.columns === 1 ? 1 : 2);

    if (inferred.suggestedPipeline) {
      setEnablePipeline(true);
      setPipelineStageField(inferred.suggestedPipeline.field);
      setPipelineAmountField(inferred.suggestedPipeline.amountField || "");
    } else {
      setEnablePipeline(false);
      setPipelineStageField("");
      setPipelineAmountField("");
    }

    setColumns(
      inferred.columns.map((c) => ({
        ...c,
        included: true,
      })),
    );
  };

  const createCollection = async () => {
    if (includedColumns.length === 0) {
      throw new Error(
        t("Debes incluir al menos un campo para crear la colección."),
      );
    }

    // Build fields config
    const fields: StudioObject["config"]["fields"] = {};
    const fieldOrder: string[] = [];

    for (const col of includedColumns) {
      const config = { ...col.config };
      const section = fieldSections.get(col.key);
      if (section) config.section = section.id;
      const formula = validFormulas.get(col.key);
      if (formula) config.formula = formula;
      else delete config.formula;
      if (col.type !== "Dropdown") {
        delete config.relation;
        delete config.collectionRelation;
      }
      fields[col.key] = {
        type: col.type,
        label: col.label,
        required: col.required,
        ...(col.type === "Dropdown" && !col.relation && col.options?.length
          ? { options: col.options }
          : {}),
        ...(Object.keys(config).length ? { config } : {}),
      };
      fieldOrder.push(col.key);
    }

    const studio: StudioConfig = {
      screen: {
        hidden: false,
        section: menuSection,
        icon: menuIcon,
        createMode: formMode,
        editMode: formMode,
      },
      columns: formColumns,
      ...(sections.length > 0 ? { sections } : {}),
      ...(enablePipeline && stageField
        ? {
            pipeline: {
              field: stageField,
              ...(amountField ? { amountField } : {}),
            },
          }
        : {}),
    };

    const createdConfig = {
      version: 2,
      fields,
      fieldOrder,
      studio,
    };
    const payload = {
      name: collectionName,
      label: collectionLabel,
      description: collectionDescription,
      config: createdConfig,
    };
    const fingerprint = JSON.stringify(payload);
    let attempt = collectionCreationAttempts.current.get(fingerprint);
    if (!attempt) {
      attempt = { key: crypto.randomUUID(), ambiguous: false };
      collectionCreationAttempts.current.set(fingerprint, attempt);
    }
    const expected = objectSchema.parse(payload);
    let res: { data: StudioObject };
    try {
      res = await api<{ data: StudioObject }>("/objects", "POST", payload, {
        headers: { [COLLECTION_CREATION_KEY_HEADER]: attempt.key },
      });
      const received = objectSchema.safeParse(res?.data);
      if (
        !received.success ||
        received.data.name !== expected.name ||
        received.data.label !== expected.label ||
        received.data.description !== expected.description ||
        JSON.stringify(received.data.config) !== JSON.stringify(expected.config)
      )
        throw new Error(t("Ocurrió un error al crear la colección."));
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      if (typeof status === "number" && status >= 400 && status < 500) {
        if (!attempt.ambiguous)
          collectionCreationAttempts.current.delete(fingerprint);
      } else {
        attempt.ambiguous = true;
      }
      throw error;
    }
    collectionCreationAttempts.current.delete(fingerprint);
    return res.data;
  };

  const headers = includedColumns.map(({ originalHeader }) => originalHeader);
  const mapping = Object.fromEntries(
    includedColumns.map(({ originalHeader, key }) => [originalHeader, key]),
  );

  const finishImport = async (collection: StudioObject, run: ImportRun) => {
    setImportPending(true);
    const importPath = `/import/${encodeURIComponent(collection.name)}`;
    const total = run.batches.reduce((n, batch) => n + batch.rows.length, 0);
    for (let b = run.nextBatch; b < run.batches.length; b++) {
      const batch = run.batches[b];
      const through = run.batches
        .slice(0, b)
        .reduce((n, item) => n + item.rows.length, 0);
      setImportProgress(Math.round((through / total) * 100));
      setStatusMessage(
        run.batches.length > 1
          ? t("Importando lote %{v1} de %{v2} (%{v3} de %{v4} registros)...", {
              v1: b + 1,
              v2: run.batches.length,
              v3: through + batch.rows.length,
              v4: total,
            })
          : t("Importando %{v1} registros en %{v2}...", {
              v1: batch.rows.length,
              v2: collectionLabel,
            }),
      );
      if (!run.importId) {
        const preview = await api<{ importId: string }>(
          `${importPath}/preview`,
          "POST",
          {
            csv: batch.csv,
            mapping,
          },
        );
        if (!preview?.importId)
          throw new Error(t("No se pudo validar el lote de importación."));
        run.importId = preview.importId;
      }
      let confirmed: unknown;
      try {
        confirmed = await api<unknown>(`${importPath}/commit`, "POST", {
          csv: batch.csv,
          mapping,
          importId: run.importId,
        });
      } catch (error) {
        const status = (error as { status?: unknown })?.status;
        if (typeof status === "number" && status >= 400 && status < 500)
          throw error;
        throw new Error(
          recoveryText(
            "Se interrumpió la comunicación. Reanuda para consultar el mismo lote sin duplicar registros.",
          ),
        );
      }
      const result = readCollectionImportResult(batch, run.importId, confirmed);
      if (!result)
        throw new Error(
          recoveryText(
            "La respuesta del lote no se pudo verificar. Reanuda para consultar el mismo lote sin duplicar registros.",
          ),
        );
      run.created += result.created;
      for (const row of batch.rows) run.failures.delete(row.position);
      for (const failure of result.failures)
        run.failures.set(failure.position, failure);
      run.nextBatch = b + 1;
      run.importId = undefined;
    }
    const failures = [...run.failures.values()].sort(
      (a, b) => a.position - b.position,
    );
    setImportOutcome({
      created: run.created,
      skipped:
        omittedRows + failures.filter((f) => f.status === "skipped").length,
      errors: failures.filter((f) => f.status !== "skipped").length,
      failures,
    });
    setSelectedRows(new Set(failures.map((f) => f.position)));
    setRecoveryPage(0);
    setImportProgress(100);
    setImportPending(false);
    importRun.current = null;
    return failures.length;
  };

  const retryRejected = async () => {
    if (!createdObject || !importOutcome || importPending) return;
    const rows: ImportSourceRow[] = importOutcome.failures.filter((f) =>
      selectedRows.has(f.position),
    );
    if (!rows.length) return;
    if (rows.some((row) => row.values.every((value) => value === ""))) {
      setError(
        recoveryText("Las filas seleccionadas deben contener algún valor."),
      );
      return;
    }
    const plan = planCollectionImport(headers, rows);
    const failures = new Map(
      importOutcome.failures.map((f) => [f.position, f]),
    );
    for (const failure of plan.oversized)
      failures.set(failure.position, failure);
    const run: ImportRun = {
      batches: plan.batches,
      nextBatch: 0,
      created: importOutcome.created,
      failures,
      recovery: true,
    };
    importRun.current = run;
    setBusy(true);
    setError("");
    try {
      await finishImport(createdObject, run);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
      setStatusMessage("");
    }
  };

  const failureStatus = (failure: ImportFailure) =>
    failure.status === "oversized"
      ? recoveryText("Tamaño excedido")
      : failure.status === "skipped"
        ? recoveryText("Omitida")
        : recoveryText("Error");
  const failureReason = (failure: ImportFailure) =>
    failure.reason ||
    (failure.status === "oversized"
      ? recoveryText("Supera el tamaño máximo por lote.")
      : failure.status === "skipped"
        ? recoveryText("Omitida por duplicado.")
        : recoveryText("Fila rechazada."));
  const downloadReport = () => {
    if (!importOutcome) return;
    const csv = collectionImportReport(
      headers,
      importOutcome.failures,
      [
        recoveryText("Fila de origen"),
        recoveryText("Estado"),
        recoveryText("Motivo"),
      ],
      failureStatus,
      failureReason,
    );
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "collection-import-errors.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const updateFailureValue = (
    position: number,
    index: number,
    value: string,
  ) => {
    setImportOutcome(
      (previous) =>
        previous && {
          ...previous,
          failures: previous.failures.map((failure) =>
            failure.position === position
              ? {
                  ...failure,
                  values: failure.values.map((v, i) =>
                    i === index ? value : v,
                  ),
                }
              : failure,
          ),
        },
    );
  };

  const handleCreate = async () => {
    setBusy(true);
    setConfirmClose(false);
    setError("");
    let collection = createdObject;

    try {
      if (!collection) {
        setStatusMessage(t("Creando colección y pantalla en Savia..."));
        collection = await createCollection();
        setCreatedObject(collection);
      }
      if (importRun.current) {
        const run = importRun.current;
        const failures = await finishImport(collection, run);
        if (run.recovery || failures || omittedRows) return;
      } else if (importOutcome) {
        await onCreated(collection.name, collection);
        return;
      } else if (importRows && spreadsheet && spreadsheet.rows.length > 0) {
        const plan = importPlan ?? { batches: [], oversized: [] };
        const run: ImportRun = {
          batches: plan.batches,
          nextBatch: 0,
          created: 0,
          failures: new Map(plan.oversized.map((f) => [f.position, f])),
        };
        importRun.current = run;
        const failures = await finishImport(collection, run);
        if (failures || omittedRows) return;
      }

      toast.success(
        t('Colección y Pantalla "%{v1}" creadas con éxito', {
          v1: collectionLabel,
        }),
      );
      await onCreated(collection.name, collection);
    } catch (e) {
      setError(
        (e as Error).message ||
          t(
            collection
              ? "No se pudo continuar la importación."
              : "Ocurrió un error al crear la colección.",
          ),
      );
    } finally {
      setBusy(false);
      setStatusMessage("");
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || busy) return;
        if (importPending) setConfirmClose(true);
        else onClose();
      }}
    >
      <DialogContent className="import-wizard-dialog">
        <DialogHeader className="import-wizard-header">
          <div className="import-wizard-title-row">
            <div>
              <DialogTitle className="flex items-center gap-2 text-xl font-bold">
                <Sparkles className="text-emerald-700" size={22} />
                {t("Crear Colección y Pantalla desde Archivo")}
              </DialogTitle>
              <DialogDescription>
                {t(
                  "Convierte tus datos de Excel o CSV en una pantalla completamente funcional en segundos.",
                )}
              </DialogDescription>
            </div>
          </div>

          {/* Stepper */}
          <div className="import-wizard-stepper">
            <div
              className={`import-wizard-step-item ${
                step === "upload" ? "active" : spreadsheet ? "completed" : ""
              }`}
            >
              <div className="import-wizard-step-number">
                {spreadsheet && step !== "upload" ? <Check size={12} /> : "1"}
              </div>
              <span>{t("Archivo")}</span>
            </div>
            <div className="import-wizard-step-divider" />

            <div
              className={`import-wizard-step-item ${
                step === "screen"
                  ? "active"
                  : step === "fields" || step === "confirm"
                    ? "completed"
                    : ""
              }`}
            >
              <div className="import-wizard-step-number">
                {step === "fields" || step === "confirm" ? (
                  <Check size={12} />
                ) : (
                  "2"
                )}
              </div>
              <span>{t("Pantalla")}</span>
            </div>
            <div className="import-wizard-step-divider" />

            <div
              className={`import-wizard-step-item ${
                step === "fields"
                  ? "active"
                  : step === "confirm"
                    ? "completed"
                    : ""
              }`}
            >
              <div className="import-wizard-step-number">
                {step === "confirm" ? <Check size={12} /> : "3"}
              </div>
              <span>{t("Campos y Tipos")}</span>
            </div>
            <div className="import-wizard-step-divider" />

            <div
              className={`import-wizard-step-item ${
                step === "confirm" ? "active" : ""
              }`}
            >
              <div className="import-wizard-step-number">4</div>
              <span>{t("Confirmar")}</span>
            </div>
          </div>
        </DialogHeader>

        <div className="import-wizard-body">
          {confirmClose && (
            <div role="alert" className="wizard-card-option">
              <p>
                {recoveryText(
                  "Si cierras ahora se perderá el progreso de reanudación. Revisa la colección antes de iniciar otra importación.",
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmClose(false)}
              >
                {recoveryText("Seguir en el asistente")}
              </Button>
              <Button type="button" variant="outline" onClick={onClose}>
                {recoveryText("Cerrar y perder la reanudación")}
              </Button>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm flex items-center gap-2"
            >
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: UPLOAD */}
          {step === "upload" && (
            <>
              {!spreadsheet ? (
                <>
                  <div
                    {...getRootProps()}
                    className={`wizard-dropzone ${isDragActive ? "drag-active" : ""}`}
                  >
                    <input {...getInputProps()} />
                    <div className="wizard-dropzone-icon">
                      <Upload size={24} />
                    </div>
                    <h4>
                      {t(
                        "Arrastra y suelta tu archivo Excel (.xlsx, .xls) o CSV",
                      )}
                    </h4>
                    <p>{t("o haz clic para explorar tus documentos")}</p>
                    <span className="text-xs text-muted-foreground mt-3">
                      {t(
                        "Inferencia automática de tipos, fechas, monedas, fórmulas y relaciones",
                      )}
                    </span>
                  </div>
                  {onSwitchToBlank && (
                    <div className="flex items-center justify-center pt-2">
                      <button
                        type="button"
                        className="text-xs text-muted-foreground hover:text-foreground underline cursor-pointer"
                        onClick={onSwitchToBlank}
                      >
                        {t(
                          "¿Prefieres diseñar un objeto en blanco desde cero? Haz clic aquí",
                        )}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="wizard-file-card">
                    <div className="wizard-file-info">
                      <FileSpreadsheet size={28} className="wizard-file-icon" />
                      <div>
                        <div className="wizard-file-name">
                          {spreadsheet.fileName}
                        </div>
                        <div className="wizard-file-meta">
                          <span>
                            {spreadsheet.totalRowsCount} {t("registros")}
                          </span>
                          <span>•</span>
                          <span>
                            {spreadsheet.headers.length}{" "}
                            {t("columnas detectadas")}
                          </span>
                          {spreadsheet.totalRowsCount > CSV_IMPORT_MAX_ROWS && (
                            <>
                              <span>•</span>
                              <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded text-xs border border-amber-200 font-medium">
                                {t("Al menos %{v1} lotes automáticos", {
                                  v1: Math.ceil(
                                    spreadsheet.totalRowsCount /
                                      CSV_IMPORT_MAX_ROWS,
                                  ),
                                })}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      disabled={parsing}
                      onClick={() => {
                        spreadsheetFile.current = null;
                        setSpreadsheet(null);
                        setError("");
                      }}
                    >
                      {t("Cambiar archivo")}
                    </Button>
                  </div>

                  {spreadsheet.sheetNames.length > 1 && (
                    <div className="wizard-card-option">
                      <div>
                        <Label
                          htmlFor="spreadsheet-sheet"
                          className="font-semibold text-sm"
                        >
                          {t("Hoja de cálculo activa")}
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          {t(
                            "Este libro contiene varias pestañas. Selecciona la que deseas convertir en pantalla.",
                          )}
                        </p>
                      </div>
                      <select
                        id="spreadsheet-sheet"
                        className="border rounded p-1 text-sm bg-white"
                        disabled={parsing}
                        value={spreadsheet.selectedSheet}
                        onChange={(e) => {
                          const file = spreadsheetFile.current;
                          if (file) void readSpreadsheet(file, e.target.value);
                        }}
                      >
                        {spreadsheet.sheetNames.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-start gap-3">
                    <Sparkles
                      className="text-emerald-700 mt-0.5 shrink-0"
                      size={18}
                    />
                    <div>
                      <p className="font-semibold">
                        {t("Inferencia de esquema lista")}
                      </p>
                      <p className="text-xs text-emerald-800 mt-0.5">
                        {t("Detectamos")} {columns.length}{" "}
                        {t("campos tipados listos para diseñar tu pantalla.")}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* STEP 2: SCREEN CONFIGURATION */}
          {step === "screen" && (
            <div className="flex flex-col gap-4">
              <div className="wizard-form-grid">
                <div className="wizard-field">
                  <Label htmlFor="col-label">
                    {t("Nombre visible de la Colección")}
                  </Label>
                  <Input
                    id="col-label"
                    value={collectionLabel}
                    onChange={(e) => {
                      setCollectionLabel(e.target.value);
                      setCollectionName(
                        e.target.value
                          .normalize("NFD")
                          .replace(/[\u0300-\u036f]/g, "")
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "_"),
                      );
                    }}
                    required
                  />
                </div>

                <div className="wizard-field">
                  <Label htmlFor="col-name">
                    {t("Identificador interno (slug)")}
                  </Label>
                  <Input
                    id="col-name"
                    value={collectionName}
                    onChange={(e) => setCollectionName(e.target.value)}
                    pattern="[a-z][a-z0-9_]{0,47}"
                    required
                  />
                </div>

                <div className="wizard-field wizard-field-full">
                  <Label htmlFor="col-desc">{t("Descripción")}</Label>
                  <Input
                    id="col-desc"
                    value={collectionDescription}
                    onChange={(e) => setCollectionDescription(e.target.value)}
                    placeholder={t("Describe el propósito de esta pantalla...")}
                  />
                </div>

                <div className="wizard-field">
                  <Label htmlFor="menu-section">
                    {t("Sección en el Menú lateral")}
                  </Label>
                  <select
                    id="menu-section"
                    value={menuSection}
                    onChange={(e) =>
                      setMenuSection(e.target.value as ScreenNavigationSection)
                    }
                  >
                    {screenNavigationSections.map((sec) => (
                      <option key={sec} value={sec}>
                        {t(screenNavigationSectionLabels[sec])}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="wizard-field">
                  <Label>{t("Icono del menú lateral")}</Label>
                  <LookupIconPicker
                    value={menuIcon}
                    onChange={setMenuIcon}
                    libraries={["lucide"]}
                  />
                </div>

                <div className="wizard-field">
                  <Label htmlFor="form-mode">
                    {t("Superficie del Formulario")}
                  </Label>
                  <select
                    id="form-mode"
                    value={formMode}
                    onChange={(e) =>
                      setFormMode(e.target.value as RecordSurface)
                    }
                  >
                    {(
                      [
                        "drawer-long",
                        "drawer",
                        "modal",
                        "page",
                      ] as RecordSurface[]
                    ).map((m) => (
                      <option key={m} value={m}>
                        {t(surfaceLabels[m])}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="wizard-field">
                  <Label htmlFor="form-cols">
                    {t("Distribución de columnas")}
                  </Label>
                  <select
                    id="form-cols"
                    value={formColumns}
                    onChange={(e) =>
                      setFormColumns(Number(e.target.value) as 1 | 2)
                    }
                  >
                    <option value={1}>
                      {t("1 columna (vertical compacto)")}
                    </option>
                    <option value={2}>{t("2 columnas (balanceado)")}</option>
                  </select>
                </div>
              </div>

              {/* Form Sections Option */}
              <div className="wizard-card-option">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <FolderTree size={16} className="text-emerald-700" />
                    <span>{t("Organizar campos en Secciones")}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {sections.length > 0
                      ? t(
                          "Agrupa los campos en %{v1} bloques temáticos (Información General, Contacto, Valores, Estado).",
                          { v1: sections.length },
                        )
                      : t(
                          "Agrupa los campos automáticamente en bloques visuales colapsables en el formulario.",
                        )}
                  </p>
                </div>
                <Switch
                  aria-label={t("Organizar campos en Secciones")}
                  checked={enableSections}
                  onCheckedChange={setEnableSections}
                />
              </div>

              {/* Kanban Pipeline Option */}
              <div className="wizard-card-option">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <Kanban size={16} className="text-emerald-700" />
                    <span>{t("Vista Pipeline Kanban")}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Habilita un tablero visual de tarjetas agrupadas por fases comerciales o estados.",
                    )}
                  </p>
                </div>
                <Switch
                  checked={enablePipeline}
                  onCheckedChange={setEnablePipeline}
                />
              </div>

              {enablePipeline && (
                <div className="p-4 bg-white border border-border rounded-lg grid grid-cols-2 gap-4">
                  <div className="wizard-field">
                    <Label htmlFor="spreadsheet-pipeline-stage">
                      {t("Campo de etapa / estado")}
                    </Label>
                    <select
                      id="spreadsheet-pipeline-stage"
                      value={stageField}
                      onChange={(e) => setPipelineStageField(e.target.value)}
                    >
                      <option value="">{t("Selecciona campo...")}</option>
                      {stageColumns.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label} ({c.key})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="wizard-field">
                    <Label htmlFor="spreadsheet-pipeline-amount">
                      {t("Campo de importe (opcional)")}
                    </Label>
                    <select
                      id="spreadsheet-pipeline-amount"
                      value={amountField}
                      onChange={(e) => setPipelineAmountField(e.target.value)}
                    >
                      <option value="">{t("Ninguno")}</option>
                      {numericColumns.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label} ({c.key})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: FIELDS TABLE */}
          {step === "fields" && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
                <span>
                  {t(
                    "Configura tipos, relaciones y fórmulas detectadas. Desmarca columnas que no desees incluir.",
                  )}
                </span>
                <span>
                  {columns.filter((c) => c.included).length} {t("de")}{" "}
                  {columns.length} {t("campos activos")}
                </span>
              </div>

              <div className="wizard-table-container">
                <div className="wizard-table-scroll">
                  <table className="wizard-fields-table">
                    <thead>
                      <tr>
                        <th style={{ width: 44 }}></th>
                        <th>{t("Etiqueta en pantalla")}</th>
                        <th>{t("Identificador")}</th>
                        <th>{t("Tipo de dato")}</th>
                        <th>{t("Obligatorio")}</th>
                        <th>{t("Muestra de datos")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {columns.map((col, index) => (
                        <tr
                          key={col.key}
                          className={!col.included ? "row-excluded" : ""}
                        >
                          <td>
                            <input
                              type="checkbox"
                              checked={col.included}
                              onChange={(e) => {
                                const next = [...columns];
                                next[index] = {
                                  ...col,
                                  included: e.target.checked,
                                };
                                setColumns(next);
                              }}
                              className="rounded cursor-pointer"
                            />
                          </td>
                          <td>
                            <Input
                              value={col.label}
                              disabled={!col.included}
                              onChange={(e) => {
                                const next = [...columns];
                                next[index] = {
                                  ...col,
                                  label: e.target.value,
                                };
                                setColumns(next);
                              }}
                              className="h-8 text-xs font-medium"
                            />
                            {fieldSections.has(col.key) && (
                              <div className="mt-1">
                                <span className="wizard-section-badge">
                                  {fieldSections.get(col.key)?.label}
                                </span>
                              </div>
                            )}
                          </td>
                          <td>
                            <span className="wizard-key-badge">{col.key}</span>
                          </td>
                          <td>
                            <div className="flex flex-col gap-1.5">
                              <select
                                value={col.type}
                                disabled={!col.included}
                                onChange={(e) => {
                                  const next = [...columns];
                                  next[index] = {
                                    ...col,
                                    type: e.target.value as any,
                                  };
                                  setColumns(next);
                                }}
                                className="wizard-type-select"
                              >
                                {FIELD_TYPES.map((ft) => (
                                  <option key={ft.value} value={ft.value}>
                                    {t(ft.label as keyof typeof studioMessages)}
                                  </option>
                                ))}
                              </select>

                              {col.formula && validFormulas.has(col.key) && (
                                <span
                                  className="wizard-formula-badge"
                                  title={t(
                                    "Fórmula calculada automáticamente: %{v1}",
                                    {
                                      v1: col.formula.fields.join(
                                        ` ${t("y")} `,
                                      ),
                                    },
                                  )}
                                >
                                  <Calculator size={11} />
                                  {col.formula.op === "product"
                                    ? `${col.formula.fields[0]} × ${col.formula.fields[1]}`
                                    : col.formula.op === "sum"
                                      ? `${col.formula.fields[0]} + ${col.formula.fields[1]}`
                                      : col.formula.op === "difference"
                                        ? `${col.formula.fields[0]} - ${col.formula.fields[1]}`
                                        : `${col.formula.fields[0]} / ${col.formula.fields[1]}`}
                                </span>
                              )}

                              {col.relation && col.type === "Dropdown" && (
                                <div className="flex items-center gap-1 mt-0.5">
                                  <span className="wizard-relation-badge">
                                    <Link2 size={11} /> {t("Relación:")}
                                  </span>
                                  <select
                                    className="text-[11px] h-6 border rounded px-1 bg-white max-w-[130px]"
                                    value={col.relation?.targetObject || ""}
                                    disabled={!col.included}
                                    onChange={(e) => {
                                      const target = e.target.value;
                                      const next = [...columns];
                                      const config = { ...col.config };
                                      if (!target) {
                                        delete config.relation;
                                        delete config.collectionRelation;
                                      } else {
                                        config.relation = target;
                                        config.collectionRelation = "manual";
                                      }
                                      next[index] = {
                                        ...col,
                                        type:
                                          target || col.options?.length
                                            ? "Dropdown"
                                            : "Textbox",
                                        relation: target
                                          ? { targetObject: target }
                                          : undefined,
                                        config,
                                      };
                                      setColumns(next);
                                    }}
                                  >
                                    <option value="">
                                      {t("(Sin relación)")}
                                    </option>
                                    {knownCollections.map((kc) => (
                                      <option key={kc.name} value={kc.name}>
                                        {kc.label} ({kc.name})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="text-center">
                            <Switch
                              checked={col.required}
                              disabled={!col.included}
                              onCheckedChange={(checked) => {
                                const next = [...columns];
                                next[index] = {
                                  ...col,
                                  required: checked,
                                };
                                setColumns(next);
                              }}
                            />
                          </td>
                          <td>
                            <div className="flex items-center">
                              {col.sampleValues.length > 0 ? (
                                col.sampleValues.map((val, vi) => (
                                  <span
                                    key={vi}
                                    className="wizard-sample-badge"
                                  >
                                    {val}
                                  </span>
                                ))
                              ) : (
                                <span className="text-xs text-muted-foreground italic">
                                  {t("vacío")}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: CONFIRMATION */}
          {step === "confirm" && (
            <div className="flex flex-col gap-4">
              <div className="wizard-summary-card">
                <h4 className="font-semibold text-base text-foreground">
                  {t("Resumen de la nueva Pantalla")}
                </h4>

                <div className="wizard-summary-grid">
                  <div className="wizard-summary-metric">
                    <div className="wizard-summary-metric-label">
                      {t("Colección")}
                    </div>
                    <div className="wizard-summary-metric-val">
                      {collectionLabel}
                    </div>
                    <span className="text-xs text-muted-foreground font-mono">
                      {collectionName}
                    </span>
                  </div>

                  <div className="wizard-summary-metric">
                    <div className="wizard-summary-metric-label">
                      {t("Menú lateral")}
                    </div>
                    <div className="wizard-summary-metric-val capitalize">
                      {t(screenNavigationSectionLabels[menuSection])}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {t("Icono:")} {menuIcon}
                    </span>
                  </div>

                  <div className="wizard-summary-metric">
                    <div className="wizard-summary-metric-label">
                      {t("Campos")}
                    </div>
                    <div className="wizard-summary-metric-val">
                      {includedColumns.length}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {columns.length - includedColumns.length} {t("excluidos")}
                    </span>
                  </div>

                  <div className="wizard-summary-metric">
                    <div className="wizard-summary-metric-label">
                      {t("Registros")}
                    </div>
                    <div className="wizard-summary-metric-val">
                      {spreadsheet?.totalRowsCount ?? 0}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {t("en el archivo")}
                    </span>
                  </div>
                </div>
              </div>

              {importOutcome ? (
                <div role="status" className="wizard-card-option">
                  <div className="space-y-1">
                    <p className="font-semibold text-sm">
                      {t("Resultado de la importación")}
                    </p>
                    <p className="text-sm">
                      {t(
                        "%{created} importados · %{skipped} omitidos · %{errors} con errores",
                        {
                          created: importOutcome.created,
                          skipped: importOutcome.skipped,
                          errors: importOutcome.errors,
                        },
                      )}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="wizard-card-option">
                  <div className="space-y-1">
                    <Label className="font-semibold text-sm">
                      {t("¿Importar los registros iniciales ahora?")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {plannedRecords > 0
                        ? t(
                            "Se crearán %{v1} registros en la pantalla inmediatamente%{v2}",
                            {
                              v1: plannedRecords,
                              v2:
                                totalBatches > 1
                                  ? t(" (en %{v1} lotes secuenciales).", {
                                      v1: totalBatches,
                                    })
                                  : ".",
                            },
                          )
                        : t(
                            "Se creará la pantalla vacía, lista para capturar nuevos registros.",
                          )}
                    </p>
                    {importRows && omittedRows > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Se omitirán las filas sin datos en los campos seleccionados (%{v1}).",
                          {
                            v1: omittedRows,
                          },
                        )}
                      </p>
                    )}
                    {oversizedMessage && (
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Registros que exceden el tamaño máximo por lote (%{v1}).",
                          {
                            v1: importPlan?.oversized.length ?? 0,
                          },
                        )}
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={importRows}
                    onCheckedChange={setImportRows}
                    disabled={busy || Boolean(createdObject)}
                  />
                </div>
              )}

              {importOutcome && importOutcome.failures.length > 0 && (
                <section
                  className="import-recovery"
                  aria-label={recoveryText("Filas para revisar")}
                >
                  <h3>{recoveryText("Filas para revisar")}</h3>
                  <p>
                    {recoveryText(
                      "Corrige los valores y selecciona las filas que quieres reintentar. Las filas importadas no se enviarán de nuevo.",
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={downloadReport}
                    disabled={busy || importPending}
                  >
                    <Download size={16} />
                    {recoveryText("Descargar reporte de errores")}
                  </Button>
                  <div className="import-recovery-rows">
                    {importOutcome.failures
                      .slice(recoveryPage * 20, (recoveryPage + 1) * 20)
                      .map((failure) => (
                        <fieldset
                          key={failure.position}
                          disabled={busy || importPending}
                        >
                          <legend>
                            <label>
                              <input
                                type="checkbox"
                                checked={selectedRows.has(failure.position)}
                                aria-label={recoveryText(
                                  "Seleccionar fila %{position}",
                                  { position: failure.position },
                                )}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  setSelectedRows((previous) => {
                                    const next = new Set(previous);
                                    if (checked) next.add(failure.position);
                                    else next.delete(failure.position);
                                    return next;
                                  });
                                }}
                              />
                              {recoveryText("Fila %{position}", {
                                position: failure.position,
                              })}
                            </label>
                          </legend>
                          <p>
                            {failureStatus(failure)}: {failureReason(failure)}
                          </p>
                          <div className="import-recovery-fields">
                            {includedColumns.map(
                              ({ label, originalHeader }, index) => (
                                <label key={originalHeader}>
                                  <span>{label}</span>
                                  <textarea
                                    value={failure.values[index] ?? ""}
                                    onChange={(event) =>
                                      updateFailureValue(
                                        failure.position,
                                        index,
                                        event.target.value,
                                      )
                                    }
                                  />
                                </label>
                              ),
                            )}
                          </div>
                        </fieldset>
                      ))}
                  </div>
                  {importOutcome.failures.length > 20 && (
                    <div className="import-recovery-actions">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={recoveryPage === 0 || busy}
                        onClick={() => setRecoveryPage((page) => page - 1)}
                      >
                        {recoveryText("Página anterior")}
                      </Button>
                      <span>
                        {recoveryText("Página %{page} de %{total}", {
                          page: recoveryPage + 1,
                          total: Math.ceil(importOutcome.failures.length / 20),
                        })}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          (recoveryPage + 1) * 20 >=
                            importOutcome.failures.length || busy
                        }
                        onClick={() => setRecoveryPage((page) => page + 1)}
                      >
                        {recoveryText("Página siguiente")}
                      </Button>
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={retryRejected}
                    disabled={busy || importPending || selectedRows.size === 0}
                  >
                    {recoveryText("Reintentar filas seleccionadas")}
                  </Button>
                </section>
              )}

              {busy && !importOutcome && (
                <div className="flex flex-col gap-3 p-4 bg-emerald-50/90 border border-emerald-200 rounded-lg text-emerald-900">
                  <div className="flex items-center gap-3">
                    <LoaderCircle
                      className="animate-spin text-emerald-700 shrink-0"
                      size={20}
                    />
                    <div>
                      <p className="font-semibold text-sm">{statusMessage}</p>
                      <p className="text-xs text-emerald-700">
                        {t("Procesando en base de datos D1. Por favor espera.")}
                      </p>
                    </div>
                  </div>

                  {plannedRecords > 0 && (
                    <div className="wizard-progress-box mt-2">
                      <div className="wizard-progress-header">
                        <span>{t("Progreso de importación")}</span>
                        <span>{importProgress}%</span>
                      </div>
                      <div className="wizard-progress-track">
                        <div
                          className="wizard-progress-bar"
                          style={{
                            transform: `scaleX(${importProgress / 100})`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigation Buttons */}
        <div className="import-wizard-footer">
          <div>
            {step !== "upload" ? (
              <Button
                variant="ghost"
                onClick={() => {
                  if (step === "screen") setStep("upload");
                  else if (step === "fields") setStep("screen");
                  else if (step === "confirm") setStep("fields");
                }}
                disabled={busy || Boolean(createdObject)}
                className="gap-2"
              >
                <ArrowLeft size={16} />
                {t("Anterior")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                {t("Cancelar")}
              </Button>
            )}
          </div>

          <div className="wizard-button-group">
            {step === "upload" && (
              <Button
                className="wizard-button-primary gap-2"
                disabled={!spreadsheet || parsing}
                onClick={() => setStep("screen")}
              >
                {parsing ? (
                  <>
                    <LoaderCircle className="animate-spin" size={16} />
                    {t("Procesando...")}
                  </>
                ) : (
                  <>
                    {t("Continuar a Pantalla")}
                    <ArrowRight size={16} />
                  </>
                )}
              </Button>
            )}

            {step === "screen" && (
              <Button
                className="wizard-button-primary gap-2"
                disabled={!collectionName || !collectionLabel}
                onClick={() => setStep("fields")}
              >
                {t("Revisar Campos (")}
                {columns.length})
                <ArrowRight size={16} />
              </Button>
            )}

            {step === "fields" && (
              <Button
                className="wizard-button-primary gap-2"
                disabled={includedColumns.length === 0}
                onClick={() => setStep("confirm")}
              >
                {t("Confirmar e Importar")}
                <ArrowRight size={16} />
              </Button>
            )}

            {step === "confirm" && (
              <Button
                className="wizard-button-primary gap-2"
                disabled={busy}
                onClick={handleCreate}
              >
                {busy ? (
                  <>
                    <LoaderCircle className="animate-spin" size={16} />
                    {t("Creando...")}
                  </>
                ) : (
                  <>
                    <Sparkles size={16} />
                    {importPending
                      ? t("Reanudar importación")
                      : importOutcome
                        ? t("Abrir pantalla")
                        : createdObject
                          ? t("Reanudar importación")
                          : plannedRecords > 0
                            ? t("Crear e Importar %{v1} registros", {
                                v1: plannedRecords,
                              })
                            : t("Crear Colección y Pantalla")}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
