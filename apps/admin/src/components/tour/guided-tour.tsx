import { lazy, Suspense, useState } from "react";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages, useAppLocale } from "@/i18n/core";
import type { Step } from "./screen-guide";

import { messages } from "./tour-messages";
const loadTour = () => import("./tour-dialog");
const TourDialog = lazy(loadTour);

export function ScreenGuide({
  pathname,
  search,
}: {
  pathname: string;
  search: string;
}) {
  const locale = useAppLocale();
  return (
    <GuidedTour
      compact
      resolve={async (button) => {
        const root = button
          .closest("main")
          ?.querySelector<HTMLElement>("[data-tour-content]");
        if (!root) return [];
        const { screenSteps } = await import("./screen-guide");
        return button.isConnected && root.isConnected
          ? screenSteps(root, pathname, search, locale)
          : [];
      }}
    />
  );
}
export function GuidedTour({
  compact,
  resolve,
}: {
  compact?: boolean;
  resolve: (button: HTMLElement) => Step[] | Promise<Step[]>;
}) {
  const t = useMessages(messages);
  const [steps, setSteps] = useState<Step[]>([]);
  const [loading, setLoading] = useState(false);
  function start(button: HTMLElement) {
    void loadTour().catch(() => undefined);
    function open(items: Step[]) {
      if (!button.isConnected) return;
      setSteps(
        items.length
          ? items
          : [{ target: button, title: t("tour"), text: t("empty") }],
      );
      setLoading(false);
    }
    const result = resolve(button);
    if (Array.isArray(result)) open(result);
    else {
      setLoading(true);
      void result.then(open, () => open([]));
    }
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={loading}
        title={t("tour")}
        aria-label={t("tour")}
        className={
          compact ? "size-8 px-0 text-muted-foreground" : "text-primary"
        }
        onClick={(e) => start(e.currentTarget)}
      >
        <CircleHelp aria-hidden />
        {compact ? (
          <span className="workspace-guide-label">{t("guide")}</span>
        ) : (
          t("tour")
        )}
      </Button>
      {steps.length > 0 && (
        <Suspense fallback={null}>
          <TourDialog steps={steps} setSteps={setSteps} />
        </Suspense>
      )}
    </>
  );
}
