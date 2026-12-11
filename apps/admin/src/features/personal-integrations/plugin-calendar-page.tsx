import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Settings2 } from "lucide-react";
import type {
  PluginPanelRequest,
  PluginPanelResult,
} from "@savia/studio-shared/plugin-panels";
import type { PluginScreenContext } from "@savia/studio-shared/plugin-screens";
import type { CalendarOccurrence } from "@savia/studio-shared/calendar-contracts";
import { useSessionGeneration } from "@/auth/session-scope";
import { Button } from "@/components/ui/button";
import { useAppServices } from "@/features/assistant/assistant-context";
import {
  AgendaWidgetBody,
  useMyDayAgenda,
} from "@/features/my-day-widgets/agenda-widget";
import type { WorkspaceCalendar } from "@/features/my-day-widgets/calendar-view";
import { useMessages } from "@/i18n/core";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { pluginApi } from "../studio-engine/api";
import { CustomPluginFrame } from "../studio-engine/custom-plugin-frame";

const messages = {
  "Nuevo evento": ["Nuevo evento", "New event", "Novo evento"],
  "Editar evento": ["Editar evento", "Edit event", "Editar evento"],
  "Agenda del espacio": [
    "Agenda del espacio",
    "Workspace calendar",
    "Agenda do espaço",
  ],
  "Integración de eventos": [
    "Integración de eventos",
    "Event integration",
    "Integração de eventos",
  ],
  "Cargando eventos del espacio…": [
    "Cargando eventos del espacio…",
    "Loading workspace events…",
    "Carregando eventos do espaço…",
  ],
  "No se pudieron cargar los eventos del espacio.": [
    "No se pudieron cargar los eventos del espacio.",
    "Workspace events could not be loaded.",
    "Não foi possível carregar os eventos do espaço.",
  ],
  Reintentar: ["Reintentar", "Retry", "Tentar novamente"],
} as const;

type SavedEvent = { id: string; title?: unknown; payload?: unknown };

function readEvent(
  record: SavedEvent,
  sourceId: string,
): CalendarOccurrence | null {
  if (typeof record.payload !== "string") return null;
  try {
    const payload = JSON.parse(record.payload) as Record<
      string,
      unknown
    > | null;
    if (
      !payload ||
      typeof payload.start !== "string" ||
      typeof payload.end !== "string" ||
      !Number.isFinite(Date.parse(payload.start)) ||
      !(Date.parse(payload.start) < Date.parse(payload.end))
    )
      return null;
    return {
      id: record.id,
      sourceId,
      title:
        typeof payload.title === "string"
          ? payload.title
          : typeof record.title === "string"
            ? record.title
            : null,
      startsAt: payload.start,
      endsAt: payload.end,
      timeZone: typeof payload.timeZone === "string" ? payload.timeZone : "UTC",
      allDay: false,
      webLink: null,
    };
  } catch {
    return null;
  }
}

async function listEvents(
  object: string,
  sourceId: string,
  signal: AbortSignal,
): Promise<CalendarOccurrence[]> {
  const events: CalendarOccurrence[] = [];
  const perPage = 100;
  for (let page = 1; ; page += 1) {
    const { data, total } = await pluginApi<{
      data: SavedEvent[];
      total: number;
    }>(
      `/records/${encodeURIComponent(object)}?page=${page}&perPage=${perPage}&sort=id&order=ASC`,
      "GET",
      undefined,
      { signal },
    );
    for (const record of data) {
      const event = readEvent(record, sourceId);
      if (event) events.push(event);
    }
    if (
      !data.length ||
      data.length < perPage ||
      !Number.isSafeInteger(total) ||
      page * perPage >= total
    )
      return events;
  }
}

export function PluginCalendarPage({
  title,
  pluginId,
  installationVersion,
  tenantId,
  screen,
}: {
  title: string;
  pluginId: string;
  installationVersion?: string;
  tenantId?: number;
  screen: PluginScreenContext;
}) {
  const { personalIntegrations } = useAppServices();
  const agenda = useMyDayAgenda(personalIntegrations);
  const t = useMessages(messages);
  const sessionGeneration = useSessionGeneration();
  const object = screen.object;
  const sourceId = useMemo(
    () => `plugin-calendar:${pluginId}:${object ?? "unconfigured"}`,
    [object, pluginId],
  );
  const enabled = Boolean(object && tenantId !== undefined);
  const [panel, setPanel] = useState<PluginPanelRequest | null>(null);
  const events = useQuery({
    queryKey: [
      "plugin-calendar",
      sessionGeneration,
      tenantId,
      pluginId,
      object,
      installationVersion,
    ],
    queryFn: ({ signal }) => listEvents(object!, sourceId, signal),
    enabled,
  });

  useRealtimeRefresh({
    topics: ["personal-integrations"],
    refresh: () => agenda.refresh(),
  });
  useRealtimeRefresh({
    topics: ["records"],
    tenantId,
    enabled,
    refreshScope: [pluginId, object, sessionGeneration].join(":"),
    accepts: (event) => event.collection === object,
    refresh: () => events.refetch(),
  });

  function openEditor(recordId?: string) {
    setPanel({
      view: "record-editor",
      title: t(recordId ? "Editar evento" : "Nuevo evento"),
      params: { editor: "calendar-event", ...(recordId ? { recordId } : {}) },
    });
  }

  function finish(result: PluginPanelResult) {
    setPanel(null);
    if (result.status === "saved") void events.refetch();
  }

  const workspace: WorkspaceCalendar | undefined = enabled
    ? {
        sourceId,
        label: t("Agenda del espacio"),
        events: events.data ?? [],
        onEdit: openEditor,
      }
    : undefined;

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {enabled ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setPanel({
                  view: "record-editor",
                  title: t("Integración de eventos"),
                  params: { editor: "calendar-connection" },
                })
              }
            >
              <Settings2 aria-hidden="true" />
              {t("Integración de eventos")}
            </Button>
            <Button type="button" size="sm" onClick={() => openEditor()}>
              <Plus aria-hidden="true" />
              {t("Nuevo evento")}
            </Button>
          </div>
        ) : null}
      </header>
      {events.isLoading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Cargando eventos del espacio…")}
        </p>
      ) : null}
      {events.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <p>{t("No se pudieron cargar los eventos del espacio.")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void events.refetch()}
          >
            {t("Reintentar")}
          </Button>
        </div>
      ) : null}
      <AgendaWidgetBody
        agenda={{
          ...agenda,
          checkingCalendars: agenda.checkingCalendars || events.isLoading,
          refresh: async () => {
            await Promise.all([
              agenda.refresh(),
              ...(enabled ? [events.refetch()] : []),
            ]);
          },
        }}
        workspace={workspace}
      />
      {enabled && panel ? (
        <CustomPluginFrame
          key={sessionGeneration}
          pluginId={pluginId}
          installationVersion={installationVersion}
          title={panel.title}
          screen={screen}
          hostPanel={{ request: panel, onFinish: finish }}
        />
      ) : null}
    </main>
  );
}
