import { getLogoutPending, useLogoutPending } from "@/auth/logout-progress";
import { useMessages } from "@/i18n/core";
import { adminShellMessages } from "@/i18n/locales/admin-shell";
import { Link } from "react-router-dom";
import { AppearancePanel } from "@/components/admin/appearance-panel";
import { Children, useCallback, useState, type ReactElement } from "react";
import {
  Translate,
  type UserIdentity,
  useLogout,
  useTranslate,
  UserMenuContext,
} from "ra-core";
import { ExternalLink, LogOut, Plug } from "lucide-react";
import { usePwaInstall } from "@/pwa/use-pwa-install";
import { PwaInstallButton } from "@/pwa/pwa-install-button";
import type { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import {
  platformConsoleHome,
  usePlatformConsole,
} from "@/features/tenants/platform-console";
import { hostedPlatformHostname } from "@/features/tenants/tenant-workspace-url";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSidebar } from "@/components/ui/sidebar";
import { LocalesMenuItems } from "@/components/admin/locales-menu-button";

import type { UserMenuProps } from "./user-menu";

export function AccountMenu({
  trigger,
  identity,
  currentTenant,
  accountLink,
  children,
}: UserMenuProps & {
  trigger: ReactElement;
  identity?: UserIdentity;
  currentTenant: ReturnType<typeof useCurrentTenant>;
}) {
  const t = useMessages(adminShellMessages);
  const logout = useLogout();
  const closingSession = useLogoutPending();
  const translate = useTranslate();
  const { isMobile } = useSidebar();
  const platformConsole = usePlatformConsole();
  const platformHost =
    currentTenant.isPlatformAdmin && currentTenant.isDedicated
      ? hostedPlatformHostname(window.location.hostname)
      : undefined;

  const [open, setOpen] = useState(true);
  const { isInstalled } = usePwaInstall();

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  return (
    <UserMenuContext.Provider value={{ onClose: handleClose }}>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent
          onCloseAutoFocus={(event) => {
            if (getLogoutPending()) event.preventDefault();
          }}
          className="w-64 rounded-xl border border-border/70 bg-popover/95 p-1.5 shadow-xl shadow-black/8 backdrop-blur-md"
          side={isMobile ? "top" : "right"}
          align="end"
          sideOffset={6}
          forceMount
        >
          <DropdownMenuLabel className="p-2 font-normal">
            <div className="flex items-center gap-3">
              <Avatar className="size-9 rounded-full ring-2 ring-primary/20">
                <AvatarImage src={identity?.avatar} role="presentation" />
                <AvatarFallback className="rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {identity?.fullName?.charAt(0) ?? "U"}
                </AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate text-sm font-semibold leading-tight text-foreground">
                  {identity?.fullName ??
                    translate("savia.userMenu.fallbackUser", {
                      _: "Usuario",
                    })}
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {"email" in (identity ?? {}) &&
                  typeof identity?.email === "string"
                    ? identity.email
                    : translate("savia.userMenu.fallbackPlatform", {
                        _: "Plataforma Savia",
                      })}
                </p>
              </div>
            </div>
            {currentTenant.isDedicated ? (
              <div className="mt-2.5 flex items-center justify-between rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs">
                <span className="truncate font-medium text-foreground">
                  {currentTenant.name}
                </span>
                <span className="ml-2 shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  {t("Workspace")}
                </span>
              </div>
            ) : null}
          </DropdownMenuLabel>
          <DropdownMenuSeparator className="my-1" />
          {!platformConsole && (
            <DropdownMenuItem
              asChild
              onClick={handleClose}
              className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium"
            >
              <Link to="/my-integrations?tab=connections">
                <Plug
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <span>
                  {translate("savia.userMenu.myConnections", {
                    _: "Mis conexiones",
                  })}
                </span>
              </Link>
            </DropdownMenuItem>
          )}
          <AppearancePanel />
          {accountLink && (
            <DropdownMenuItem
              asChild
              className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors"
            >
              {accountLink}
            </DropdownMenuItem>
          )}
          {children}
          {accountLink || Children.count(children) > 0 ? (
            <DropdownMenuSeparator className="my-1" />
          ) : null}
          {!isInstalled && (
            <>
              <PwaInstallButton variant="menu" onAction={handleClose} />
              <DropdownMenuSeparator className="my-1" />
            </>
          )}
          <LocalesMenuItems onSelect={handleClose} trailingSeparator />
          {platformHost ? (
            <DropdownMenuItem
              asChild
              className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium"
            >
              <a href={`https://${platformHost}/#${platformConsoleHome}`}>
                <ExternalLink className="size-4 text-muted-foreground" />
                <span>
                  {translate("savia.userMenu.platformConsole", {
                    _: "Consola Plataforma",
                  })}
                </span>
              </a>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            variant="destructive"
            disabled={closingSession}
            onClick={() => logout({ logoutFromProvider: true })}
            className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors"
          >
            <LogOut className="size-4" />
            <Translate i18nKey="ra.auth.logout">Log out</Translate>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </UserMenuContext.Provider>
  );
}
