import { useDeferredMenu } from "./use-deferred-menu";
import { useLogoutPending } from "@/auth/logout-progress";
import { useQueryClient } from "@tanstack/react-query";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { useEffect, type ReactElement } from "react";
import { useAuthProvider, useGetIdentity, useTranslate } from "ra-core";
import { ChevronsUpDown, LoaderCircle } from "lucide-react";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SidebarMenuButton } from "@/components/ui/sidebar";

export type UserMenuProps = {
  children?: React.ReactNode;
  accountLink?: ReactElement;
};

const loadMenu = () =>
  import("./account-menu").then((module) => module.AccountMenu);

export function UserMenu(props: UserMenuProps) {
  const authProvider = useAuthProvider();
  const cache = useQueryClient();
  const { data: identity, refetch } = useGetIdentity();
  useRealtimeRefresh({
    topics: ["account"],
    refresh: async () => {
      window.dispatchEvent(new Event("savia:account-changed"));
      window.dispatchEvent(new Event("savia:identity-changed"));
      await cache.invalidateQueries({ queryKey: ["auth", "getPermissions"] });
    },
  });

  const closingSession = useLogoutPending();
  const translate = useTranslate();

  const currentTenant = useCurrentTenant();

  const { Menu, opening, failed, triggerProps } = useDeferredMenu(
    loadMenu,
    closingSession || !authProvider,
  );

  useEffect(() => {
    const refreshIdentity = () => {
      void refetch();
    };
    window.addEventListener("savia:identity-changed", refreshIdentity);
    return () => {
      window.removeEventListener("savia:identity-changed", refreshIdentity);
    };
  }, [refetch]);

  if (!authProvider) return null;

  const defaultAccountLabel = translate("savia.account.myAccount", {
    _: "Mi cuenta",
  });
  const openMenuLabel = translate("savia.userMenu.openMenu", {
    _: "Abrir menú de cuenta",
  });

  const trigger = (
    <SidebarMenuButton
      {...triggerProps}
      aria-label={openMenuLabel}
      disabled={closingSession}
      size="lg"
      tooltip={openMenuLabel}
      className="h-auto gap-3 p-3 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
    >
      <Avatar className="size-8 shrink-0 rounded-lg">
        <AvatarImage src={identity?.avatar} role="presentation" />
        <AvatarFallback className="rounded-lg">
          {identity?.fullName?.charAt(0)}
        </AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1 gap-0.5 text-left text-sm leading-snug group-data-[collapsible=icon]:hidden">
        <span
          className="line-clamp-2 font-medium break-words"
          title={identity?.fullName}
        >
          {identity?.fullName ?? defaultAccountLabel}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {currentTenant.isDedicated ? currentTenant.name : defaultAccountLabel}
        </span>
      </span>
      {opening ? (
        <LoaderCircle
          aria-hidden="true"
          className="ml-auto size-4 animate-spin"
        />
      ) : (
        <ChevronsUpDown
          aria-hidden="true"
          className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden"
        />
      )}
    </SidebarMenuButton>
  );
  if (Menu)
    return (
      <Menu
        {...props}
        trigger={trigger}
        identity={identity}
        currentTenant={currentTenant}
      />
    );
  return (
    <>
      {trigger}
      {failed && (
        <span role="alert" className="text-xs">
          {translate("ra.notification.http_error")}
        </span>
      )}
    </>
  );
}
