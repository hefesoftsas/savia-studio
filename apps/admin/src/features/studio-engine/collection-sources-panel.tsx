import { useMessages } from "@/i18n/core";
import { studioMessages } from "@/i18n/locales/studio";
import {
  databaseKinds,
  isDatabaseKind,
  type DatabaseKind,
} from "@savia/studio-shared/database-sources";
import { DatabaseSourceFields } from "./database-source-fields";
import StudioWorkspacePanel from "./studio-workspace-panel";
import {
  CrmProviderIcon,
  crmProviderLabel,
  isStudioCrmProvider,
  type StudioCrmProvider,
} from "./crm-provider";
import CollectionOperationsPanel from "./collection-operations-panel";
import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  Database,
  Globe,
  Layers,
  Link2,
  LoaderCircle,
  Plug,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Unlink,
} from "lucide-react";
import { FieldHelp } from "./field-help";
import { createStudioRequest } from "./api";

const BusinessPanel = lazy(async () => {
  const module = await import("./business-panel");
  return { default: module.BusinessPanel };
});

const IntegrationsPanel = lazy(() => import("./integrations"));

const sectionKeys = [
  "vincular",
  "vinculadas",
  "sources",
  "integrations",
] as const;
type SectionKey = (typeof sectionKeys)[number];
function isSectionKey(value: unknown): value is SectionKey {
  return (
    typeof value === "string" &&
    (sectionKeys as readonly string[]).includes(value)
  );
}
import { getStudioRuntime } from "./runtime";
import { fieldEntries, type StudioObject } from "@savia/studio-shared/metadata";
import type { CollectionCapabilities } from "./collection-capabilities";

type Source =
  | {
      id: string;
      label: string;
      kind: "mcp";
      endpoint: string;
      authMode: "oauth" | "bearer" | "none";
      hasToken: boolean;
      oauth?: { clientId?: string; scope?: string };
      readOnlyTools?: string[];
    }
  | {
      id: string;
      label: string;
      kind: "jsonapi";
      baseUrl: string;
      hasToken: boolean;
    }
  | {
      id: string;
      label: string;
      kind: DatabaseKind;
      writeEnabled?: boolean;
      authSource?: string;
      encrypt?: boolean;
      trustServerCertificate?: boolean;
      host: string;
      port: number;
      database: string;
      username: string;
      schema: string;
      ssl: boolean;
      hasPassword: boolean;
    };
