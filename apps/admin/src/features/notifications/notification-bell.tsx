import { useState } from "react";
import { useTranslate } from "ra-core";
import { useNavigate } from "react-router-dom";
import { Bell, RefreshCw } from "lucide-react";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { notificationClient, type NotificationClient } from "./client";
import { useUnreadNotifications } from "./queries";

export function NotificationBell({
  client = notificationClient,
}: {
  client?: NotificationClient;
}) {
  const [open, setOpen] = useState(false);
  const translate = useTranslate();
  const t = (key: string) => translate(`savia.notificationInbox.${key}`);
  const navigate = useNavigate();
  const unread = useUnreadNotifications(client);
  const count = typeof unread.data === "number" ? unread.data : 0;
  const refreshCount = () => {
    if (!getSessionReadsPaused()) void unread.refetch({ cancelRefetch: false });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && unread.isStale && unread.data !== undefined) refreshCount();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative size-11 sm:size-8"
          aria-label={count > 0 ? `${t("title")} (${count})` : t("title")}
          title={t("title")}
        >
          <Bell aria-hidden="true" size={17} />
          {count > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground"
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        <p className="px-2 py-1 text-sm font-medium" role="status">
          {unread.isError
            ? t("countLoadError")
            : unread.data === undefined
              ? t("loading")
              : t(count === 0 ? "noNew" : "unread")}
        </p>
        {unread.isError && (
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
      </PopoverContent>
    </Popover>
  );
}
