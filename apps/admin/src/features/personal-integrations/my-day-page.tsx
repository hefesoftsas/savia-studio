import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { agendaMessages } from "@/features/my-day-widgets/agenda-messages";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import type { AppServices } from "@/app-services";
import { MyDayWidgetsSection } from "@/features/my-day-widgets/section";
import {
  calendarProviderLabel,
  formatDay,
  startOfLocalDay,
  useMyDayAgenda,
} from "@/features/my-day-widgets/agenda-widget";
import { useState } from "react";

export function MyDayPage({
  services,
}: {
  services: Pick<AppServices, "personalIntegrations"> &
    Partial<Pick<AppServices, "apiClient" | "userPreferences">>;
}) {
  const locale = useAppLocale();
  const t = useMessages(agendaMessages);
  const [day] = useState(() => startOfLocalDay(new Date()));
  const agenda = useMyDayAgenda(services.personalIntegrations);
  useRealtimeRefresh({
    topics: ["personal-integrations"],
    refresh: () => agenda.refresh(),
  });
  const providers = new Intl.ListFormat(intlLocale(locale)).format(
    agenda.calendarProviders.map(calendarProviderLabel),
  );

  return (
    <main className="mx-auto w-full max-w-6xl px-1 pb-6 md:px-4 md:pb-10 xl:px-6">
      <MyDayWidgetsSection
        heading={
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
              {t("Mi día")}
            </h1>
            <p className="mt-1 text-sm first-letter:uppercase text-muted-foreground">
              {formatDay(day, locale)}
              {providers && (
                <span className="max-md:hidden"> · {providers}</span>
              )}
            </p>
          </div>
        }
        apiClient={services.apiClient}
        userPreferences={services.userPreferences}
        personalIntegrations={services.personalIntegrations}
        agenda={agenda}
      />
    </main>
  );
}