type CatalogEntry = {
  domain: string;
  collection: string;
  title: string;
  description?: string;
  capabilities: CollectionCapabilities;
};
type Binding = {
  name: string;
  label: string;
  sourceId: string;
  resource: string;
  kind: string;
};
type SourceInspection = {
  resourceType?: string;
  fields?: Record<string, unknown>;
  relationships?: Record<string, { type: string; multiple?: boolean }>;
  total?: number;
  hasNext?: boolean | null;
  tables?: Array<{ schema: string; table: string; kind: string }>;
  primaryKey?: string[];
  tools?: McpTool[];
};
type McpTool = {
  name: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; [key: string]: unknown };
};
function isDatabaseSource(
  source: Source,
): source is Extract<Source, { kind: DatabaseKind }> {
  return isDatabaseKind(source.kind);
}
const readOnly: CollectionCapabilities = {
  list: true,
  read: true,
  create: false,
  update: false,
  delete: false,
  schema: false,
  customFields: false,
};
function normalizedIdentifier(value: string) {
  const identifier = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const prefixed = /^[a-z]/.test(identifier)
    ? identifier
    : `screen_${identifier}`;
  return prefixed.slice(0, 48).replace(/_+$/g, "") || "screen";
}
function suggestScreenIdentifier(value: string, usedNames: string[]) {
  const base = normalizedIdentifier(value);
  for (let number = 1; ; number += 1) {
    const suffix = number === 1 ? "" : `_${number}`;
    const candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    if (!usedNames.includes(candidate)) return candidate;
  }
}
function useScopedRequest() {
  const t = useMessages(studioMessages);
  const [runtime] = useState(getStudioRuntime);
  return {
    scope:
      runtime.tenantId === undefined
        ? runtime.apiBasePath
        : `tenant:${runtime.tenantId}`,
    request: async <T,>(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<T> => {
      if (runtime.embedded && !runtime.transport)
        throw new Error(t("Abre el estudio desde Savia."));
      const response = await (runtime.transport ?? fetch)(`/api${path}`, {
        method,
        ...(body === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
      const result = (await response.json()) as {
        data: T;
        error?: string;
        message?: string;
      };
      if (!response.ok)
        throw new Error(
          result.error ??
            result.message ??
            t("No se pudo completar la operación."),
        );
      return result.data;
    },
  };
}

export default function CollectionSourcesPanel({
  onBound,
  onImported,
  initialSection,
}: {
  onBound: (
    object: Pick<StudioObject, "name" | "label">,
  ) => void | Promise<void>;
  onImported?: (name: string) => void;
  initialSection?: string;
}) {
  const t = useMessages(studioMessages);
  const errorText = (error: unknown) =>
    error instanceof Error
      ? error.message
      : t("No se pudo completar la operación.");
  const { scope, request } = useScopedRequest();
  const client = useQueryClient();
  const sources = useQuery({
    queryKey: ["collection-sources", scope],
    queryFn: () => request<Source[]>("/sources"),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ["collection-catalog", scope],
    queryFn: () => request<CatalogEntry[]>("/collection-catalog"),
    retry: false,
  });
  const bindings = useQuery({
    queryKey: ["collection-bindings", scope],
    queryFn: () => request<Binding[]>("/collection-bindings"),
    retry: false,
  });
  const [operationBinding, setOperationBinding] = useState<Binding | null>(
    null,
  );
  const [activeSection, setActiveSection] = useState<SectionKey>(
    isSectionKey(initialSection) ? initialSection : "vincular",
  );
  useEffect(() => {
    if (isSectionKey(initialSection)) setActiveSection(initialSection);
  }, [initialSection]);
  const [bindStep, setBindStep] = useState("origen");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [editingSource, setEditingSource] = useState(false);
  const [removeToken, setRemoveToken] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [sourceKind, setSourceKind] = useState<
    "jsonapi" | "mcp" | DatabaseKind
  >("jsonapi");
  const [baseUrl, setBaseUrl] = useState("");
  const tokenInput = useRef<HTMLInputElement>(null);
  const mcpClientSecretInput = useRef<HTMLInputElement>(null);
  const [mcpEndpoint, setMcpEndpoint] = useState("");
  const [mcpAuthMode, setMcpAuthMode] = useState<"oauth" | "bearer" | "none">(
    "oauth",
  );
  const [mcpClientId, setMcpClientId] = useState("");
  const [mcpScope, setMcpScope] = useState("");
  const [mcpReadOnlyTools, setMcpReadOnlyTools] = useState("");
  const passwordInput = useRef<HTMLInputElement>(null);
  const [pgHost, setPgHost] = useState("");
  const [pgPort, setPgPort] = useState("5432");
  const [pgDatabase, setPgDatabase] = useState("");
  const [pgUsername, setPgUsername] = useState("");
  const [pgSchema, setPgSchema] = useState("public");
  const [pgSsl, setPgSsl] = useState(true);
  const [writeEnabled, setWriteEnabled] = useState(false);
  const [authSource, setAuthSource] = useState("admin");
  const [trustCertificate, setTrustCertificate] = useState(false);
  const [databaseIdColumn, setDatabaseIdColumn] = useState("");
  const [mongoIdType, setMongoIdType] = useState<"string" | "objectId">(
    "objectId",
  );
  const [removePassword, setRemovePassword] = useState(false);
  const [allowFilters, setAllowFilters] = useState(false);
  const [allowSort, setAllowSort] = useState(false);
  const [totalPointer, setTotalPointer] = useState("");
  const [mode, setMode] = useState<"domain" | "jsonapi" | "mcp" | DatabaseKind>(
    "domain",
  );
  const [selected, setSelected] = useState("");
  const [remoteSource, setRemoteSource] = useState("");
  const [resource, setResource] = useState("");
  const [resourceType, setResourceType] = useState("");
  const [mcpTools, setMcpTools] = useState<McpTool[]>([]);
  const [mcpToolName, setMcpToolName] = useState("");
  const [mcpFieldsInspected, setMcpFieldsInspected] = useState(false);
  const [mcpArguments, setMcpArguments] = useState("{}");
  const [mcpItemsPointer, setMcpItemsPointer] = useState("");
  const [mcpIdField, setMcpIdField] = useState("id");
  const [mcpLimitArgument, setMcpLimitArgument] = useState("");
  const [mcpOffsetArgument, setMcpOffsetArgument] = useState("");
  const [authorizationUrl, setAuthorizationUrl] = useState("");
  const [relationships, setRelationships] = useState("{}");
  const [name, setName] = useState("");
  const [nameIsManual, setNameIsManual] = useState(false);
  const [label, setLabel] = useState("");
  const [fields, setFields] = useState(
    '{\n  "name": {"type": "Textbox", "label": "Nombre"}\n}',
  );
  const [writes, setWrites] = useState({
    create: false,
    update: false,
    delete: false,
  });
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const refreshSources = () => {
      void client.invalidateQueries({
        queryKey: ["collection-sources", scope],
      });
    };
    window.addEventListener("focus", refreshSources);
    return () => window.removeEventListener("focus", refreshSources);
  }, [client, scope]);
  const suggestName = (value: string) => {
    if (nameIsManual) return;
    setName(
      suggestScreenIdentifier(
        value,
        (bindings.data ?? []).map((binding) => binding.name),
      ),
    );
  };
  function resetSourceForm() {
    setSourceOpen(false);
    setSourceId("");
    setSourceLabel("");
    setSourceKind("jsonapi");
    setBaseUrl("");
    setMcpEndpoint("");
    setMcpAuthMode("oauth");
    setMcpClientId("");
    setMcpScope("");
    setMcpReadOnlyTools("");
    setAuthorizationUrl("");
    setPgHost("");
    setPgPort("5432");
    setPgDatabase("");
    setPgUsername("");
    setPgSchema("public");
    setPgSsl(true);
    setWriteEnabled(false);
    setAuthSource("admin");
    setTrustCertificate(false);
    setRemoveToken(false);
    setRemovePassword(false);
  }
  async function saveSource(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const token = tokenInput.current?.value;
    if (tokenInput.current) tokenInput.current.value = "";
    const password = passwordInput.current?.value;
    if (passwordInput.current) passwordInput.current.value = "";
    try {
      if (editingSource) {
        const editing = sources.data?.find((item) => item.id === sourceId);
        await request<Source>(
          `/sources/${encodeURIComponent(sourceId)}`,
          "PUT",
          {
            label: sourceLabel,
            ...(editing?.kind === "mcp"
              ? editing.authMode === "bearer"
                ? removeToken
                  ? { token: null }
                  : token
                    ? { token }
                    : {}
                : {}
              : editing?.kind !== "jsonapi"
                ? { writeEnabled }
                : {}),
            ...(editing?.kind !== "jsonapi" && editing?.kind !== "mcp"
              ? removePassword
                ? { password: null }
                : password
                  ? { password }
                  : {}
              : editing?.kind === "mcp"
                ? {}
                : removeToken
                  ? { token: null }
                  : token
                    ? { token }
                    : {}),
          },
        );
      } else if (sourceKind === "mcp") {
        const clientSecret = mcpClientSecretInput.current?.value;
        if (mcpClientSecretInput.current)
          mcpClientSecretInput.current.value = "";
        const readOnlyTools = [
          ...new Set(
            mcpReadOnlyTools
              .split(",")
              .map((tool) => tool.trim())
              .filter(Boolean),
          ),
        ];
        await request<Source>("/sources", "POST", {
          id: sourceId,
          label: sourceLabel,
          kind: "mcp",
          endpoint: mcpEndpoint,
          authMode: mcpAuthMode,
          ...(mcpAuthMode === "bearer" && token ? { token } : {}),
          ...(mcpAuthMode === "oauth"
            ? {
                oauth: {
                  ...(mcpClientId.trim()
                    ? { clientId: mcpClientId.trim() }
                    : {}),
                  ...(clientSecret ? { clientSecret } : {}),
                  ...(mcpScope.trim() ? { scope: mcpScope.trim() } : {}),
                },
              }
            : {}),
          ...(readOnlyTools.length ? { readOnlyTools } : {}),
        });
      } else if (isDatabaseKind(sourceKind)) {
        const port = Number.parseInt(pgPort, 10);
        if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
          throw new Error(t("El puerto debe estar entre 1 y 65535."));
        await request<Source>("/sources", "POST", {
          id: sourceId,
          label: sourceLabel,
          kind: sourceKind,
          host: pgHost.trim(),
          port,
          database: pgDatabase.trim(),
          ...(pgUsername.trim() ? { username: pgUsername.trim() } : {}),
          ...((sourceKind === "postgres" || sourceKind === "mssql") &&
          pgSchema.trim()
            ? { schema: pgSchema.trim() }
            : {}),
          ...(sourceKind === "mssql"
            ? { encrypt: pgSsl, trustServerCertificate: trustCertificate }
            : { ssl: pgSsl }),
          ...(sourceKind === "mongodb" ? { authSource } : {}),
          writeEnabled,
          ...(password ? { password } : {}),
        });
      } else
        await request<Source>("/sources", "POST", {
          id: sourceId,
          label: sourceLabel,
          kind: "jsonapi",
          baseUrl,
          ...(token ? { token } : {}),
          options: {
            allowFilters,
            allowSort,
            ...(totalPointer ? { totalPointer } : {}),
          },
        });
      await client.invalidateQueries({
        queryKey: ["collection-sources", scope],
      });
      setRemoteSource(sourceId);
      resetSourceForm();
      setNotice(t("Fuente guardada. Ya puedes vincular una colección."));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function remove(path: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(path, "DELETE");
      setConfirmRemoval("");
      await client.invalidateQueries();
      setNotice(
        path.startsWith("/collection-bindings")
          ? t("Pantalla desvinculada. Los registros de la fuente se conservan.")
          : t("Fuente eliminada."),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function inspectSource() {
    if (inFlight.current || !remoteSource) return;
    const selectedSource = sources.data?.find(
      (item) => item.id === remoteSource,
    );
    const table = resource.trim();
    if (!table && !isDatabaseKind(selectedSource?.kind)) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const inspection = await request<SourceInspection>(
        `/sources/${encodeURIComponent(remoteSource)}/inspect`,
        "POST",
        {
          ...(table ? { resource: table } : {}),
          ...(resourceType.trim() && selectedSource?.kind === "jsonapi"
            ? { resourceType: resourceType.trim() }
            : {}),
        },
      );
      if (inspection.tables) {
        setNotice(
          inspection.tables.length
            ? t(
                "Tablas disponibles: %{v1}%{v2}. Escribe una tabla y vuelve a analizar.",
                {
                  v1: inspection.tables
                    .slice(0, 20)
                    .map((entry) => entry.table)
                    .join(", "),
                  v2: inspection.tables.length > 20 ? "…" : "",
                },
              )
            : t("El esquema no tiene tablas visibles para este usuario."),
        );
        return;
      }
      if (!inspection.fields)
        throw new Error(t("La fuente no devolvió columnas."));
      setFields(JSON.stringify(inspection.fields, null, 2));
      setRelationships(JSON.stringify(inspection.relationships ?? {}, null, 2));
      if (inspection.resourceType) setResourceType(inspection.resourceType);
      suggestName(table);
      if (inspection.primaryKey)
        setNotice(
          inspection.primaryKey.length
            ? t(
                "Columnas inferidas. Identificador: %{v1}. Las operaciones respetan los permisos de la fuente.",
                { v1: inspection.primaryKey.join(", ") },
              )
            : t(
                "Columnas inferidas. Selecciona una clave única para operar por registro; sin ella solo podrás listar.",
              ),
        );
      else
        setNotice(
          inspection.total !== undefined
            ? t(
                "Esquema inferido de 1 registro; la fuente informa %{v1} en total.",
                { v1: inspection.total },
              )
            : inspection.hasNext
              ? t(
                  "Esquema inferido de 1 registro; la fuente tiene más páginas.",
                )
              : t("Esquema inferido de 1 registro."),
        );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function mcpMapping() {
    const parsed: unknown = JSON.parse(mcpArguments);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error(t("Los argumentos MCP deben ser un objeto JSON."));
    if (!mcpIdField.trim())
      throw new Error(t("Indica el campo identificador MCP."));
    if (Boolean(mcpLimitArgument.trim()) !== Boolean(mcpOffsetArgument.trim()))
      throw new Error(
        t("Completa ambos argumentos de paginación o deja los dos vacíos."),
      );
    return {
      arguments: parsed,
      itemsPointer: mcpItemsPointer,
      idField: mcpIdField.trim(),
      ...(mcpLimitArgument.trim() && mcpOffsetArgument.trim()
        ? {
            pagination: {
              limitArgument: mcpLimitArgument.trim(),
              offsetArgument: mcpOffsetArgument.trim(),
            },
          }
        : {}),
    };
  }
  async function discoverMcpTools() {
    if (inFlight.current || !remoteSource) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<SourceInspection>(
        `/sources/${encodeURIComponent(remoteSource)}/inspect`,
        "POST",
        {},
      );
      const tools = (result.tools ?? []).filter(
        (tool) => tool.annotations?.readOnlyHint !== false,
      );
      setMcpTools(tools);
      setMcpToolName("");
      setMcpFieldsInspected(false);
      setNotice(
        tools.length
          ? t("Herramientas de solo lectura disponibles: %{v1}.", {
              v1: String(tools.length),
            })
          : t("No se encontraron herramientas MCP de solo lectura."),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function inspectMcpTool() {
    if (inFlight.current || !remoteSource || !mcpToolName) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const mapping = mcpMapping();
      const result = await request<SourceInspection>(
        `/sources/${encodeURIComponent(remoteSource)}/inspect`,
        "POST",
        { resource: mcpToolName, mcp: mapping },
      );
      if (!result.fields || typeof result.fields !== "object")
        throw new Error(t("La herramienta MCP no devolvió campos."));
      setFields(JSON.stringify(result.fields, null, 2));
      setResource(mcpToolName);
      setMcpFieldsInspected(true);
      suggestName(mcpToolName);
      setNotice(t("Campos MCP listos para vincular en modo de solo lectura."));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function authorizeMcpSource(source: Extract<Source, { kind: "mcp" }>) {
    const popup = window.open(
      "about:blank",
      "_blank",
      "popup,width=640,height=760",
    );
    if (popup) popup.opener = null;
    setAuthorizationUrl("");
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const runtime = getStudioRuntime();
      const redirectUri = `${window.location.origin}${runtime.apiBasePath ?? ""}/api/sources/${encodeURIComponent(source.id)}/oauth/callback`;
      const result = await request<{ authorizationUrl: string }>(
        `/sources/${encodeURIComponent(source.id)}/oauth/start`,
        "POST",
        { redirectUri },
      );
      setAuthorizationUrl(result.authorizationUrl);
      if (popup) popup.location.assign(result.authorizationUrl);
      else
        setNotice(
          t(
            "La ventana de autorización fue bloqueada. Usa el enlace disponible.",
          ),
        );
      if (popup)
        setNotice(t("Completa la autorización y vuelve a esta ventana."));
    } catch (cause) {
      popup?.close();
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  async function testMcpSource(source: Extract<Source, { kind: "mcp" }>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(
        `/sources/${encodeURIComponent(source.id)}/test`,
        "POST",
        {},
      );
      setNotice(t("Conexión verificada."));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  async function bind(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const entry = catalog.data?.find(
        (item) => `${item.domain}/${item.collection}` === selected,
      );
      let payload: Record<string, unknown>;
      if (mode === "domain") {
        if (!entry) throw new Error(t("Selecciona una colección del dominio."));
        payload = {
          name,
          label,
          domain: entry.domain,
          collection: entry.collection,
        };
      } else if (isDatabaseKind(mode)) {
        const parsed: unknown = JSON.parse(fields);
        if (
          !parsed ||
          typeof parsed !== "object" ||
          Array.isArray(parsed) ||
          !Object.keys(parsed).length
        )
          throw new Error(t("Analiza la tabla para obtener sus columnas."));
        if (!remoteSource)
          throw new Error(t("Selecciona una fuente Postgres."));
        if (!resource.trim()) throw new Error(t("Indica la tabla a vincular."));
        payload = {
          name,
          label,
          sourceId: remoteSource,
          resource: resource.trim(),
          fields: parsed,
          ...(databaseIdColumn ? { idColumn: databaseIdColumn } : {}),
          ...(mode === "mongodb" ? { idType: mongoIdType } : {}),
        };
      } else if (mode === "mcp") {
        if (!mcpFieldsInspected)
          throw new Error(
            t("Analiza una herramienta MCP para obtener sus campos."),
          );
        const parsed: unknown = JSON.parse(fields);
        if (
          !parsed ||
          typeof parsed !== "object" ||
          Array.isArray(parsed) ||
          !Object.keys(parsed).length
        )
          throw new Error(
            t("Analiza una herramienta MCP para obtener sus campos."),
          );
        payload = {
          name,
          label,
          sourceId: remoteSource,
          resource: mcpToolName,
          fields: parsed,
          mcp: mcpMapping(),
        };
      } else {
        const parsed: unknown = JSON.parse(fields);
        if (
          !parsed ||
          typeof parsed !== "object" ||
          Array.isArray(parsed) ||
          !Object.keys(parsed).length
        )
          throw new Error(t("Define al menos un campo en el objeto JSON."));
        const relationshipMap: unknown = relationships.trim()
          ? JSON.parse(relationships)
          : {};
        if (
          !relationshipMap ||
          typeof relationshipMap !== "object" ||
          Array.isArray(relationshipMap)
        )
          throw new Error(t("Las relaciones deben ser un objeto JSON."));
        payload = {
          name,
          label,
          sourceId: remoteSource,
          resource,
          ...(resourceType.trim() ? { resourceType: resourceType.trim() } : {}),
          ...(Object.keys(relationshipMap).length
            ? { relationships: relationshipMap }
            : {}),
          fields: parsed,
          capabilities: { ...readOnly, ...writes },
        };
      }
      const object = await request<StudioObject>(
        "/collection-bindings",
        "POST",
        payload,
      );
      await client.invalidateQueries({
        queryKey: ["collection-bindings", scope],
      });
      setNotice(t("Colección %{v1} vinculada.", { v1: object.label }));
      onBound(object);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const editingKind = editingSource
    ? (sources.data?.find((item) => item.id === sourceId)?.kind ?? "jsonapi")
    : sourceKind;
  const showPostgresFields = isDatabaseKind(editingKind);

  return (
    <section className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-12 sm:px-6">
      <header className="flex flex-wrap items-start gap-4 py-6">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
          <Layers className="size-5 text-primary" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {t("Fuentes y colecciones")}
            </h1>
            <FieldHelp label={`${t("Fuentes y colecciones")} (${t("Ayuda")})`}>
              {t(
                "Conecta una fuente, elige sus datos y crea una pantalla para trabajar con ellos.",
              )}
            </FieldHelp>
          </div>
        </div>
      </header>

      {error && (
        <Alert variant="destructive" className="rounded-2xl py-3">
          <AlertCircle className="size-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert
          className="rounded-2xl border-emerald-500/20 bg-emerald-500/10 py-3 text-emerald-800 dark:text-emerald-300"
          role="status"
        >
          <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
          <AlertDescription className="text-xs font-medium">
            {notice}
          </AlertDescription>
        </Alert>
      )}

      {[sources.error, catalog.error, bindings.error]
        .filter(Boolean)
        .map((cause, index) => (
          <Alert key={index} variant="destructive" className="rounded-2xl py-3">
            <AlertCircle className="size-4" />
            <AlertDescription className="text-xs">
              {errorText(cause)}
            </AlertDescription>
          </Alert>
        ))}

      {(["hubspot", "salesforce", "zoho", "pipedrive"] as const).map(
        (provider: StudioCrmProvider) => (
          <StudioWorkspacePanel
            key={provider}
            scope={scope}
            provider={provider}
            request={request}
            onInstalled={onBound}
          />
        ),
      )}

      <Tabs
        value={activeSection}
        onValueChange={(value) => {
          if (isSectionKey(value)) setActiveSection(value);
        }}
        className="gap-5"
      >
        <TabsList aria-label={t("Secciones de fuentes y colecciones")}>
          <TabsTrigger
            value="vincular"
            onClick={() => setActiveSection("vincular")}
          >
            <Link2 className="size-3.5" aria-hidden="true" />
            {t("Vincular")}
          </TabsTrigger>
          <TabsTrigger
            value="vinculadas"
            onClick={() => setActiveSection("vinculadas")}
          >
            <Layers className="size-3.5" aria-hidden="true" />
            {t("Vinculadas")}
          </TabsTrigger>
          <TabsTrigger
            value="sources"
            onClick={() => setActiveSection("sources")}
          >
            <Database className="size-3.5" aria-hidden="true" />
            {t("Fuentes externas")}
          </TabsTrigger>
          <TabsTrigger
            value="integrations"
            onClick={() => setActiveSection("integrations")}
          >
            <Plug className="size-3.5" aria-hidden="true" />
            {t("Integraciones")}
          </TabsTrigger>
        </TabsList>

        {/* --- SOURCES TAB --- */}
        <TabsContent value="sources" className="mt-0 grid gap-6">
          <Card className="overflow-hidden rounded-2xl border-border/60 shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-4 border-b border-border/60 bg-muted/30 pb-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/20">
                  <Database
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                </span>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-base font-semibold text-foreground">
                      {t("Fuentes configuradas")}
                    </h2>
                    <FieldHelp
                      label={`${t("Fuentes configuradas")} (${t("Ayuda")})`}
                    >
                      {t(
                        "Conexiones a servicios JSON:API, bases de datos y servidores MCP externos.",
                      )}
                    </FieldHelp>
                  </div>
                </div>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8"
                    aria-label={t("Nueva fuente externa")}
                    onClick={() => {
                      setEditingSource(false);
                      setRemoveToken(false);
                      setRemovePassword(false);
                      setSourceId("");
                      setSourceLabel("");
                      setSourceKind("jsonapi");
                      setBaseUrl("");
                      setMcpEndpoint("");
                      setMcpAuthMode("oauth");
                      setMcpClientId("");
                      setMcpScope("");
                      setMcpReadOnlyTools("");
                      setAuthorizationUrl("");
                      setPgHost("");
                      setPgPort("5432");
                      setPgDatabase("");
                      setPgUsername("");
                      setPgSchema("public");
                      setPgSsl(true);
                      setWriteEnabled(false);
                      setAuthSource("admin");
                      setTrustCertificate(false);
                      setSourceOpen(!sourceOpen);
                    }}
                  >
                    <Plus aria-hidden="true" className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {t("Nueva fuente externa")}
                </TooltipContent>
              </Tooltip>
            </CardHeader>

            {sourceOpen && (
              <div className="border-y border-border/60 bg-muted/40 p-5 sm:p-6">
                <form onSubmit={saveSource} className="grid gap-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground">
                      {editingSource
                        ? t("Actualizar acceso a fuente")
                        : isDatabaseKind(sourceKind)
                          ? t("Conexión de base de datos")
                          : sourceKind === "mcp"
                            ? t("Conexión MCP")
                            : t("Conexión JSON:API")}
                    </h3>
                    <Badge variant="outline" className="text-xs">
                      {editingSource ? t("Edición") : t("Nueva")}
                    </Badge>
                  </div>

                  {!editingSource && (
                    <div className="grid gap-1.5 text-sm">
                      <Label htmlFor="source-kind-select">
                        {t("Tipo de fuente")}
                      </Label>
                      <select
                        id="source-kind-select"
                        aria-label={t("Tipo de fuente")}
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
                        value={sourceKind}
                        onChange={(e) => {
                          const kind = e.target.value as
                            "jsonapi" | "mcp" | DatabaseKind;
                          setSourceKind(kind);
                          if (isDatabaseKind(kind)) {
                            setPgPort(String(databaseKinds[kind].port));
                            setPgSchema(databaseKinds[kind].schema);
                          }
                        }}
                      >
                        <option value="jsonapi">{t("Recurso JSON:API")}</option>
                        <option value="mcp">{t("Servidor MCP")}</option>
                        {Object.entries(databaseKinds).map(([kind, info]) => (
                          <option key={kind} value={kind}>
                            {t("Base")} {info.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-1.5 text-sm">
                      <Label htmlFor="source-id-input">
                        {t("Identificador de la fuente")}
                      </Label>
                      <Input
                        id="source-id-input"
                        required
                        pattern="[a-z][a-z0-9_]*"
                        disabled={editingSource}
                        value={sourceId}
                        onChange={(e) => setSourceId(e.target.value)}
                        placeholder="crm_externo"
                      />
                    </div>
                    <div className="grid gap-1.5 text-sm">
                      <Label htmlFor="source-label-input">
                        {t("Nombre de la fuente")}
                      </Label>
                      <Input
                        id="source-label-input"
                        required
                        value={sourceLabel}
                        onChange={(e) => setSourceLabel(e.target.value)}
                        placeholder={t("CRM externo")}
                      />
                    </div>
                  </div>

                  {!showPostgresFields &&
                    (editingSource
                      ? editingKind === "jsonapi"
                      : sourceKind === "jsonapi") && (
                      <>
                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="source-url-input">
                            {t("URL base HTTPS")}
                          </Label>
                          <Input
                            id="source-url-input"
                            required
                            type="url"
                            pattern="https://.*"
                            disabled={editingSource}
                            value={baseUrl}
                            onChange={(e) => setBaseUrl(e.target.value)}
                            placeholder="https://api.example.com/v1"
                          />
                        </div>

                        <div className="grid gap-1.5 text-sm">
                          <div className="flex items-center gap-1">
                            <Label htmlFor="source-token-input">
                              {t("Token de acceso (opcional)")}
                            </Label>
                            <FieldHelp
                              label={`${t("Token de acceso (opcional)")} (${t("Ayuda")})`}
                            >
                              {t(
                                "El token se guarda cifrado en el servidor y no se devuelve en el catálogo.",
                              )}
                            </FieldHelp>
                          </div>
                          <Input
                            id="source-token-input"
                            ref={tokenInput}
                            type="password"
                            autoComplete="off"
                            placeholder="••••••••••••"
                          />
                        </div>

                        {editingSource && (
                          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                            <input
                              type="checkbox"
                              className="size-4 rounded border-input accent-primary"
                              checked={removeToken}
                              onChange={(event) =>
                                setRemoveToken(event.target.checked)
                              }
                            />
                            <span>{t("Quitar token de acceso")}</span>
                          </label>
                        )}

                        <div className="flex flex-wrap gap-4 text-xs font-medium pt-1">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              className="size-4 rounded border-input accent-primary"
                              disabled={editingSource}
                              checked={allowFilters}
                              onChange={(e) =>
                                setAllowFilters(e.target.checked)
                              }
                            />
                            <span>
                              {t("La fuente admite filtros de igualdad")}
                            </span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              className="size-4 rounded border-input accent-primary"
                              disabled={editingSource}
                              checked={allowSort}
                              onChange={(e) => setAllowSort(e.target.checked)}
                            />
                            <span>{t("La fuente admite ordenación")}</span>
                          </label>
                        </div>

                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="source-pointer-input">
                            {t("Ruta JSON del total (opcional)")}
                          </Label>
                          <Input
                            id="source-pointer-input"
                            disabled={editingSource}
                            value={totalPointer}
                            onChange={(e) => setTotalPointer(e.target.value)}
                            placeholder="/meta/total"
                          />
                        </div>
                      </>
                    )}

                  {(editingSource
                    ? editingKind === "mcp"
                    : sourceKind === "mcp") && (
                    <fieldset className="grid gap-4 rounded-xl border border-border/60 bg-background p-4">
                      <legend className="px-1 text-sm font-semibold">
                        {t("Servidor MCP")}
                      </legend>
                      {editingSource ? (
                        <p className="break-all font-mono text-xs text-muted-foreground">
                          {mcpEndpoint}
                        </p>
                      ) : (
                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="mcp-endpoint-input">
                            {t("Endpoint MCP HTTPS")}
                          </Label>
                          <Input
                            id="mcp-endpoint-input"
                            type="url"
                            pattern="https://.*"
                            required
                            value={mcpEndpoint}
                            onChange={(event) =>
                              setMcpEndpoint(event.target.value)
                            }
                            placeholder={t("https://mcp.example.com/mcp")}
                          />
                        </div>
                      )}
                      {!editingSource && (
                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="mcp-auth-mode">
                            {t("Autenticación MCP")}
                          </Label>
                          <select
                            id="mcp-auth-mode"
                            aria-label={t("Autenticación MCP")}
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                            value={mcpAuthMode}
                            onChange={(event) =>
                              setMcpAuthMode(
                                event.target.value as typeof mcpAuthMode,
                              )
                            }
                          >
                            <option value="oauth">{t("OAuth")}</option>
                            <option value="bearer">{t("Token Bearer")}</option>
                            <option value="none">
                              {t("Sin autenticación")}
                            </option>
                          </select>
                        </div>
                      )}
                      {mcpAuthMode === "oauth" && (
                        <>
                          {!editingSource && (
                            <div className="grid gap-4 sm:grid-cols-2">
                              <div className="grid gap-1.5 text-sm">
                                <Label htmlFor="mcp-client-id">
                                  {t("ID de cliente OAuth (opcional)")}
                                </Label>
                                <Input
                                  id="mcp-client-id"
                                  value={mcpClientId}
                                  onChange={(event) =>
                                    setMcpClientId(event.target.value)
                                  }
                                />
                              </div>
                              <div className="grid gap-1.5 text-sm">
                                <Label htmlFor="mcp-client-secret">
                                  {t("Secreto de cliente OAuth (opcional)")}
                                </Label>
                                <Input
                                  id="mcp-client-secret"
                                  ref={mcpClientSecretInput}
                                  type="password"
                                  autoComplete="off"
                                />
                              </div>
                            </div>
                          )}
                          {!editingSource && (
                            <div className="grid gap-1.5 text-sm">
                              <Label htmlFor="mcp-oauth-scope">
                                {t("Alcance OAuth (opcional)")}
                              </Label>
                              <Input
                                id="mcp-oauth-scope"
                                value={mcpScope}
                                onChange={(event) =>
                                  setMcpScope(event.target.value)
                                }
                                placeholder={t("read")}
                              />
                            </div>
                          )}
                          <p className="text-xs leading-5 text-muted-foreground">
                            {t(
                              "Deja el ID y secreto vacíos si el servidor admite registro dinámico de clientes.",
                            )}
                          </p>
                        </>
                      )}
                      {mcpAuthMode === "bearer" && (
                        <>
                          <div className="grid gap-1.5 text-sm">
                            <Label htmlFor="source-token-input">
                              {t("Token de acceso (opcional)")}
                            </Label>
                            <Input
                              id="source-token-input"
                              ref={tokenInput}
                              type="password"
                              autoComplete="off"
                              placeholder="••••••••••••"
                            />
                          </div>
                          {editingSource && (
                            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                              <input
                                type="checkbox"
                                className="size-4 rounded border-input accent-primary"
                                checked={removeToken}
                                onChange={(event) =>
                                  setRemoveToken(event.target.checked)
                                }
                              />
                              <span>{t("Quitar token de acceso")}</span>
                            </label>
                          )}
                        </>
                      )}
                      {!editingSource && (
                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="mcp-readonly-tools">
                            {t("Additional read-only tool names")}
                          </Label>
                          <Textarea
                            id="mcp-readonly-tools"
                            rows={3}
                            value={mcpReadOnlyTools}
                            onChange={(event) =>
                              setMcpReadOnlyTools(event.target.value)
                            }
                            placeholder={t("list_records, get_record")}
                          />
                          <p className="text-xs leading-5 text-muted-foreground">
                            {t(
                              "Only list administrator-reviewed read tools that lack annotations. Tools explicitly marked writable stay unavailable.",
                            )}
                          </p>
                        </div>
                      )}
                    </fieldset>
                  )}

                  {showPostgresFields && isDatabaseKind(editingKind) && (
                    <DatabaseSourceFields
                      kind={editingKind}
                      editing={editingSource}
                      passwordRef={passwordInput}
                      removePassword={removePassword}
                      onRemovePassword={setRemovePassword}
                      draft={{
                        host: pgHost,
                        port: pgPort,
                        database: pgDatabase,
                        username: pgUsername,
                        schema: pgSchema,
                        ssl: pgSsl,
                        writeEnabled,
                        authSource,
                        trustServerCertificate: trustCertificate,
                      }}
                      onChange={(patch) => {
                        if (patch.host !== undefined) setPgHost(patch.host);
                        if (patch.port !== undefined) setPgPort(patch.port);
                        if (patch.database !== undefined)
                          setPgDatabase(patch.database);
                        if (patch.username !== undefined)
                          setPgUsername(patch.username);
                        if (patch.schema !== undefined)
                          setPgSchema(patch.schema);
                        if (patch.ssl !== undefined) setPgSsl(patch.ssl);
                        if (patch.writeEnabled !== undefined)
                          setWriteEnabled(patch.writeEnabled);
                        if (patch.authSource !== undefined)
                          setAuthSource(patch.authSource);
                        if (patch.trustServerCertificate !== undefined)
                          setTrustCertificate(patch.trustServerCertificate);
                      }}
                    />
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSourceOpen(false)}
                    >
                      {t("Cancelar")}
                    </Button>
                    <Button type="submit" size="sm" disabled={busy}>
                      {busy ? (
                        <LoaderCircle
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : null}
                      {busy ? t("Guardando…") : t("Guardar fuente")}
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {authorizationUrl && (
              <div className="border-b border-border/60 bg-muted/30 px-5 py-3 text-sm sm:px-6">
                <a
                  className="font-medium text-primary underline underline-offset-4"
                  href={authorizationUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("Abrir página de autorización")}
                </a>
              </div>
            )}

            <CardContent className="p-5 sm:p-6">
              {sources.isPending ? (
                <div
                  className="space-y-3"
                  role="status"
                  aria-live="polite"
                  aria-label={t("Cargando fuentes…")}
                >
                  <p className="sr-only">{t("Cargando fuentes…")}</p>
                  <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card">
                    {Array.from({ length: 2 }, (_, i) => (
                      <div key={i} className="flex items-center gap-3 p-4">
                        <Skeleton className="size-9 shrink-0 rounded-xl" />
                        <div className="flex-1 space-y-1.5">
                          <Skeleton className="h-4 w-32" />
                          <Skeleton className="h-3 w-56" />
                        </div>
                        <Skeleton className="h-8 w-24 rounded-md" />
                      </div>
                    ))}
                  </div>
                </div>
              ) : sources.data?.length ? (
                <ul className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card">
                  {sources.data.map((source) => (
                    <li
                      key={source.id}
                      className="flex flex-col gap-3 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                          {isDatabaseSource(source) ? (
                            <Database className="size-4" aria-hidden="true" />
                          ) : source.kind === "mcp" ? (
                            <Plug className="size-4" aria-hidden="true" />
                          ) : (
                            <Globe className="size-4" aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-sm font-medium text-foreground">
                              {source.label}
                            </strong>
                            <Badge
                              variant="outline"
                              className="text-xs font-normal"
                            >
                              {isDatabaseSource(source)
                                ? databaseKinds[source.kind].label
                                : source.kind === "mcp"
                                  ? t("MCP")
                                  : "JSON:API"}
                            </Badge>
                            <Badge
                              variant={
                                source.kind === "mcp"
                                  ? source.hasToken
                                    ? "secondary"
                                    : "outline"
                                  : source.kind === "jsonapi"
                                    ? source.hasToken
                                      ? "secondary"
                                      : "outline"
                                    : source.hasPassword
                                      ? "secondary"
                                      : "outline"
                              }
                              className="text-xs font-normal"
                            >
                              {source.kind === "mcp"
                                ? source.authMode === "oauth"
                                  ? source.hasToken
                                    ? t("OAuth conectado")
                                    : t("OAuth sin conectar")
                                  : source.authMode === "bearer"
                                    ? source.hasToken
                                      ? t("Con token Bearer")
                                      : t("Sin token Bearer")
                                    : t("Sin autenticación")
                                : source.kind === "jsonapi"
                                  ? source.hasToken
                                    ? t("Con autenticación")
                                    : t("Sin token")
                                  : source.hasPassword
                                    ? t("Con contraseña")
                                    : t("Sin contraseña")}
                            </Badge>
                          </div>
                          <p className="break-all font-mono text-xs text-muted-foreground">
                            {isDatabaseSource(source)
                              ? `${source.host}:${source.port}/${source.database}${source.schema ? ` · ${source.schema}` : ""}`
                              : source.kind === "mcp"
                                ? source.endpoint
                                : source.baseUrl}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {source.kind === "mcp" &&
                          source.authMode === "oauth" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => void authorizeMcpSource(source)}
                            >
                              {busy ? (
                                <LoaderCircle
                                  className="animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Link2
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              {source.hasToken
                                ? t("Volver a autorizar")
                                : t("Autorizar OAuth")}
                            </Button>
                          )}
                        {(isDatabaseSource(source) ||
                          source.kind === "mcp") && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              if (source.kind === "mcp")
                                void testMcpSource(source);
                              else {
                                setBusy(true);
                                setError("");
                                try {
                                  await request(
                                    `/sources/${encodeURIComponent(source.id)}/test`,
                                    "POST",
                                    {},
                                  );
                                  setNotice(t("Conexión verificada."));
                                } catch (e) {
                                  setError(errorText(e));
                                } finally {
                                  setBusy(false);
                                }
                              }
                            }}
                          >
                            {busy ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <RefreshCw
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            )}
                            {t("Probar conexión")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (tokenInput.current)
                              tokenInput.current.value = "";
                            if (passwordInput.current)
                              passwordInput.current.value = "";
                            setEditingSource(true);
                            setRemoveToken(false);
                            setRemovePassword(false);
                            setSourceId(source.id);
                            setSourceLabel(source.label);
                            setSourceKind(source.kind);
                            if (isDatabaseSource(source)) {
                              setPgHost(source.host);
                              setPgPort(String(source.port));
                              setPgDatabase(source.database);
                              setPgUsername(source.username);
                              setPgSchema(source.schema ?? "");
                              setWriteEnabled(Boolean(source.writeEnabled));
                              setAuthSource(source.authSource ?? "admin");
                              setTrustCertificate(
                                Boolean(source.trustServerCertificate),
                              );
                              setPgSsl(
                                source.kind === "mssql"
                                  ? source.encrypt !== false
                                  : source.ssl !== false,
                              );
                            } else if (source.kind === "mcp") {
                              setMcpEndpoint(source.endpoint);
                              setMcpAuthMode(source.authMode);
                              setMcpClientId(source.oauth?.clientId ?? "");
                              setMcpScope(source.oauth?.scope ?? "");
                            } else {
                              setBaseUrl(source.baseUrl);
                            }
                            setSourceOpen(true);
                          }}
                        >
                          {t("Actualizar acceso")}
                        </Button>
                        {!bindings.data?.some(
                          (binding) => binding.sourceId === source.id,
                        ) && (
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              confirmRemoval === `source:${source.id}`
                                ? "destructive"
                                : "ghost"
                            }
                            disabled={busy}
                            onClick={() =>
                              confirmRemoval === `source:${source.id}`
                                ? void remove(
                                    `/sources/${encodeURIComponent(source.id)}`,
                                  )
                                : setConfirmRemoval(`source:${source.id}`)
                            }
                          >
                            {confirmRemoval === `source:${source.id}` ? (
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            ) : null}
                            {confirmRemoval === `source:${source.id}`
                              ? t("Confirmar eliminación de fuente")
                              : t("Eliminar fuente")}
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 px-6 py-10 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
                    <Database
                      className="size-7 text-primary"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-6 text-sm font-semibold text-foreground">
                    {t("Sin fuentes externas")}
                  </p>
                  <p className="mt-3 max-w-md text-xs leading-5 text-muted-foreground">
                    {t(
                      "Las colecciones existentes están disponibles sin configurar una fuente externa.",
                    )}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* --- COLLECTIONS TAB --- */}
        {/* --- VINCULAR TAB --- */}
        <TabsContent value="vincular" className="mt-0 grid gap-6">
          <Card className="overflow-hidden rounded-2xl border-border/60 shadow-sm">
            <CardHeader className="border-b border-border/60 bg-muted/30 pb-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/20">
                  <Link2 className="size-4 text-primary" aria-hidden="true" />
                </span>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <CardTitle className="text-base font-semibold">
                      {t("Vincular colección a una pantalla")}
                    </CardTitle>
                    <FieldHelp
                      label={`${t("Vincular colección a una pantalla")} (${t("Ayuda")})`}
                    >
                      {t(
                        "Asocia una colección del catálogo de dominio, un recurso JSON:API o una tabla o colección de base de datos para generar vistas de Studio.",
                      )}
                    </FieldHelp>
                  </div>
                </div>
              </div>
            </CardHeader>

            <form onSubmit={bind}>
              <CardContent className="pt-5">
                <div
                  role="group"
                  aria-label={t("Vincular colección a una pantalla")}
                  className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 p-1"
                >
                  {(
                    [
                      ["origen", t("Origen")],
                      ["datos", t("Datos")],
                      ["pantalla", t("Pantalla")],
                    ] as const
                  ).map(([value, title]) => {
                    const active = bindStep === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBindStep(value)}
                        className={cn(
                          "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
                          active
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {title}
                      </button>
                    );
                  })}
                </div>
                {bindStep === "origen" && (
                  <div className="space-y-4 pt-4">
                    <div className="grid gap-1.5 text-sm">
                      <Label htmlFor="binding-mode-select">{t("Origen")}</Label>
                      <select
                        id="binding-mode-select"
                        aria-label={t("Origen")}
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
                        value={mode}
                        onChange={(e) =>
                          setMode(
                            e.target.value as
                              "domain" | "jsonapi" | "mcp" | DatabaseKind,
                          )
                        }
                      >
                        <option value="domain">
                          {t("Colección existente del dominio")}
                        </option>
                        <option value="jsonapi">
                          {t("Recurso JSON:API externo")}
                        </option>
                        <option value="mcp">
                          {t("Herramienta MCP de solo lectura")}
                        </option>
                        {Object.entries(databaseKinds).map(([kind, info]) => (
                          <option key={kind} value={kind}>
                            {t("Base")} {info.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {mode === "domain" ? (
                      <div className="grid gap-1.5 text-sm">
                        <Label htmlFor="collection-catalog-select">
                          {t("Colección")}
                        </Label>
                        <select
                          id="collection-catalog-select"
                          required
                          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
                          aria-label={t("Colección")}
                          value={selected}
                          onChange={(e) => {
                            setSelected(e.target.value);
                            const entry = catalog.data?.find(
                              (item) =>
                                `${item.domain}/${item.collection}` ===
                                e.target.value,
                            );
                            if (entry) {
                              setLabel(entry.title);
                              suggestName(entry.title);
                            }
                          }}
                        >
                          <option value="">
                            {t("Selecciona una colección")}
                          </option>
                          {catalog.data?.map((entry) => (
                            <option
                              key={`${entry.domain}/${entry.collection}`}
                              value={`${entry.domain}/${entry.collection}`}
                            >
                              {entry.title} · {entry.domain}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>
                )}
                {bindStep === "datos" && (
                  <div className="space-y-4 pt-4">
                    {mode === "domain" ? (
                      <p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-xs leading-5 text-muted-foreground">
                        {t(
                          "La pantalla respetará las operaciones disponibles en esta colección.",
                        )}
                      </p>
                    ) : (
                      <div className="space-y-4 rounded-xl border border-border/60 bg-muted/40 p-4 sm:p-5">
                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="jsonapi-source-select">
                            {t("Fuente")}
                          </Label>
                          <select
                            id="jsonapi-source-select"
                            required
                            aria-label={t("Fuente")}
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
                            value={remoteSource}
                            onChange={(e) => {
                              setRemoteSource(e.target.value);
                              setMcpTools([]);
                              setMcpToolName("");
                              setMcpFieldsInspected(false);
                            }}
                          >
                            <option value="">
                              {t("Selecciona una fuente")}
                            </option>
                            {sources.data
                              ?.filter((source) =>
                                isDatabaseKind(mode)
                                  ? source.kind === mode
                                  : mode === "mcp"
                                    ? source.kind === "mcp"
                                    : source.kind === "jsonapi",
                              )
                              .map((source) => (
                                <option key={source.id} value={source.id}>
                                  {source.label}
                                </option>
                              ))}
                          </select>
                        </div>

                        {mode === "mcp" ? (
                          <div className="grid gap-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                disabled={busy || !remoteSource}
                                onClick={() => void discoverMcpTools()}
                              >
                                {busy ? (
                                  <LoaderCircle
                                    className="size-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Search
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                )}
                                {busy
                                  ? t("Analizando…")
                                  : t("Descubrir herramientas de solo lectura")}
                              </Button>
                              <span className="text-xs text-muted-foreground">
                                {t(
                                  "Solo se muestran herramientas de solo lectura aprobadas por el servidor.",
                                )}
                              </span>
                            </div>
                            {mcpTools.length > 0 && (
                              <>
                                <div className="grid gap-1.5 text-sm">
                                  <Label htmlFor="mcp-tool-select">
                                    {t("Herramienta MCP")}
                                  </Label>
                                  <select
                                    id="mcp-tool-select"
                                    aria-label={t("Herramienta MCP")}
                                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                                    value={mcpToolName}
                                    onChange={(event) => {
                                      setMcpToolName(event.target.value);
                                      setMcpFieldsInspected(false);
                                      setResource(event.target.value);
                                      suggestName(event.target.value);
                                    }}
                                  >
                                    <option value="">
                                      {t("Selecciona una herramienta")}
                                    </option>
                                    {mcpTools.map((tool) => (
                                      <option key={tool.name} value={tool.name}>
                                        {tool.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {mcpToolName &&
                                  (() => {
                                    const tool = mcpTools.find(
                                      (item) => item.name === mcpToolName,
                                    );
                                    return tool ? (
                                      <div className="grid gap-3 rounded-lg border border-border/60 bg-background p-3 text-xs">
                                        <p className="text-muted-foreground">
                                          {tool.description}
                                        </p>
                                        <div>
                                          <h4 className="mb-1 font-semibold text-foreground">
                                            {t("Esquema de entrada")}
                                          </h4>
                                          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono">
                                            {JSON.stringify(
                                              tool.inputSchema ?? {},
                                              null,
                                              2,
                                            )}
                                          </pre>
                                        </div>
                                        <div>
                                          <h4 className="mb-1 font-semibold text-foreground">
                                            {t("Esquema de salida")}
                                          </h4>
                                          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono">
                                            {JSON.stringify(
                                              tool.outputSchema ?? {},
                                              null,
                                              2,
                                            )}
                                          </pre>
                                        </div>
                                      </div>
                                    ) : null;
                                  })()}
                                <div className="grid gap-1.5 text-sm">
                                  <Label htmlFor="mcp-static-arguments">
                                    {t("Argumentos estáticos MCP (JSON)")}
                                  </Label>
                                  <Textarea
                                    id="mcp-static-arguments"
                                    rows={4}
                                    className="bg-background font-mono text-xs"
                                    value={mcpArguments}
                                    onChange={(event) => {
                                      setMcpArguments(event.target.value);
                                      setMcpFieldsInspected(false);
                                    }}
                                  />
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                  <div className="grid gap-1.5 text-sm">
                                    <Label htmlFor="mcp-items-pointer">
                                      {t("Ruta JSON de los elementos")}
                                    </Label>
                                    <Input
                                      id="mcp-items-pointer"
                                      value={mcpItemsPointer}
                                      onChange={(event) => {
                                        setMcpItemsPointer(event.target.value);
                                        setMcpFieldsInspected(false);
                                      }}
                                      placeholder={t("/items")}
                                    />
                                  </div>
                                  <div className="grid gap-1.5 text-sm">
                                    <Label htmlFor="mcp-id-field">
                                      {t("Campo identificador")}
                                    </Label>
                                    <Input
                                      id="mcp-id-field"
                                      required
                                      value={mcpIdField}
                                      onChange={(event) => {
                                        setMcpIdField(event.target.value);
                                        setMcpFieldsInspected(false);
                                      }}
                                      placeholder={t("id")}
                                    />
                                  </div>
                                </div>
                                <fieldset className="grid gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-2">
                                  <legend className="px-1 text-xs font-medium">
                                    {t("Paginación opcional")}
                                  </legend>
                                  <div className="grid gap-1.5 text-sm">
                                    <Label htmlFor="mcp-limit-argument">
                                      {t("Argumento para límite")}
                                    </Label>
                                    <Input
                                      id="mcp-limit-argument"
                                      value={mcpLimitArgument}
                                      onChange={(event) => {
                                        setMcpLimitArgument(event.target.value);
                                        setMcpFieldsInspected(false);
                                      }}
                                      placeholder={t("limit")}
                                    />
                                  </div>
                                  <div className="grid gap-1.5 text-sm">
                                    <Label htmlFor="mcp-offset-argument">
                                      {t("Argumento para desplazamiento")}
                                    </Label>
                                    <Input
                                      id="mcp-offset-argument"
                                      value={mcpOffsetArgument}
                                      onChange={(event) => {
                                        setMcpOffsetArgument(
                                          event.target.value,
                                        );
                                        setMcpFieldsInspected(false);
                                      }}
                                      placeholder={t("offset")}
                                    />
                                  </div>
                                </fieldset>
                                <Button
                                  type="button"
                                  variant="outline"
                                  disabled={busy || !mcpToolName}
                                  onClick={() => void inspectMcpTool()}
                                >
                                  {busy ? (
                                    <LoaderCircle
                                      className="size-3.5 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Search
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {busy
                                    ? t("Analizando…")
                                    : t("Analizar herramienta MCP")}
                                </Button>
                              </>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                              <div className="grid gap-1.5 text-sm">
                                <Label htmlFor="remote-resource-input">
                                  {isDatabaseKind(mode)
                                    ? t("Tabla (vacío para listar)")
                                    : t("Recurso remoto")}
                                </Label>
                                <Input
                                  id="remote-resource-input"
                                  aria-label={
                                    isDatabaseKind(mode)
                                      ? t("Tabla (vacío para listar)")
                                      : t("Recurso remoto")
                                  }
                                  required={!isDatabaseKind(mode)}
                                  value={resource}
                                  onChange={(e) => {
                                    setResource(e.target.value);
                                    suggestName(e.target.value);
                                  }}
                                  placeholder={
                                    isDatabaseKind(mode) ? "orders" : "contacts"
                                  }
                                />
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                disabled={
                                  busy ||
                                  !remoteSource ||
                                  (!isDatabaseKind(mode) && !resource.trim())
                                }
                                onClick={() => void inspectSource()}
                              >
                                {busy ? (
                                  <LoaderCircle
                                    className="size-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Search
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                )}
                                {busy
                                  ? t("Analizando…")
                                  : isDatabaseKind(mode)
                                    ? t("Analizar tabla")
                                    : t("Analizar recurso")}
                              </Button>
                            </div>

                            {mode === "jsonapi" && (
                              <div className="grid gap-1.5 text-sm">
                                <Label htmlFor="resource-type-input">
                                  {t("Tipo de recurso JSON:API (opcional)")}
                                </Label>
                                <Input
                                  id="resource-type-input"
                                  aria-label={t(
                                    "Tipo de recurso JSON:API (opcional)",
                                  )}
                                  value={resourceType}
                                  onChange={(event) =>
                                    setResourceType(event.target.value)
                                  }
                                  placeholder="contacts"
                                />
                              </div>
                            )}
                          </>
                        )}

                        <div className="grid gap-1.5 text-sm">
                          <Label htmlFor="fields-textarea">
                            {t("Campos de la colección (JSON)")}
                          </Label>
                          <Textarea
                            id="fields-textarea"
                            aria-label={t("Campos de la colección (JSON)")}
                            required
                            rows={6}
                            className="font-mono text-xs bg-background"
                            value={fields}
                            onChange={(e) => setFields(e.target.value)}
                          />
                        </div>

                        {isDatabaseKind(mode) && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="grid gap-1.5">
                              <Label htmlFor="database-id-column">
                                {t("Identificador único (opcional)")}
                              </Label>
                              <Input
                                id="database-id-column"
                                value={databaseIdColumn}
                                onChange={(e) =>
                                  setDatabaseIdColumn(e.target.value)
                                }
                                placeholder={
                                  mode === "mongodb"
                                    ? "_id"
                                    : t("Clave primaria")
                                }
                              />
                            </div>
                            {mode === "mongodb" && (
                              <div className="grid gap-1.5">
                                <Label htmlFor="mongodb-id-type">
                                  {t("Tipo de identificador")}
                                </Label>
                                <select
                                  id="mongodb-id-type"
                                  className="h-9 rounded-md border bg-background px-3"
                                  value={mongoIdType}
                                  onChange={(e) =>
                                    setMongoIdType(
                                      e.target.value as "string" | "objectId",
                                    )
                                  }
                                >
                                  <option value="objectId">ObjectId</option>
                                  <option value="string">{t("Texto")}</option>
                                </select>
                              </div>
                            )}
                          </div>
                        )}
                        {isDatabaseKind(mode) ? (
                          <p className="rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-xs leading-5 text-muted-foreground">
                            {t(
                              "Las operaciones dependen del identificador único y de los permisos de escritura de la fuente. Las vistas son de solo lectura.",
                            )}
                          </p>
                        ) : (
                          <div className="grid gap-1.5 text-sm">
                            <div className="flex items-center gap-1">
                              <Label htmlFor="relationships-textarea">
                                {t("Relaciones JSON:API (JSON)")}
                              </Label>
                              <FieldHelp
                                label={`${t("Relaciones JSON:API (JSON)")} (${t("Ayuda")})`}
                              >
                                {t(
                                  "Relaciona un campo de identificadores con su tipo remoto; por ejemplo:",
                                )}{" "}
                                <code>{`{"company_id":{"type":"companies"}}`}</code>
                                {t(
                                  ". Usa multiple: true para varios identificadores.",
                                )}
                              </FieldHelp>
                            </div>
                            <Textarea
                              id="relationships-textarea"
                              aria-label={t("Relaciones JSON:API (JSON)")}
                              rows={3}
                              className="font-mono text-xs bg-background"
                              value={relationships}
                              onChange={(event) =>
                                setRelationships(event.target.value)
                              }
                            />
                          </div>
                        )}

                        {mode === "jsonapi" && (
                          <fieldset className="grid gap-2 border-t border-border/60 pt-3">
                            <legend className="flex items-center gap-1 px-1 text-xs font-medium text-foreground">
                              {t(
                                "Operaciones de escritura admitidas por la fuente",
                              )}
                              <FieldHelp
                                label={`${t("Operaciones de escritura admitidas por la fuente")} (${t("Ayuda")})`}
                              >
                                {t(
                                  "Lectura habilitada. Activa únicamente las operaciones que soporte el recurso remoto.",
                                )}
                              </FieldHelp>
                            </legend>
                            <div className="flex flex-wrap gap-4 text-xs font-medium pt-1">
                              {(
                                [
                                  ["create", t("Crear")],
                                  ["update", t("Editar")],
                                  ["delete", t("Eliminar")],
                                ] as const
                              ).map(([key, title]) => (
                                <label
                                  key={key}
                                  className="flex items-center gap-2 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    aria-label={title}
                                    className="size-4 rounded border-input accent-primary"
                                    checked={writes[key]}
                                    onChange={(e) =>
                                      setWrites((previous) => ({
                                        ...previous,
                                        [key]: e.target.checked,
                                      }))
                                    }
                                  />
                                  <span>{title}</span>
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {bindStep === "pantalla" && (
                  <div className="pt-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="grid gap-1.5 text-sm">
                        <div className="flex items-center gap-1">
                          <Label htmlFor="screen-name-input">
                            {t("Identificador de la pantalla")}
                          </Label>
                          <FieldHelp
                            label={`${t("Identificador de la pantalla")} (${t("Ayuda")})`}
                          >
                            {nameIsManual
                              ? t("Identificador personalizado.")
                              : t(
                                  "Se propone automáticamente y puedes editarlo.",
                                )}
                          </FieldHelp>
                        </div>
                        <Input
                          id="screen-name-input"
                          aria-label={t("Identificador de la pantalla")}
                          required
                          pattern="[a-z][a-z0-9_]*"
                          value={name}
                          onChange={(e) => {
                            setName(e.target.value);
                            setNameIsManual(true);
                          }}
                          placeholder="contactos_externos"
                        />
                      </div>

                      <div className="grid gap-1.5 text-sm">
                        <Label htmlFor="screen-label-input">
                          {t("Nombre de la pantalla")}
                        </Label>
                        <Input
                          id="screen-label-input"
                          aria-label={t("Nombre de la pantalla")}
                          required
                          value={label}
                          onChange={(e) => setLabel(e.target.value)}
                          placeholder={t("Contactos")}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>

              <CardFooter className="flex justify-end border-t border-border/60 bg-muted/30 py-3">
                <Button type="submit" disabled={busy}>
                  {busy ? (
                    <LoaderCircle className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Link2 className="size-3.5" aria-hidden="true" />
                  )}
                  {busy ? t("Vinculando…") : t("Vincular colección")}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </TabsContent>

        {/* --- VINCULADAS TAB --- */}
        <TabsContent value="vinculadas" className="mt-0 grid gap-6">
          <Card className="overflow-hidden rounded-2xl border-border/60 shadow-sm">
            <CardHeader className="border-b border-border/60 bg-muted/30 pb-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 ring-1 ring-primary/20">
                  <Layers className="size-4 text-primary" aria-hidden="true" />
                </span>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <CardTitle className="text-base font-semibold">
                      {t("Colecciones vinculadas")}
                    </CardTitle>
                    <FieldHelp
                      label={`${t("Colecciones vinculadas")} (${t("Ayuda")})`}
                    >
                      {t(
                        "Pantallas disponibles en este dominio con su origen de datos.",
                      )}
                    </FieldHelp>
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-5 sm:p-6">
              {bindings.isPending ? (
                <div
                  className="space-y-3"
                  role="status"
                  aria-live="polite"
                  aria-label={t("Cargando colecciones…")}
                >
                  <p className="sr-only">{t("Cargando colecciones…")}</p>
                  <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card">
                    {Array.from({ length: 3 }, (_, i) => (
                      <div key={i} className="flex items-center gap-3 p-4">
                        <Skeleton className="size-9 shrink-0 rounded-xl" />
                        <div className="flex-1 space-y-1.5">
                          <Skeleton className="h-4 w-36" />
                          <Skeleton className="h-3 w-48" />
                        </div>
                        <Skeleton className="h-8 w-28 rounded-md" />
                      </div>
                    ))}
                  </div>
                </div>
              ) : bindings.data?.length ? (
                <ul className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card">
                  {bindings.data.map((binding) => (
                    <li
                      key={binding.name}
                      className="flex flex-col gap-3 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                          <Layers className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-sm font-medium text-foreground">
                              {binding.label}
                            </strong>
                            <Badge
                              variant={
                                binding.kind === "domain"
                                  ? "secondary"
                                  : "outline"
                              }
                              className="text-xs font-normal"
                            >
                              {binding.kind === "crm" &&
                              isStudioCrmProvider(binding.sourceId) ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <CrmProviderIcon
                                    provider={binding.sourceId}
                                    className="size-3.5"
                                  />
                                  {crmProviderLabel(binding.sourceId)}
                                </span>
                              ) : binding.kind === "domain" ? (
                                t("Dominio")
                              ) : binding.kind === "crm" ? (
                                crmProviderLabel(binding.sourceId)
                              ) : isDatabaseKind(binding.kind) ? (
                                databaseKinds[binding.kind].label
                              ) : (
                                binding.sourceId
                              )}
                            </Badge>
                          </div>
                          <span className="block break-all font-mono text-xs text-muted-foreground">
                            {binding.kind === "domain"
                              ? t("Colección del dominio")
                              : binding.kind === "crm"
                                ? crmProviderLabel(binding.sourceId)
                                : isDatabaseKind(binding.kind)
                                  ? `${databaseKinds[binding.kind].label} · ${binding.sourceId}`
                                  : binding.sourceId}{" "}
                            · {binding.resource}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isDatabaseKind(binding.kind) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              setError("");
                              try {
                                const object = await request<StudioObject>(
                                  `/objects/${encodeURIComponent(binding.name)}`,
                                );
                                const next = await request<StudioObject>(
                                  `/collection-bindings/${encodeURIComponent(binding.name)}/sync`,
                                  "POST",
                                  { version: object.version },
                                );
                                await client.invalidateQueries();
                                setNotice(
                                  next.config.studio?.collection?.schemaIssues
                                    ?.length
                                    ? next.config.studio.collection.schemaIssues.join(
                                        "; ",
                                      )
                                    : t("Campos sincronizados."),
                                );
                              } catch (e) {
                                setError(errorText(e));
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            {busy ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <RefreshCw
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            )}
                            {t("Sincronizar campos")}
                          </Button>
                        )}
                        {binding.kind !== "crm" &&
                          binding.kind !== "mcp" &&
                          !isDatabaseKind(binding.kind) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setOperationBinding(binding)}
                            >
                              <SlidersHorizontal
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              {t("Operaciones")}
                            </Button>
                          )}
                        <Button
                          type="button"
                          size="sm"
                          variant={
                            confirmRemoval === `binding:${binding.name}`
                              ? "destructive"
                              : "outline"
                          }
                          disabled={busy}
                          onClick={() =>
                            confirmRemoval === `binding:${binding.name}`
                              ? void remove(
                                  `/collection-bindings/${encodeURIComponent(binding.name)}`,
                                )
                              : setConfirmRemoval(`binding:${binding.name}`)
                          }
                        >
                          <Unlink className="size-3.5" aria-hidden="true" />
                          {confirmRemoval === `binding:${binding.name}`
                            ? t("Confirmar desvinculación")
                            : t("Desvincular pantalla")}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 px-6 py-10 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
                    <Layers
                      className="size-7 text-primary"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-6 text-sm font-semibold text-foreground">
                    {t("Aún no hay colecciones vinculadas en este dominio.")}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-4"
                    onClick={() => setActiveSection("vincular")}
                  >
                    <Link2 className="size-3.5" aria-hidden="true" />
                    {t("Vincular colección")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {operationBinding && (
            <CollectionOperationsPanel
              name={operationBinding.name}
              label={operationBinding.label}
              onClose={() => setOperationBinding(null)}
            />
          )}
        </TabsContent>

        {/* --- INTEGRATIONS TAB --- */}
        <TabsContent value="integrations" className="mt-0 grid gap-6">
          <Suspense
            fallback={
              <div
                role="status"
                aria-label={t("Integraciones")}
                className="grid gap-3"
              >
                <Skeleton className="h-32 rounded-2xl" />
                <Skeleton className="h-24 rounded-2xl" />
              </div>
            }
          >
            <BusinessPanel onInstalled={() => client.invalidateQueries()} />
            <IntegrationsPanel
              onImported={
                onImported ??
                (() => {
                  void client.invalidateQueries();
                })
              }
            />
          </Suspense>
        </TabsContent>
      </Tabs>
    </section>
  );
}

export function CollectionLayoutDesigner({
  object,
  onSaved,
  onConflict,
  onBusyChange,
}: {
  object: StudioObject;
  onSaved: () => void;
  onConflict?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useMessages(studioMessages);
  const errorText = (error: unknown) =>
    error instanceof Error
      ? error.message
      : t("No se pudo completar la operación.");
  const [request] = useState(() => createStudioRequest(getStudioRuntime()));
  const [draft, setDraft] = useState(() => structuredClone(object));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const order = fieldEntries(draft).map(([name]) => name);

  async function save() {
    if (busy) return;
    const submitted = draft;
    const submittedVersion = submitted.version ?? object.version ?? 1;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const response = await request<{ data?: StudioObject }>(
        `/objects/${encodeURIComponent(object.name)}`,
        "PUT",
        { ...submitted, version: submittedVersion },
      );
      const receipt = response?.data;
      if (
        !receipt ||
        receipt.name !== submitted.name ||
        receipt.version !== submittedVersion + 1 ||
        (submitted.created_at !== undefined &&
          receipt.created_at !== undefined &&
          receipt.created_at !== submitted.created_at) ||
        !receipt.config?.fields
      )
        throw new Error(t("No se pudo completar la operación."));
      const saved = {
        ...receipt,
        created_at: receipt.created_at ?? submitted.created_at,
      };
      setDraft((current) => {
        if (current === submitted) return saved;
        const fields = { ...saved.config.fields };
        for (const [name, savedField] of Object.entries(saved.config.fields)) {
          const submittedField = submitted.config.fields[name];
          const currentField = current.config.fields[name];
          if (!submittedField || !currentField) continue;
          fields[name] = {
            ...savedField,
            ...(currentField.label !== submittedField.label
              ? { label: currentField.label }
              : {}),
            ...(currentField.hidden !== submittedField.hidden
              ? { hidden: currentField.hidden }
              : {}),
          };
        }
        const fieldOrder =
          JSON.stringify(current.config.fieldOrder) !==
          JSON.stringify(submitted.config.fieldOrder)
            ? current.config.fieldOrder
            : saved.config.fieldOrder;
        const columns =
          (current.config.studio?.columns ?? 1) !==
          (submitted.config.studio?.columns ?? 1)
            ? current.config.studio?.columns
            : saved.config.studio?.columns;
        return {
          ...saved,
          config: {
            ...saved.config,
            fields,
            fieldOrder,
            studio: { ...saved.config.studio, columns },
          },
        };
      });
      onSaved();
    } catch (cause) {
      if ((cause as { status?: unknown })?.status === 409) onConflict?.();
      setError(errorText(cause));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <Card className="shadow-xs overflow-hidden">
      <CardHeader className="pb-4 border-b">
        <CardTitle className="text-base font-semibold">
          {t("Diseño de")} {object.label}
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          {t(
            "Define los nombres que verán los usuarios en tablas y formularios. El nombre visible no cambia el campo de origen ni la API.",
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        <div className="grid gap-1.5 text-sm">
          <Label htmlFor="form-columns-select">
            {t("Columnas del formulario")}
          </Label>
          <select
            id="form-columns-select"
            aria-label={t("Columnas del formulario")}
            className="h-9 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
            value={draft.config.studio?.columns ?? 1}
            onChange={(e) =>
              setDraft((previous) => ({
                ...previous,
                config: {
                  ...previous.config,
                  studio: {
                    ...previous.config.studio,
                    columns: Number(e.target.value) as 1 | 2,
                  },
                },
              }))
            }
          >
            <option value="1">{t("Una columna")}</option>
            <option value="2">{t("Dos columnas")}</option>
          </select>
        </div>

        <ol className="divide-y rounded-lg border bg-card">
          {order.map((fieldName, index) => (
            <li
              key={fieldName}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 transition-colors hover:bg-muted/30"
            >
              <div className="grid flex-1 min-w-48 gap-1 text-sm">
                <Label
                  htmlFor={`field-label-${fieldName}`}
                  className="text-xs font-medium"
                >
                  {t("Nombre visible")}
                </Label>
                <input
                  id={`field-label-${fieldName}`}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none"
                  aria-label={t("Nombre visible de %{v1}", { v1: fieldName })}
                  value={draft.config.fields[fieldName].label}
                  maxLength={100}
                  onChange={(e) =>
                    setDraft((previous) => ({
                      ...previous,
                      config: {
                        ...previous.config,
                        fields: {
                          ...previous.config.fields,
                          [fieldName]: {
                            ...previous.config.fields[fieldName],
                            label: e.target.value,
                          },
                        },
                      },
                    }))
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {t("Campo de origen:")} {fieldName}
                </span>
              </div>

              <div className="flex items-center gap-3 self-end sm:self-center">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-input accent-primary"
                    checked={!draft.config.fields[fieldName].hidden}
                    onChange={(e) =>
                      setDraft((previous) => ({
                        ...previous,
                        config: {
                          ...previous.config,
                          fields: {
                            ...previous.config.fields,
                            [fieldName]: {
                              ...previous.config.fields[fieldName],
                              hidden: !e.target.checked,
                            },
                          },
                        },
                      }))
                    }
                  />
                  <span>{t("Visible")}</span>
                </label>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={index === 0}
                  aria-label={t("Subir %{v1}", {
                    v1: draft.config.fields[fieldName].label,
                  })}
                  onClick={() => {
                    const next = [...order];
                    [next[index - 1], next[index]] = [
                      next[index],
                      next[index - 1],
                    ];
                    setDraft((previous) => ({
                      ...previous,
                      config: { ...previous.config, fieldOrder: next },
                    }));
                  }}
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                  {t("Subir")}
                </Button>
              </div>
            </li>
          ))}
        </ol>

        {error && (
          <Alert variant="destructive" className="py-2.5">
            <AlertCircle className="size-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}
      </CardContent>

      <CardFooter className="border-t bg-muted/20 py-3 flex justify-end">
        <Button type="button" disabled={busy} onClick={() => void save()}>
          {busy ? t("Guardando…") : t("Guardar diseño")}
        </Button>
      </CardFooter>
    </Card>
  );
}
