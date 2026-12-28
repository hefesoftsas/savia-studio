import { useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "ra-core";
import { NavLink, useNavigate } from "react-router-dom";
import { useMessages } from "@/i18n/core";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { Bell, RefreshCw } from "lucide-react";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getOnlineStatus } from "@/offline/connectivity-status";
import { useOnlineStatus } from "@/offline/use-online-status";
import { Button } from "@/components/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { notificationClient, type NotificationClient } from "./client";
import { useUnreadNotifications } from "./queries";

export function NotificationBell({
  client = notificationClient,
  mobileNavigation = false,
}: {
  client?: NotificationClient;
  mobileNavigation?: boolean;
}) {
  const label = useMessages(shellUiMessages);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (mobileNavigation) setOpen(false);
  }, [mobileNavigation]);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  // The bell lives in the fixed app header. Reuse the shell's non-modal
  // dialog for focus, dismissal and keyboard handling.
  useLayoutEffect(() => {
    if (!open || !panel) return;
    const position = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const content = panel;
      if (!anchor) return;
      const gap = 4;
      const right = Math.max(gap, window.innerWidth - anchor.right);
      content.style.right =
        Math.min(
          right,
          Math.max(gap, window.innerWidth - content.offsetWidth - gap),
        ) + "px";
      content.style.top =
        Math.max(
          gap,
          Math.min(
            anchor.bottom + gap,
            window.innerHeight - content.offsetHeight - gap,
          ),
        ) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, panel]);
  const translate = useTranslate();
  const t = (key: string) => translate(`savia.notificationInbox.${key}`);
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const unread = useUnreadNotifications(client);
  const count = typeof unread.data === "number" ? unread.data : 0;
  const refreshCount = () => {
    if (getOnlineStatus() && !getSessionReadsPaused())
      void unread.refetch({ cancelRefetch: false });
  };
  const title = mobileNavigation ? label("Alerts") : t("title");
  const accessibleName = count > 0 ? `${title} (${count})` : title;
  const badge = count > 0 && (
    <span
      aria-hidden="true"
      data-unread-count=""
      className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white"
    >
      {count > 99 ? "99+" : count}
    </span>
  );

  if (mobileNavigation) {
    return (
      <NavLink to="/notifications" aria-label={accessibleName}>
        <span className="relative">
          <Bell aria-hidden="true" />
          {badge}
        </span>
        {label("Alerts")}
      </NavLink>
    );
  }

  return (
    <Dialog.Root
      modal={false}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && unread.isStale && unread.data !== undefined) refreshCount();
      }}
    >
      <Dialog.Trigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          className="workspace-bell relative h-10 gap-2 px-2.5"
          aria-label={accessibleName}
          title={t("title")}
        >
          <Bell aria-hidden="true" size={17} />
          <span className="workspace-bell-label">{title}</span>
          {badge}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content
          ref={setPanel}
          aria-describedby={undefined}
          className="fixed z-50 w-80 max-w-[calc(100vw-8px)] max-h-[calc(100dvh-8px)] overflow-auto rounded-md border bg-popover text-popover-foreground shadow-md p-2 outline-hidden"
        >
          <Dialog.Title className="sr-only">{t("title")}</Dialog.Title>
          <p className="px-2 py-1 text-sm font-medium" role="status">
            {!online
              ? t("offline")
              : unread.isError
                ? t("countLoadError")
                : unread.data === undefined
                  ? t("loading")
                  : t(count === 0 ? "noNew" : "unread")}
          </p>
          {online && unread.isError && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start max-sm:min-h-11"
              disabled={!unread.isEnabled || unread.isFetching}
              onClick={refreshCount}
            >
              <RefreshCw aria-hidden="true" />
              {t("retry")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              setOpen(false);
              navigate("/notifications");
            }}
          >
            {t("openInbox")}
          </Button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
