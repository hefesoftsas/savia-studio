import Menu from "lucide-react/icons/menu";
import { ReactNode, useEffect } from "react";
import { useLocation } from "react-router";
import { Toaster } from "sonner";

import { PageProvider } from "@/components/page-context";
import { AppSidebar } from "@/components/sidebar/app-sidebar";
import { NavMainProps } from "@/components/sidebar/nav-main";
import * as Sidebar from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/utils";
import { useFlowsMessages } from "@/savia/core-messages";
import "./flows-mobile.css";

interface AppLayoutProps {
  children: ReactNode;
  className?: string;
  sidebar?: {
    title: string;
    groups: NavMainProps["groups"];
    footerItems?: NavMainProps["footerItems"];
  };
}

function MobileNavigation({ title }: { title: string }) {
  const t = useFlowsMessages();
  const { toggleSidebar, setOpenMobile, openMobile, menuTrigger } =
    Sidebar.useSidebar();
  const { pathname } = useLocation();
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
  return (
    <div className="flows-mobile-navigation flex shrink-0 items-center justify-between gap-2 border-b">
      <span className="text-base font-semibold">{title}</span>
      <Button
        ref={menuTrigger}
        variant="outline"
        className="h-11 gap-2"
        aria-label={t("Open navigation")}
        aria-expanded={openMobile}
        aria-haspopup="dialog"
        onClick={toggleSidebar}
      >
        <Menu className="size-4" />
        {t("Menu")}
      </Button>
    </div>
  );
}

export function AppLayout({ children, sidebar, className }: AppLayoutProps) {
  return (
    <PageProvider>
      <div className="flows-app-layout flex h-dvh w-full overflow-hidden flex-col">
        <Toaster />
        <div className="flex flex-1 overflow-hidden">
          {sidebar ? (
            <Sidebar.SidebarProvider>
              <AppSidebar
                title={sidebar.title}
                groups={sidebar.groups}
                footerItems={sidebar.footerItems}
              />
              <Sidebar.SidebarInset className="bg-background">
                <MobileNavigation title={sidebar.title} />
                <div className="flows-page-scroll min-h-0 w-full flex-1 overflow-y-auto">
                  {children}
                </div>
              </Sidebar.SidebarInset>
            </Sidebar.SidebarProvider>
          ) : (
            <div
              className={cn(
                "relative flex w-full flex-1 flex-col bg-background overflow-auto",
                className,
              )}
            >
              {children}
            </div>
          )}
        </div>
      </div>
    </PageProvider>
  );
}
