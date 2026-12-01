import {
  useRealtimeRefresh,
  RemoteChangesNotice,
} from "@/realtime/use-realtime-refresh";
import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { settingsMessages } from "@/i18n/locales/settings";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Check,
  CircleAlert,
  CircleDashed,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Bot,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type { AppServices } from "@/app-services";
import { isReadAccessDenied } from "@/queries/read-state";
import type {
  AssistantConfigurationKeyState,
  AssistantConfigurationSetting,
  AssistantConfigurationSummary,
  AssistantModel,
} from "@/api/assistant-configuration-client";
import {
  cheapestOutputModelSuggestions,
  compatibleOutputModels,
  hasIncomparableOutputPricing,
  hasUnknownOutputPricing,
  outputPriceGroupLabel,
  type OutputModelTask,
} from "./output-model-options";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CredentialEntry,
  CredentialStatusBadge,
  formatConfiguredDate,
} from "@/features/service-credentials/credential-registry";
import { ModelCapabilityBadges } from "./model-capability-badges";
import { SettingsPanelSkeleton } from "@/components/admin/page-skeletons";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";

type ConfigurationServices = Pick<AppServices, "assistantConfiguration">;
type ConfigurationTab = "global" | "tenant";
const defaultMeetingModels = {
  transcription: "google/gemini-2.5-flash",
  summary: "deepseek/deepseek-v4-flash",
};

function failureMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function sameAllowedModels(
  left: string[] | null,
  right: string[] | null,
): boolean {
  if (left === null || right === null) return left === right;
  if (left.length !== right.length) return false;
  const normalizedLeft = [...left].sort();
  const normalizedRight = [...right].sort();
  return normalizedLeft.every(
    (model, index) => model === normalizedRight[index],
  );
}

function tenantName(
  tenantId: number,
  tenants: Array<{ id: number; name: string }>,
  t: ReturnType<typeof useMessages<typeof settingsMessages>>,
): string {
  return (
    tenants.find((tenant) => tenant.id === tenantId)?.name ??
    t("Tenant #%{id}", { id: tenantId })
  );
}

function keyState(
  state: AssistantConfigurationKeyState | undefined,
): keyof typeof settingsMessages {
  switch (state) {
    case "configured":
      return "Configurada";
    case "inherited":
      return "Heredada de global";
    default:
      return "Sin clave";
  }
}

/**
 * THESIS: configuración segura y operativa, no un panel técnico opaco.
 * OWN-WORLD: hereda el panel Savia con una superficie clara, bordes precisos y acento primario.
 * STORY: un administrador identifica el estado, reemplaza una clave y administra excepciones por tenant.
 * FIRST VIEWPORT: título de propósito, estado global y acción de guardar antes de la tabla de excepciones.
 * FORM: campos nativos, tablas de lectura rápida y confirmación solo para volver a heredar.
 */
export function AssistantConfigurationPanel({
  services,
  embedded = false,
  globalOnly = false,
  tenantId: fixedTenantId,
}: {
  services: ConfigurationServices;
  embedded?: boolean;
  globalOnly?: boolean;
  tenantId?: number;
}) {
  const t = useMessages(settingsMessages);
  const locale = intlLocale(useAppLocale());
  const client = services.assistantConfiguration;
  const [summary, setSummary] = useState<AssistantConfigurationSummary | null>(
    null,
  );
  const [tenants, setTenants] = useState<Array<{ id: number; name: string }>>(
    [],
  );
  const [models, setModels] = useState<AssistantModel[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [globalKey, setGlobalKey] = useState("");
  const [showGlobalKey, setShowGlobalKey] = useState(false);
  const [globalModel, setGlobalModel] = useState("");
  const [globalAllowedModels, setGlobalAllowedModels] = useState<
    string[] | null
  >(null);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [savingAllowedModels, setSavingAllowedModels] = useState(false);
  const [transcriptionModel, setTranscriptionModel] = useState("");
  const [summaryModel, setSummaryModel] = useState("");
  const [imageGenerationModel, setImageGenerationModel] = useState("");
  const [speechModel, setSpeechModel] = useState("");
  const [savingMeetingModels, setSavingMeetingModels] = useState(false);
  const [savingOutputModels, setSavingOutputModels] = useState(false);
  const [outputModelError, setOutputModelError] = useState<string | null>(null);
  const [outputModelNotice, setOutputModelNotice] = useState(false);
  const [meetingModelError, setMeetingModelError] = useState<string | null>(
    null,
  );
  const [meetingModelNotice, setMeetingModelNotice] = useState(false);
  const [confirmGlobalKeyClear, setConfirmGlobalKeyClear] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<number | undefined>(
    fixedTenantId,
  );
  const [tenantKey, setTenantKey] = useState("");
  const [clearTenantKey, setClearTenantKey] = useState(false);
  const [tenantModel, setTenantModel] = useState("");
  const [tenantAllowedModels, setTenantAllowedModels] = useState<
    string[] | null
  >(null);
  const [tenantTranscriptionModel, setTenantTranscriptionModel] = useState("");
  const [tenantSummaryModel, setTenantSummaryModel] = useState("");
  const [tenantImageGenerationModel, setTenantImageGenerationModel] =
    useState("");
  const [tenantSpeechModel, setTenantSpeechModel] = useState("");
  const [savingTenant, setSavingTenant] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<ConfigurationTab>(
    fixedTenantId === undefined ? "global" : "tenant",
  );
  const readGeneration = useRef(0);
  const savedSummaryRevision = useRef(0);
  const readScope = useRef({ client, globalOnly, fixedTenantId });
  if (
    readScope.current.client !== client ||
    readScope.current.globalOnly !== globalOnly ||
    readScope.current.fixedTenantId !== fixedTenantId
  ) {
    readScope.current = { client, globalOnly, fixedTenantId };
    readGeneration.current += 1;
  }

  const selectedOverride = useMemo(
    () =>
      summary?.tenants.find(
        (setting) => setting.tenantId === selectedTenantId,
      ) ?? null,
    [selectedTenantId, summary?.tenants],
  );

  const draftSnapshot = useRef("");
  draftSnapshot.current = JSON.stringify([
    globalKey,
    globalModel,
    transcriptionModel,
    summaryModel,
    imageGenerationModel,
    speechModel,
    tenantKey,
    tenantModel,
    globalAllowedModels,
    tenantAllowedModels,
    tenantTranscriptionModel,
    tenantSummaryModel,
    tenantImageGenerationModel,
    tenantSpeechModel,
    clearTenantKey,
    selectedTenantId,
  ]);
  const commitSavedSummary = (next: AssistantConfigurationSummary) => {
    savedSummaryRevision.current += 1;
    setSummary(next);
    setRefreshError(null);
  };

  const load = async ({ keepDraft = false }: { keepDraft?: boolean } = {}) => {
    const generation = ++readGeneration.current;
    const scope = readScope.current;
    const snapshot = draftSnapshot.current;
    const savedRevision = savedSummaryRevision.current;
    const preserveEdits = keepDraft && draftDirty;
    setLoading(true);
    if (summary === null) {
      setError(null);
      setAccessDenied(false);
      setRefreshError(null);
    }
    try {
      const [nextSummary, activeTenant] = await Promise.all([
        client.summary(),
        globalOnly || fixedTenantId !== undefined
          ? Promise.resolve({ tenants: [] })
          : client.activeTenant(),
      ]);
      if (
        generation !== readGeneration.current ||
        scope !== readScope.current ||
        savedRevision !== savedSummaryRevision.current
      )
        return;
      setRefreshError(null);
      setAccessDenied(false);
      if (preserveEdits || draftSnapshot.current !== snapshot) return;
      setSummary(nextSummary);
      const accessibleTenants = nextSummary.manageableTenantIds
        ? activeTenant.tenants.filter((tenant) =>
            nextSummary.manageableTenantIds!.includes(tenant.id),
          )
        : activeTenant.tenants;
      setTenants(accessibleTenants);
      if (nextSummary.canManageGlobal === false || fixedTenantId !== undefined)
        setActiveTab("tenant");
      setGlobalModel(nextSummary.global?.model ?? "");
      setGlobalAllowedModels(nextSummary.global?.allowedModels ?? null);
      setTranscriptionModel(nextSummary.global?.transcriptionModel ?? "");
      setSummaryModel(nextSummary.global?.summaryModel ?? "");
      setImageGenerationModel(nextSummary.global?.imageGenerationModel ?? "");
      setSpeechModel(nextSummary.global?.speechModel ?? "");
      if (selectedTenantId !== undefined) {
        const setting = nextSummary.tenants.find(
          (entry) => entry.tenantId === selectedTenantId,
        );
        setTenantModel(setting?.model ?? "");
        setTenantAllowedModels(setting?.allowedModels ?? null);
        setTenantImageGenerationModel(setting?.imageGenerationModel ?? "");
        setTenantSpeechModel(setting?.speechModel ?? "");
      }
      const soleAccessibleTenant =
        accessibleTenants.length === 1 ? accessibleTenants[0] : undefined;
      if (selectedTenantId === undefined && soleAccessibleTenant) {
        const setting = nextSummary.tenants.find(
          (entry) => entry.tenantId === soleAccessibleTenant.id,
        );
        setSelectedTenantId(soleAccessibleTenant.id);
        setTenantModel(setting?.model ?? "");
        setTenantAllowedModels(setting?.allowedModels ?? null);
        setTenantImageGenerationModel(setting?.imageGenerationModel ?? "");
        setTenantSpeechModel(setting?.speechModel ?? "");
      } else if (
        selectedTenantId === undefined &&
        accessibleTenants[0] !== undefined
      ) {
        setSelectedTenantId(accessibleTenants[0].id);
        setTenantModel(
          nextSummary.tenants.find(
            (entry) => entry.tenantId === accessibleTenants[0].id,
          )?.model ?? "",
        );
        setTenantAllowedModels(
          nextSummary.tenants.find(
            (entry) => entry.tenantId === accessibleTenants[0].id,
          )?.allowedModels ?? null,
        );
        const setting = nextSummary.tenants.find(
          (entry) => entry.tenantId === accessibleTenants[0].id,
        );
        setTenantImageGenerationModel(setting?.imageGenerationModel ?? "");
        setTenantSpeechModel(setting?.speechModel ?? "");
      }
    } catch (exception) {
      if (generation !== readGeneration.current || scope !== readScope.current)
        return;
      // A same-scope denial can reflect access revoked after a save.
      if (isReadAccessDenied(exception)) {
        setAccessDenied(true);
        setSummary(null);
        setTenants([]);
        setGlobalKey("");
        setShowGlobalKey(false);
        setGlobalModel("");
        setGlobalAllowedModels(null);
        setTranscriptionModel("");
        setSummaryModel("");
        setImageGenerationModel("");
        setSpeechModel("");
        setSelectedTenantId(fixedTenantId);
        setTenantKey("");
        setClearTenantKey(false);
        setTenantModel("");
        setTenantAllowedModels(null);
        setTenantTranscriptionModel("");
        setTenantSummaryModel("");
        setTenantImageGenerationModel("");
        setTenantSpeechModel("");
        setError(null);
        setRefreshError(null);
      } else if (savedRevision === savedSummaryRevision.current) {
        const message = failureMessage(
          exception,
          t("No fue posible cargar la configuración."),
        );
        if (summary === null) setError(message);
        else setRefreshError(message);
      }
    } finally {
      if (generation === readGeneration.current && scope === readScope.current)
        setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [client, fixedTenantId, globalOnly]);

  const draftDirty = Boolean(
    globalKey ||
    tenantKey ||
    clearTenantKey ||
    transcriptionModel !== (summary?.global?.transcriptionModel ?? "") ||
    summaryModel !== (summary?.global?.summaryModel ?? "") ||
    imageGenerationModel !== (summary?.global?.imageGenerationModel ?? "") ||
    speechModel !== (summary?.global?.speechModel ?? "") ||
    globalModel !== (summary?.global?.model ?? "") ||
    !sameAllowedModels(
      globalAllowedModels,
      summary?.global?.allowedModels ?? null,
    ) ||
    tenantModel !== (selectedOverride?.model ?? "") ||
    !sameAllowedModels(
      tenantAllowedModels,
      selectedOverride?.allowedModels ?? null,
    ) ||
    tenantTranscriptionModel !== (selectedOverride?.transcriptionModel ?? "") ||
    tenantSummaryModel !== (selectedOverride?.summaryModel ?? "") ||
    tenantImageGenerationModel !==
      (selectedOverride?.imageGenerationModel ?? "") ||
    tenantSpeechModel !== (selectedOverride?.speechModel ?? ""),
  );
  const remoteGlobal = useRealtimeRefresh({
    topics: ["settings"],
    tenantId: 0,
    blocked:
      draftDirty ||
      savingGlobal ||
      savingAllowedModels ||
      savingTenant ||
      savingMeetingModels ||
      savingOutputModels,
    refresh: load,
  });
  const remoteTenant = useRealtimeRefresh({
    topics: ["settings"],
    tenantId: selectedTenantId,
    enabled: selectedTenantId !== undefined && selectedTenantId !== 0,
    blocked:
      draftDirty ||
      savingGlobal ||
      savingAllowedModels ||
      savingTenant ||
      savingMeetingModels ||
      savingOutputModels,
    refresh: load,
  });

  useEffect(() => {
    setTenantTranscriptionModel(selectedOverride?.transcriptionModel ?? "");
    setTenantSummaryModel(selectedOverride?.summaryModel ?? "");
    setTenantImageGenerationModel(selectedOverride?.imageGenerationModel ?? "");
    setTenantSpeechModel(selectedOverride?.speechModel ?? "");
    setTenantAllowedModels(selectedOverride?.allowedModels ?? null);
  }, [
    selectedTenantId,
    selectedOverride?.transcriptionModel,
    selectedOverride?.summaryModel,
    selectedOverride?.imageGenerationModel,
    selectedOverride?.speechModel,
    selectedOverride?.allowedModels,
  ]);

  useEffect(() => {
    let current = true;
    if (activeTab === "tenant" && selectedTenantId === undefined) {
      setCatalogLoading(false);
      return;
    }
    setModels([]);
    setCatalogLoading(true);
    setCatalogError(null);
    void client
      .models(activeTab === "tenant" ? selectedTenantId : undefined)
      .then((next) => {
        if (current) {
          setModels(next);
          setCatalogError(null);
          setCatalogLoading(false);
        }
      })
      .catch(() => {
        if (current) {
          setCatalogError("No se pudo cargar el catálogo de modelos.");
          setCatalogLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [client, activeTab, selectedTenantId]);

  const selectTenant = (tenantId: number) => {
    const override = summary?.tenants.find(
      (setting) => setting.tenantId === tenantId,
    );
    setSelectedTenantId(tenantId);
    setTenantModel(override?.model ?? "");
    setTenantAllowedModels(override?.allowedModels ?? null);
    setTenantImageGenerationModel(override?.imageGenerationModel ?? "");
    setTenantSpeechModel(override?.speechModel ?? "");
    setTenantKey("");
    setClearTenantKey(false);
    setNotice(null);
    setActiveTab("tenant");
  };

  const saveGlobal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isCustomGlobalKeyConfigured && !globalKey.trim()) {
      setError("Debes ingresar una clave de OpenRouter antes de guardar.");
      return;
    }
    setSavingGlobal(true);
    setError(null);
    setNotice(null);
    try {
      const next = await client.saveGlobal({
        ...(globalKey.trim() ? { apiKey: globalKey.trim() } : {}),
        model: globalModel.trim() || null,
        allowedModels: globalAllowedModels,
      });
      commitSavedSummary(next);
      setGlobalAllowedModels(next.global?.allowedModels ?? null);
      setGlobalKey("");
      setNotice("Configuración global guardada.");
      try {
        setModels(await client.models());
        setCatalogError(null);
      } catch {}
    } catch (exception) {
      setError(
        failureMessage(
          exception,
          t("No fue posible guardar la configuración global."),
        ),
      );
    } finally {
      setSavingGlobal(false);
    }
  };

  const saveAllowedModels = async () => {
    if (!summary) return;
    setSavingAllowedModels(true);
    setError(null);
    setNotice(null);
    try {
      const next = await client.saveGlobal({
        allowedModels: globalAllowedModels,
      });
      commitSavedSummary(next);
      setGlobalAllowedModels(next.global?.allowedModels ?? globalAllowedModels);
      setNotice("Modelos habilitados guardados.");
    } catch (exception) {
      setError(
        failureMessage(
          exception,
          t("No fue posible guardar los modelos habilitados."),
        ),
      );
    } finally {
      setSavingAllowedModels(false);
    }
  };

  const transcriptionRouting = (
    selected: string,
    saved?: AssistantConfigurationSetting | null,
  ) => {
    const id = selected.trim();
    const endpoint =
      models.find((model) => model.id === id)?.transcriptionEndpoint ??
      (id && id === saved?.transcriptionModel
        ? saved.transcriptionEndpoint
        : undefined);
    return endpoint ? { transcriptionEndpoint: endpoint } : {};
  };

  const saveMeetingModels = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!summary) return;
    setSavingMeetingModels(true);
    setMeetingModelError(null);
    setMeetingModelNotice(false);
    try {
      const next = await client.saveGlobal({
        transcriptionModel: transcriptionModel.trim() || null,
        ...transcriptionRouting(transcriptionModel, summary.global),
        summaryModel: summaryModel.trim() || null,
      });
      commitSavedSummary(next);
      setTranscriptionModel(next.global?.transcriptionModel ?? "");
      setSummaryModel(next.global?.summaryModel ?? "");
      setMeetingModelNotice(true);
    } catch (exception) {
      setMeetingModelError(
        failureMessage(exception, t("Could not save meeting models.")),
      );
    } finally {
      setSavingMeetingModels(false);
    }
  };

  const saveOutputModels = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!summary) return;
    setSavingOutputModels(true);
    setOutputModelError(null);
    setOutputModelNotice(false);
    try {
      const next = await client.saveGlobal({
        imageGenerationModel: imageGenerationModel.trim() || null,
        speechModel: speechModel.trim() || null,
      });
      commitSavedSummary(next);
      setImageGenerationModel(next.global?.imageGenerationModel ?? "");
      setSpeechModel(next.global?.speechModel ?? "");
      setOutputModelNotice(true);
    } catch (exception) {
      setOutputModelError(
        failureMessage(exception, t("Could not save output models.")),
      );
    } finally {
      setSavingOutputModels(false);
    }
  };

  const clearGlobalKey = async () => {
    setSavingGlobal(true);
    setError(null);
    setNotice(null);
    try {
      const next = await client.saveGlobal({
        clearApiKey: true,
        model: globalModel.trim() || null,
      });
      commitSavedSummary(next);
      setGlobalKey("");
      setConfirmGlobalKeyClear(false);
      setNotice("Clave global eliminada.");
    } catch (exception) {
      setError(
        failureMessage(
          exception,
          t("No fue posible eliminar la clave global."),
        ),
      );
    } finally {
      setSavingGlobal(false);
    }
  };

  const saveTenant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selectedTenantId === undefined || !summary) return;
    setSavingTenant(true);
    setError(null);
    setNotice(null);
    try {
      const next = await client.saveTenantOverride(selectedTenantId, {
        ...(clearTenantKey
          ? { clearApiKey: true }
          : tenantKey.trim()
            ? { apiKey: tenantKey.trim() }
            : {}),
        model: tenantModel.trim() || null,
        allowedModels: tenantAllowedModels,
        transcriptionModel: tenantTranscriptionModel.trim() || null,
        ...transcriptionRouting(tenantTranscriptionModel, selectedOverride),
        summaryModel: tenantSummaryModel.trim() || null,
        imageGenerationModel: tenantImageGenerationModel.trim() || null,
        speechModel: tenantSpeechModel.trim() || null,
      });
      commitSavedSummary(next);
      setTenantKey("");
      setClearTenantKey(false);
      try {
        setModels(await client.models(selectedTenantId));
        setCatalogError(null);
      } catch {
        setCatalogError("No se pudo cargar el catálogo de modelos.");
      }
      setNotice(
        t("Configuración de %{tenant} guardada.", {
          tenant: tenantName(selectedTenantId, tenants, t),
        }),
      );
    } catch (exception) {
      setError(
        failureMessage(exception, t("No fue posible guardar el override.")),
      );
    } finally {
      setSavingTenant(false);
    }
  };

  const clearOverride = async () => {
    if (!pendingDeletion) return;
    setDeleting(true);
    setError(null);
    try {
      await client.clearTenantOverride(pendingDeletion);
      const next = await client.summary();
      commitSavedSummary(next);
      setTenantKey("");
      setClearTenantKey(false);
      setTenantModel("");
      setTenantAllowedModels(null);
      setTenantTranscriptionModel("");
      setTenantSummaryModel("");
      setTenantImageGenerationModel("");
      setTenantSpeechModel("");
      setNotice(
        t("%{tenant} vuelve a heredar la configuración global.", {
          tenant: tenantName(pendingDeletion, tenants, t),
        }),
      );
      setPendingDeletion(null);
    } catch (exception) {
      setError(
        failureMessage(exception, t("No fue posible borrar el override.")),
      );
    } finally {
      setDeleting(false);
    }
  };

  if (loading && summary === null) {
    if (embedded) {
      return <SettingsPanelSkeleton className="py-2" />;
    }
    return (
      <main className="mx-auto w-full max-w-6xl py-6">
        <SettingsPanelSkeleton />
      </main>
    );
  }

  if (accessDenied) {
    const denied = (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>
          {t(
            "Only platform or tenant administrators can access this configuration.",
          )}
        </AlertDescription>
      </Alert>
    );
    if (embedded) return denied;
    return <main className="mx-auto w-full max-w-3xl py-10">{denied}</main>;
  }

  const canManageGlobal =
    summary?.canManageGlobal !== false && fixedTenantId === undefined;
  const showTenantConfiguration = !globalOnly;
  const visibleTenantSettings = (summary?.tenants ?? []).filter(
    (setting) =>
      fixedTenantId === undefined || setting.tenantId === fixedTenantId,
  );
  const globalKeyState = summary?.global?.keyState ?? "not_configured";
  const isCustomGlobalKeyConfigured =
    summary?.global?.keyState === "configured";

  const globalForm = (
    <form className="grid max-w-3xl gap-4" onSubmit={saveGlobal}>
      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="assistant-global-key">{t("Clave OpenRouter")}</Label>
          {isCustomGlobalKeyConfigured && summary?.global?.updatedAt ? (
            <span className="text-xs text-muted-foreground">
              {t("Configurada el")}{" "}
              {formatConfiguredDate(summary.global.updatedAt, locale)}
            </span>
          ) : null}
        </div>
        <div className="relative min-w-0">
          <Input
            id="assistant-global-key"
            type={showGlobalKey ? "text" : "password"}
            autoComplete="new-password"
            value={globalKey}
            onChange={(event) => setGlobalKey(event.target.value)}
            className="h-11 pr-12"
            placeholder={
              isCustomGlobalKeyConfigured
                ? t("•••••••••••••••• (dejar en blanco para conservar)")
                : t("Ingresa tu clave de OpenRouter (sk-or-v1-...)")
            }
          />
          <button
            type="button"
            onClick={() => setShowGlobalKey(!showGlobalKey)}
            className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={showGlobalKey ? t("Ocultar clave") : t("Mostrar clave")}
          >
            {showGlobalKey ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
          </button>
        </div>
        {isCustomGlobalKeyConfigured ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200">
            <span className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              {t("Clave personalizada guardada y cifrada")}
            </span>
            {summary?.global?.updatedAt ? (
              <span className="text-emerald-700 dark:text-emerald-400">
                {t("• Configurada el")}{" "}
                {formatConfiguredDate(summary.global.updatedAt, locale)}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <CircleAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>{t("Clave obligatoria requerida:")}</strong>{" "}
              {t(
                "Debes ingresar tu clave de OpenRouter para habilitar el asistente de IA.",
              )}
            </span>
          </div>
        )}
      </div>
      <ModelInput
        id="assistant-global-model"
        label={t("Modelo global")}
        value={globalModel}
        onChange={setGlobalModel}
        models={models.filter((model) => model.supportsTools !== false)}
        fallbackModel={
          summary?.deployment?.model || "deepseek/deepseek-v4-flash"
        }
        fallbackLabel={t("Modelo predeterminado")}
      />
      <AllowedModelsSelector
        models={models}
        allowedModels={globalAllowedModels ?? []}
        onChange={setGlobalAllowedModels}
        loading={catalogLoading}
        disabled={Boolean(catalogError) || savingGlobal || savingAllowedModels}
        onSave={saveAllowedModels}
        saving={savingAllowedModels}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={savingGlobal || savingMeetingModels || savingAllowedModels}
          className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
        >
          {savingGlobal ? <LoaderCircle className="animate-spin" /> : null}
          {!savingGlobal ? <Save aria-hidden="true" /> : null}
          <span className="sr-only sm:not-sr-only">{t("Guardar")}</span>
        </Button>
        {isCustomGlobalKeyConfigured ? (
          <Button
            type="button"
            variant="outline"
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            disabled={
              savingGlobal || savingMeetingModels || savingAllowedModels
            }
            onClick={() => setConfirmGlobalKeyClear(true)}
          >
            <Trash2 aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">
              {t("Eliminar clave")}
            </span>
          </Button>
        ) : null}
      </div>
    </form>
  );

  const meetingModelsForm = (
    <form className="grid max-w-3xl gap-4" onSubmit={saveMeetingModels}>
      <p className="text-sm text-muted-foreground">
        {t(
          "Uses the configured OpenRouter key. Leave a model blank to use its default.",
        )}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid min-w-0 gap-2">
          <ModelInput
            id="meeting-transcription-model"
            label={t("Transcription model")}
            value={transcriptionModel}
            onChange={(value) => {
              setTranscriptionModel(value);
              setMeetingModelNotice(false);
            }}
            models={models.filter(
              (model) =>
                model.transcriptionEndpoint ||
                (model.modalities?.audio && model.modalities?.text),
            )}
            disabled={savingMeetingModels}
            fallbackModel={
              summary?.deployment?.transcriptionModel ??
              defaultMeetingModels.transcription
            }
            catalogDescription={t(
              "Use a model compatible with OpenRouter audio transcription (provider/model).",
            )}
          />
          <p
            id="meeting-transcription-help"
            className="text-xs text-muted-foreground"
          >
            {t(
              "Use a model compatible with OpenRouter audio transcription (provider/model).",
            )}
          </p>
        </div>
        <div className="grid min-w-0 gap-2">
          <ModelInput
            id="meeting-summary-model"
            label={t("Summary model")}
            value={summaryModel}
            onChange={(value) => {
              setSummaryModel(value);
              setMeetingModelNotice(false);
            }}
            models={models.filter((model) => model.modalities?.text !== false)}
            disabled={savingMeetingModels}
            fallbackModel={
              summary?.global?.model ??
              summary?.deployment?.summaryModel ??
              summary?.deployment?.model ??
              defaultMeetingModels.summary
            }
            catalogDescription={t(
              "Use a text model for meeting notes. Default: the effective assistant model.",
            )}
          />
          <p
            id="meeting-summary-help"
            className="text-xs text-muted-foreground"
          >
            {t(
              "Use a text model for meeting notes. Default: the effective assistant model.",
            )}
          </p>
        </div>
      </div>
      {meetingModelError ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>{meetingModelError}</AlertDescription>
        </Alert>
      ) : null}
      {meetingModelNotice ? (
        <p className="text-sm text-primary" role="status">
          {t("Meeting models saved.")}
        </p>
      ) : null}
      <div>
        <Button
          type="submit"
          disabled={savingMeetingModels || savingGlobal || summary === null}
          className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
        >
          {savingMeetingModels ? (
            <LoaderCircle className="animate-spin" />
          ) : null}
          {!savingMeetingModels ? <Save aria-hidden="true" /> : null}
          <span className="sr-only sm:not-sr-only">{t("Save models")}</span>
        </Button>
      </div>
    </form>
  );

  const outputModelsForm = (
    <form className="grid max-w-3xl gap-4" onSubmit={saveOutputModels}>
      <p className="text-sm text-muted-foreground">
        {t(
          "Choose OpenRouter models for image generation and speech output. Blank global values leave generation unconfigured.",
        )}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <OutputModelSetting
          id="image-generation-model"
          label={t("Image generation model")}
          task="image"
          value={imageGenerationModel}
          onChange={(value) => {
            setImageGenerationModel(value);
            setOutputModelNotice(false);
          }}
          models={models}
          fallbackLabel={t("Unconfigured model")}
          disabled={savingOutputModels}
        />
        <OutputModelSetting
          id="speech-generation-model"
          label={t("Speech generation model")}
          task="speech"
          value={speechModel}
          onChange={(value) => {
            setSpeechModel(value);
            setOutputModelNotice(false);
          }}
          models={models}
          fallbackLabel={t("Unconfigured model")}
          disabled={savingOutputModels}
        />
      </div>
      {outputModelError ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>{outputModelError}</AlertDescription>
        </Alert>
      ) : null}
      {outputModelNotice ? (
        <p className="text-sm text-primary" role="status">
          {t("Output models saved.")}
        </p>
      ) : null}
      <div>
        <Button
          type="submit"
          disabled={savingOutputModels || savingGlobal || summary === null}
          className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
        >
          {savingOutputModels ? (
            <LoaderCircle className="animate-spin" />
          ) : null}
          {!savingOutputModels ? <Save aria-hidden="true" /> : null}
          <span className="sr-only sm:not-sr-only">
            {t("Save output models")}
          </span>
        </Button>
      </div>
    </form>
  );

  const panel = (
    <>
      {catalogError ? (
        <Alert>
          <CircleAlert />
          <AlertDescription>
            {t("No se pudo cargar el catálogo de modelos.")}
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>
            {Object.hasOwn(settingsMessages, error)
              ? t(error as keyof typeof settingsMessages)
              : error}
          </AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <p
          className="flex items-center gap-2 text-sm text-primary"
          role="status"
        >
          <CheckCircle2 className="size-4" />{" "}
          {Object.hasOwn(settingsMessages, notice)
            ? t(notice as keyof typeof settingsMessages)
            : notice}
        </p>
      ) : null}
      <RemoteChangesNotice
        changed={remoteGlobal.changed || remoteTenant.changed}
        reload={async () => {
          setGlobalKey("");
          setTenantKey("");
          setClearTenantKey(false);
          await remoteGlobal.reload();
          await remoteTenant.reload();
        }}
      />
      {summary ? (
        <ReadRefreshStatus
          refreshing={loading}
          error={refreshError ?? undefined}
          onRetry={() => void load({ keepDraft: true })}
        />
      ) : null}
      {embedded && globalOnly ? (
        <>
          <CredentialEntry
            title="OpenRouter"
            description={t(
              "AI assistant: platform-wide default key and model.",
            )}
            descriptionAsTooltip
            requirement="required"
            status={
              <CredentialStatusBadge
                configured={globalKeyState === "configured"}
                label={t(keyState(globalKeyState))}
              />
            }
          >
            {globalForm}
          </CredentialEntry>
          <CredentialEntry
            title={t("Meeting recordings")}
            description={t(
              "OpenRouter models for transcription and meeting summaries.",
            )}
            requirement="optional"
          >
            {meetingModelsForm}
          </CredentialEntry>
          <CredentialEntry
            title={t("Image and voice generation")}
            description={t(
              "OpenRouter models for images and speech generation.",
            )}
            requirement="optional"
          >
            {outputModelsForm}
          </CredentialEntry>
        </>
      ) : (
        <Tabs
          className="gap-4"
          onValueChange={(value) => setActiveTab(value as ConfigurationTab)}
          value={activeTab}
        >
          <TabsList className="[&>[role=tab]]:min-h-11">
            {canManageGlobal ? (
              <TabsTrigger value="global">{t("Global")}</TabsTrigger>
            ) : null}
            {showTenantConfiguration ? (
              <TabsTrigger value="tenant">
                {t("Por organización")}
                {visibleTenantSettings.length > 0 ? (
                  <Badge className="ml-1.5" variant="outline">
                    {visibleTenantSettings.length}
                  </Badge>
                ) : null}
              </TabsTrigger>
            ) : null}
          </TabsList>

          {canManageGlobal ? (
            <TabsContent value="global">
              <Card>
                <CardHeader className="flex-col items-start gap-3 space-y-0 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-6">
                  <div>
                    <CardTitle>{t("Global")}</CardTitle>
                    {isCustomGlobalKeyConfigured &&
                    summary?.global?.updatedAt ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("Configurada el")}{" "}
                        {formatConfiguredDate(summary.global.updatedAt, locale)}
                      </p>
                    ) : null}
                  </div>
                  <Badge
                    variant={
                      globalKeyState === "configured"
                        ? "default"
                        : globalKeyState === "deployment_fallback"
                          ? "secondary"
                          : "outline"
                    }
                  >
                    {t(keyState(globalKeyState))}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-4">{globalForm}</CardContent>
              </Card>
              <section
                className="mt-6 space-y-4"
                aria-labelledby="meeting-models-heading"
              >
                <h2
                  id="meeting-models-heading"
                  className="text-lg font-semibold"
                >
                  {t("Meeting recordings")}
                </h2>
                {meetingModelsForm}
              </section>
              <section
                className="mt-6 space-y-4"
                aria-labelledby="output-models-heading"
              >
                <h2
                  id="output-models-heading"
                  className="text-lg font-semibold"
                >
                  {t("Image and voice generation")}
                </h2>
                {outputModelsForm}
              </section>
            </TabsContent>
          ) : null}

          {showTenantConfiguration ? (
            <TabsContent value="tenant">
              {visibleTenantSettings.length ? (
                <div className="overflow-x-auto rounded-xl border bg-card">
                  <Table stackOnMobile>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead>{t("Organización")}</TableHead>
                        <TableHead>{t("Clave")}</TableHead>
                        <TableHead>{t("Modelo")}</TableHead>
                        <TableHead className="text-right">
                          {t("Acciones")}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleTenantSettings.map((setting) => {
                        const tenantId = setting.tenantId!;
                        return (
                          <TableRow key={tenantId}>
                            <TableCell
                              mobileLabel={t("Organización")}
                              className="font-medium"
                            >
                              {tenantName(tenantId, tenants, t)}
                            </TableCell>
                            <TableCell mobileLabel={t("Clave")}>
                              <div>
                                <span>{t(keyState(setting.keyState))}</span>
                                {setting.keyState === "configured" &&
                                setting.updatedAt ? (
                                  <p className="text-[11px] text-muted-foreground">
                                    {t("Configurada el")}{" "}
                                    {formatConfiguredDate(
                                      setting.updatedAt,
                                      locale,
                                    )}
                                  </p>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell
                              mobileLabel={t("Modelo")}
                              className="max-w-56 truncate text-muted-foreground"
                            >
                              {setting.model ?? t("Hereda global")}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="max-md:size-11 max-md:p-0 max-md:has-[>svg]:px-0"
                                  onClick={() => selectTenant(tenantId)}
                                >
                                  <Pencil aria-hidden="true" />
                                  <span className="sr-only md:not-sr-only">
                                    {t("Editar")}
                                  </span>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="max-md:size-11 max-md:p-0 max-md:has-[>svg]:px-0"
                                  onClick={() => {
                                    setActiveTab("tenant");
                                    setPendingDeletion(tenantId);
                                  }}
                                >
                                  <RotateCcw aria-hidden="true" />
                                  <span className="sr-only md:not-sr-only">
                                    {t("Volver a heredar")}
                                  </span>
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("Sin overrides.")}
                </p>
              )}

              <form
                className="mt-5 grid max-w-3xl gap-4 rounded-xl border bg-card p-5 sm:p-6"
                onSubmit={saveTenant}
              >
                {fixedTenantId === undefined && tenants.length !== 1 ? (
                  <div className="grid gap-2">
                    <Label htmlFor="assistant-tenant">{t("Tenant")}</Label>
                    <select
                      id="assistant-tenant"
                      className="border-input focus-visible:border-ring focus-visible:ring-ring/50 h-9 rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px]"
                      value={selectedTenantId ?? ""}
                      onChange={(event) =>
                        selectTenant(Number(event.target.value))
                      }
                    >
                      <option value="" disabled>
                        {t("Selecciona una organización")}
                      </option>
                      {tenants.map((tenant) => (
                        <option key={tenant.id} value={tenant.id}>
                          {tenant.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="assistant-tenant-key">
                      {t("Clave de organización")}
                    </Label>
                    {selectedOverride?.keyState === "configured" &&
                    selectedOverride.updatedAt ? (
                      <span className="text-xs text-muted-foreground">
                        {t("Configurada el")}{" "}
                        {formatConfiguredDate(
                          selectedOverride.updatedAt,
                          locale,
                        )}
                      </span>
                    ) : null}
                  </div>
                  <Input
                    id="assistant-tenant-key"
                    type="password"
                    autoComplete="new-password"
                    value={tenantKey}
                    onChange={(event) => setTenantKey(event.target.value)}
                    placeholder={
                      selectedOverride?.keyState === "configured"
                        ? t("•••••••••••••••• (dejar en blanco para conservar)")
                        : t("Hereda global")
                    }
                    disabled={selectedTenantId === undefined || clearTenantKey}
                  />
                  {selectedOverride?.keyState === "configured" ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200">
                      <span className="flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        {t("Clave de organización guardada y cifrada")}
                      </span>
                      {selectedOverride.updatedAt ? (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {t("• Configurada el")}{" "}
                          {formatConfiguredDate(
                            selectedOverride.updatedAt,
                            locale,
                          )}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {selectedOverride?.keyState === "configured" ? (
                    <label
                      className="flex items-center gap-2 text-sm text-muted-foreground"
                      htmlFor="assistant-tenant-inherit-key"
                    >
                      <input
                        id="assistant-tenant-inherit-key"
                        type="checkbox"
                        checked={clearTenantKey}
                        onChange={(event) => {
                          setClearTenantKey(event.target.checked);
                          if (event.target.checked) setTenantKey("");
                        }}
                      />
                      {t("Heredar clave global")}
                    </label>
                  ) : null}
                </div>
                <ModelInput
                  id="assistant-tenant-model"
                  label={t("Modelo del tenant")}
                  value={tenantModel}
                  onChange={setTenantModel}
                  models={models.filter(
                    (model) => model.supportsTools !== false,
                  )}
                  fallbackModel={
                    summary?.global?.model || summary?.deployment?.model
                  }
                  fallbackLabel={
                    summary?.global?.model
                      ? t("Hereda de global")
                      : t("Modelo predeterminado")
                  }
                  disabled={selectedTenantId === undefined}
                />
                <div className="grid gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
                  <label
                    className="flex min-h-11 items-center gap-2 text-sm"
                    htmlFor="assistant-tenant-inherit-models"
                  >
                    <input
                      id="assistant-tenant-inherit-models"
                      type="checkbox"
                      checked={tenantAllowedModels === null}
                      disabled={selectedTenantId === undefined || savingTenant}
                      onChange={(event) =>
                        setTenantAllowedModels(
                          event.target.checked
                            ? null
                            : (selectedOverride?.allowedModels ??
                                summary?.global?.allowedModels ??
                                []),
                        )
                      }
                    />
                    {t("Inherit enabled models from global")}
                  </label>
                  <AllowedModelsSelector
                    models={models}
                    allowedModels={
                      tenantAllowedModels ??
                      summary?.global?.allowedModels ??
                      []
                    }
                    onChange={setTenantAllowedModels}
                    loading={catalogLoading}
                    disabled={
                      tenantAllowedModels === null ||
                      selectedTenantId === undefined ||
                      savingTenant ||
                      Boolean(catalogError)
                    }
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  {t(
                    "Uses the configured OpenRouter key. Leave a model blank to use its default.",
                  )}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <ModelInput
                    id="tenant-transcription-model"
                    label={t("Transcription model")}
                    value={tenantTranscriptionModel}
                    onChange={setTenantTranscriptionModel}
                    models={models.filter(
                      (model) =>
                        model.transcriptionEndpoint ||
                        (model.modalities?.audio && model.modalities?.text),
                    )}
                    fallbackModel={
                      summary?.global?.transcriptionModel ??
                      summary?.deployment?.transcriptionModel
                    }
                    catalogDescription={t(
                      "Use a model compatible with OpenRouter audio transcription (provider/model).",
                    )}
                    disabled={
                      selectedTenantId === undefined ||
                      savingTenant ||
                      summary === null
                    }
                  />
                  <ModelInput
                    id="tenant-summary-model"
                    label={t("Summary model")}
                    value={tenantSummaryModel}
                    onChange={setTenantSummaryModel}
                    models={models.filter(
                      (model) => model.modalities?.text !== false,
                    )}
                    fallbackModel={
                      (summary?.global?.summaryModel ?? tenantModel) ||
                      summary?.global?.model ||
                      summary?.deployment?.model
                    }
                    catalogDescription={t(
                      "Use a text model for meeting notes. Default: the effective assistant model.",
                    )}
                    disabled={
                      selectedTenantId === undefined ||
                      savingTenant ||
                      summary === null
                    }
                  />
                </div>
                <div className="grid gap-4 rounded-lg border border-border/70 p-4">
                  <h3 className="font-medium">
                    {t("Image and voice generation")}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {t("Leave blank to inherit the global model.")}
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <OutputModelSetting
                      id="tenant-image-generation-model"
                      label={t("Image generation model")}
                      task="image"
                      value={tenantImageGenerationModel}
                      onChange={setTenantImageGenerationModel}
                      models={models}
                      fallbackModel={
                        summary?.global?.imageGenerationModel ?? undefined
                      }
                      fallbackLabel={t("Hereda global")}
                      disabled={selectedTenantId === undefined || savingTenant}
                    />
                    <OutputModelSetting
                      id="tenant-speech-generation-model"
                      label={t("Speech generation model")}
                      task="speech"
                      value={tenantSpeechModel}
                      onChange={setTenantSpeechModel}
                      models={models}
                      fallbackModel={summary?.global?.speechModel ?? undefined}
                      fallbackLabel={t("Hereda global")}
                      disabled={selectedTenantId === undefined || savingTenant}
                    />
                  </div>
                </div>
                <div>
                  <Button
                    type="submit"
                    disabled={
                      selectedTenantId === undefined ||
                      savingTenant ||
                      summary === null
                    }
                    className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                  >
                    {savingTenant ? (
                      <LoaderCircle className="animate-spin" />
                    ) : null}
                    {!savingTenant ? <Save aria-hidden="true" /> : null}
                    <span className="sr-only sm:not-sr-only">
                      {t("Guardar")}
                    </span>
                  </Button>
                </div>
              </form>
            </TabsContent>
          ) : null}
        </Tabs>
      )}

      <Dialog
        open={pendingDeletion !== null}
        onOpenChange={(open) => !open && setPendingDeletion(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Volver a heredar")}</DialogTitle>
            <DialogDescription>
              {pendingDeletion
                ? t("%{tenant} vuelve a heredar la configuración global.", {
                    tenant: tenantName(pendingDeletion, tenants, t),
                  })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              onClick={() => setPendingDeletion(null)}
              disabled={deleting}
            >
              <X aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{t("Cancelar")}</span>
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              onClick={() => void clearOverride()}
              disabled={deleting}
            >
              {deleting ? <LoaderCircle className="animate-spin" /> : null}
              {!deleting ? <RotateCcw aria-hidden="true" /> : null}
              <span className="sr-only sm:not-sr-only">{t("Confirmar")}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmGlobalKeyClear}
        onOpenChange={setConfirmGlobalKeyClear}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Eliminar clave global")}</DialogTitle>
            <DialogDescription>
              {t(
                "Se eliminará la clave global guardada. El asistente de IA requerirá que configures una nueva clave para poder operar.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              onClick={() => setConfirmGlobalKeyClear(false)}
              disabled={savingGlobal}
            >
              <X aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{t("Cancelar")}</span>
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              onClick={() => void clearGlobalKey()}
              disabled={savingGlobal}
            >
              {savingGlobal ? <LoaderCircle className="animate-spin" /> : null}
              {!savingGlobal ? <Trash2 aria-hidden="true" /> : null}
              <span className="sr-only sm:not-sr-only">
                {t("Confirmar eliminación")}
              </span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  if (embedded) return panel;

  return (
    <main className="mx-auto w-full max-w-6xl pb-12">
      <header className="py-6">
        <div className="flex items-center gap-2 text-sm font-medium text-primary">
          <Bot className="size-4" /> {t("Administración")}
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {t("Configuración de IA")}
        </h1>
      </header>
      {panel}
    </main>
  );
}

export function AssistantConfigurationPage({
  services,
}: {
  services: ConfigurationServices;
}) {
  return <AssistantConfigurationPanel services={services} />;
}

function OutputModelSetting({
  id,
  label,
  task,
  value,
  onChange,
  models,
  fallbackModel,
  fallbackLabel,
  disabled,
}: {
  id: string;
  label: string;
  task: OutputModelTask;
  value: string;
  onChange(value: string): void;
  models: AssistantModel[];
  fallbackModel?: string;
  fallbackLabel: string;
  disabled: boolean;
}) {
  const t = useMessages(settingsMessages);
  const locale = intlLocale(useAppLocale());
  const compatibleModels = compatibleOutputModels(models, task);
  const suggestions = cheapestOutputModelSuggestions(models, task);
  const hasUnknownPricing = hasUnknownOutputPricing(models, task);
  const hasIncomparablePricing = hasIncomparableOutputPricing(models, task);
  const formatPrice = (price: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 8,
    }).format(price);

  return (
    <div className="grid min-w-0 gap-2">
      <ModelInput
        id={id}
        label={label}
        value={value}
        onChange={onChange}
        models={compatibleModels}
        fallbackModel={fallbackModel}
        fallbackLabel={fallbackLabel}
        disabled={disabled}
        catalogDescription={t(
          "OpenRouter output capability from the model catalog.",
        )}
      />
      {compatibleModels.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("No compatible output models are available in the catalog.")}
        </p>
      ) : (
        <>
          {suggestions.length > 0 ? (
            <div className="grid gap-1" aria-label={t("Cheapest known rates")}>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Cheapest known rates by unit; this is not a total request cost.",
                )}
              </p>
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion.group}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-auto justify-start whitespace-normal px-2 py-1 text-left text-xs"
                  onClick={() => onChange(suggestion.model.id)}
                  disabled={disabled}
                  aria-label={t("Apply suggested model %{model}", {
                    model: `${suggestion.model.id}, ${formatPrice(suggestion.price)} ${outputPriceGroupLabel(suggestion.group)}`,
                  })}
                >
                  {t("Suggested: %{model} at %{price} %{unit}", {
                    model: suggestion.model.id,
                    price: formatPrice(suggestion.price),
                    unit: `${t(outputPriceGroupLabel(suggestion.group))}${
                      suggestion.variant ? ` (${suggestion.variant})` : ""
                    }`,
                  })}
                </Button>
              ))}
            </div>
          ) : null}
          {hasUnknownPricing ? (
            <p className="text-xs text-muted-foreground">
              {t(
                "Some compatible models have missing or invalid task-specific prices and are not ranked.",
              )}
            </p>
          ) : null}
          {hasIncomparablePricing ? (
            <p className="text-xs text-muted-foreground">
              {t(
                "Some speech models have multiple billing components, so their total cost is not directly comparable.",
              )}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function AllowedModelsSelector({
  models,
  allowedModels,
  onChange,
  loading,
  disabled = false,
  onSave,
  saving = false,
}: {
  models: AssistantModel[];
  allowedModels: string[];
  onChange(models: string[]): void;
  loading: boolean;
  disabled?: boolean;
  onSave?(): void;
  saving?: boolean;
}) {
  const t = useMessages(settingsMessages);
  const [query, setQuery] = useState("");
  const supportedModels = models.filter(
    (model) => model.modalities?.text === true,
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleModels = supportedModels.filter((model) =>
    `${model.name} ${model.id}`.toLocaleLowerCase().includes(normalizedQuery),
  );
  const listDisabled = disabled || loading;

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg border border-border/70 p-3">
      <legend className="px-1 text-sm font-medium">
        {t("Available models for Ask AI")}
      </legend>
      <p className="text-sm text-muted-foreground">
        {t(
          "Enable text models for Ask AI. The configured default model always remains available.",
        )}
      </p>
      <Input
        type="search"
        aria-label={t("Search text models for Ask AI")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={listDisabled}
        className="max-w-xl"
      />
      <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
        {loading ? (
          <p className="py-3 text-center text-sm text-muted-foreground">
            {t("Loading text model catalog…")}
          </p>
        ) : visibleModels.length ? (
          visibleModels.map((model) => (
            <label
              key={model.id}
              className={`flex min-h-11 items-start gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted/60 ${listDisabled ? "opacity-60" : "cursor-pointer"}`}
            >
              <input
                type="checkbox"
                checked={allowedModels.includes(model.id)}
                disabled={listDisabled}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...allowedModels, model.id]
                      : allowedModels.filter((id) => id !== model.id),
                  )
                }
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="block truncate font-medium">{model.name}</span>
                <span className="block break-all font-mono text-xs text-muted-foreground">
                  {model.id}
                </span>
              </span>
            </label>
          ))
        ) : (
          <p className="py-3 text-center text-sm text-muted-foreground">
            {t("No matching text models.")}
          </p>
        )}
      </div>
      {onSave ? (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={onSave}
            disabled={listDisabled || saving}
          >
            {saving ? <LoaderCircle className="animate-spin" /> : null}
            {!saving ? <Save aria-hidden="true" /> : null}
            {t("Save enabled models")}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

export function ModelInput({
  id,
  label,
  value,
  onChange,
  models,
  fallbackModel,
  fallbackLabel: configuredFallbackLabel,
  disabled = false,
  catalogDescription,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  models: AssistantModel[];
  fallbackModel?: string;
  fallbackLabel?: string;
  disabled?: boolean;
  catalogDescription?: string;
}) {
  const t = useMessages(settingsMessages);
  const locale = intlLocale(useAppLocale());
  const fallbackLabel =
    configuredFallbackLabel ?? t("Predeterminado del servidor");
  const [open, setOpen] = useState(false);
  const [activeOptionIndex, setActiveOptionIndex] = useState(-1);
  const listId = `${id}-options`;
  const query = value.trim().toLocaleLowerCase();
  const options = models
    .filter((model) => {
      if (!catalogDescription && model.supportsTools === false) return false;
      if (!query) return true;
      return `${model.id} ${model.name}`.toLocaleLowerCase().includes(query);
    })
    .slice(0, 40);
  const isCustom = Boolean(value.trim());
  const effectiveModelId = value.trim() || fallbackModel || "";
  const selected = models.find((model) => model.id === effectiveModelId);
  const choose = (model: AssistantModel) => {
    onChange(model.id);
    setActiveOptionIndex(-1);
    setOpen(false);
  };

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <Input
            id={id}
            role="combobox"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={
              activeOptionIndex >= 0
                ? `${listId}-${activeOptionIndex}`
                : undefined
            }
            aria-expanded={open && !disabled}
            value={value}
            onFocus={() => setOpen(true)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setOpen(false);
                setActiveOptionIndex(-1);
                return;
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setOpen(true);
                setActiveOptionIndex((index) =>
                  Math.min(index + 1, options.length - 1),
                );
                return;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveOptionIndex((index) => Math.max(index - 1, 0));
                return;
              }
              if (event.key === "Enter" && activeOptionIndex >= 0) {
                event.preventDefault();
                const option = options[activeOptionIndex];
                if (option) choose(option);
              }
            }}
            onChange={(event) => {
              onChange(event.target.value);
              setActiveOptionIndex(-1);
              setOpen(true);
            }}
            placeholder={
              fallbackModel
                ? `${fallbackLabel}: ${fallbackModel}`
                : t("Busca o escribe provider/model")
            }
            disabled={disabled}
          />
        </PopoverAnchor>
        <PopoverContent
          align="start"
          className="w-[min(32rem,calc(100vw-2rem))] p-1"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <div className="px-3 py-2 text-xs text-muted-foreground">
            {catalogDescription ??
              t(
                "Modelos compatibles con herramientas · precios estimados en USD por 1M tokens",
              )}
          </div>
          <div
            id={listId}
            role="listbox"
            className="max-h-72 overflow-y-auto p-1"
          >
            {options.length ? (
              options.map((model, index) => (
                <button
                  key={model.id}
                  id={`${listId}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={selected?.id === model.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(model)}
                  className={`flex min-h-11 w-full items-start gap-2 rounded-sm px-2 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent ${
                    activeOptionIndex === index ? "bg-accent" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{model.name}</span>
                      {model.contextLength ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatContextLength(model.contextLength, locale)}{" "}
                          {t("contexto")}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs text-muted-foreground font-mono">
                        {model.id}
                      </span>
                      <ModelCapabilityBadges model={model} size="xs" />
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-xs leading-5 text-muted-foreground">
                    <div>
                      {t("Entrada")}{" "}
                      {formatPricePerMillion(
                        model.inputPricePerMillion,
                        locale,
                        t,
                      )}
                    </div>
                    <div>
                      {t("Salida")}{" "}
                      {formatPricePerMillion(
                        model.outputPricePerMillion,
                        locale,
                        t,
                      )}
                    </div>
                  </div>
                  {selected?.id === model.id ? (
                    <Check className="mt-1 size-4 text-primary" />
                  ) : null}
                </button>
              ))
            ) : (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t(
                  "No hay coincidencias. Puedes guardar el ID que escribiste.",
                )}
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {effectiveModelId ? (
        <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/40 p-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Cpu className="size-3.5 shrink-0 text-primary" />
              <span>
                {isCustom ? t("Modelo seleccionado") : fallbackLabel}:
              </span>
              <span className="font-semibold text-primary">
                {selected?.name ?? effectiveModelId}
              </span>
            </div>
            {selected?.contextLength ? (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {formatContextLength(selected.contextLength, locale)}{" "}
                {t("contexto")}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
            <div className="flex items-center gap-2">
              <span className="break-all font-mono text-[11px]">
                {effectiveModelId}
              </span>
              <ModelCapabilityBadges model={selected} size="xs" />
            </div>
            {selected ? (
              <span>
                {t("Entrada")}{" "}
                {formatPricePerMillion(
                  selected.inputPricePerMillion,
                  locale,
                  t,
                )}{" "}
                · {t("Salida")}{" "}
                {formatPricePerMillion(
                  selected.outputPricePerMillion,
                  locale,
                  t,
                )}
              </span>
            ) : null}
          </div>
          {!isCustom && fallbackModel ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {t(
                "Este espacio está usando el modelo predeterminado. Si deseas usar otro, selecciónalo arriba y haz clic en Guardar.",
              )}
            </p>
          ) : isCustom && fallbackModel ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-1">
              <span className="min-w-0 break-words text-[11px] text-muted-foreground">
                {t("Sobreescribe el modelo predeterminado (%{model})", {
                  model: fallbackModel,
                })}
              </span>
              <button
                type="button"
                className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0 text-[11px] font-medium text-primary hover:underline"
                onClick={() => onChange("")}
              >
                <Undo2 aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">
                  {t("Volver al predeterminado")}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatPricePerMillion(
  price: number | null,
  locale: string,
  t: ReturnType<typeof useMessages<typeof settingsMessages>>,
): string {
  if (price === null) return t("No disponible");
  if (price === 0) return t("Gratis");
  const digits = price >= 10 ? 0 : price >= 1 ? 2 : 3;
  return `${new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(price)} / 1M`;
}

function formatContextLength(tokens: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(tokens);
}
