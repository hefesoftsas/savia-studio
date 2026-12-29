"use client";

import { type LucideIcon, PanelLeftClose } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import PanelLeftOpen from "lucide-react/icons/panel-left-open";

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

import { NavLink } from "../nav-link";
import { useFlowsMessages } from "@/savia/core-messages";

interface NavMainItem {
  title: string;
  url: string;
  icon?: LucideIcon;
  isActive?: boolean;
  end?: boolean;
  /** When > 0, renders a small pill at the right of the nav row. */
  badgeCount?: number;
}

interface NavMainGroup {
  label?: string;
  items: NavMainItem[];
}

const NAV_ITEM_TOUR_MAP: Record<string, string> = {
  Templates: "templates-nav",
  Workflows: "workflows-nav",

  Executions: "executions-nav",
  Playground: "playground-nav",
  Emails: "emails-nav",
  Queues: "queues-nav",
  Datasets: "datasets-nav",
  Databases: "databases-nav",
  Integrations: "integrations-nav",
  Secrets: "secrets-nav",
  "API Keys": "api-keys-nav",
  Members: "members-nav",
  Billing: "billing-nav",
};

function NavMainItem({ item }: { item: NavMainItem }) {
  const t = useFlowsMessages();
  const dataTour = NAV_ITEM_TOUR_MAP[item.title];

  return (
    <SidebarMenuItem data-tour={dataTour}>
      <SidebarMenuButton
        asChild
        tooltip={t(item.title)}
        className="hover:bg-neutral-200/50 dark:hover:bg-neutral-700/50 transition-colors"
      >
        <NavLink
          to={item.url}
          end={item.end}
          className="overflow-hidden whitespace-nowrap"
          activeClassName="[&>span]:text-foreground! bg-neutral-300/50 dark:bg-neutral-600/50 hover:bg-neutral-300/50 dark:hover:bg-neutral-600/50 focus:bg-neutral-300/50 dark:focus:bg-neutral-600/50 active:bg-neutral-300/50 dark:active:bg-neutral-600/50"
        >
          {item.icon && <item.icon />}
          <span className="text-sm text-neutral-600 dark:text-neutral-400 group-data-[collapsible=icon]:hidden">
            {t(item.title)}
          </span>
          {item.badgeCount && item.badgeCount > 0 ? (
            <span className="ml-auto rounded-full bg-blue-600 text-white! text-[10px] leading-none px-1.5 py-0.5 group-data-[collapsible=icon]:hidden">
              {item.badgeCount > 99 ? "99+" : item.badgeCount}
            </span>
          ) : null}
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export interface NavMainProps {
  title: string;
  groups: NavMainGroup[];
  footerItems?: NavMainItem[];
}

export function NavMain({ groups, footerItems }: NavMainProps) {
  const t = useFlowsMessages();
  const { toggleSidebar, open, isMobile } = useSidebar();
  // One label for the collapsed rail. Portal it past the scrolling container.
  const [hint, setHint] = useState<{
    text: string;
    left: number;
    top: number;
  }>();
  const collapsed = !open && !isMobile;
  const hide = () => setHint(undefined);
  function show(target: EventTarget) {
    if (!collapsed || !(target instanceof Element)) return;
    const item = target.closest('[data-sidebar="menu-button"]');
    const text = item?.getAttribute("aria-label");
    if (!item || !text) return hide();
    const rect = item.getBoundingClientRect();
    setHint({ text, left: rect.right + 4, top: rect.top + rect.height / 2 });
  }
  useEffect(() => {
    if (!hint) return;
    if (!collapsed) return hide();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [collapsed, hint]);

  return (
    <div
      className="flex-1 flex flex-col justify-between pt-4 pb-0"
      onFocus={(event) => show(event.target)}
      onBlur={hide}
      onPointerOver={(event) => {
        if (event.pointerType !== "touch") show(event.target);
      }}
      onPointerLeave={hide}
      onClick={hide}
    >
      {collapsed &&
        hint &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-50 -translate-y-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground"
            style={{ left: hint.left, top: hint.top }}
          >
            {hint.text}
          </div>,
          document.body,
        )}
      <div className="flex flex-col gap-2 px-4">
        {groups.map((group, index) => (
          <SidebarGroup
            key={group.label || index}
            className="bg-transparent p-0"
            data-tour={
              group.label ? `${group.label.toLowerCase()}-nav-group` : undefined
            }
          >
            {group.label && (
              <SidebarGroupLabel className="text-xs text-neutral-500 dark:text-neutral-400 px-2">
                {t(group.label)}
              </SidebarGroupLabel>
            )}
            <SidebarMenu className="bg-transparent">
              {group.items.map((item) => (
                <NavMainItem key={item.title} item={item} />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </div>
      <SidebarGroup className="bg-transparent p-0">
        <SidebarMenu className="bg-transparent px-4">
          {footerItems &&
            footerItems.map((item) => (
              <NavMainItem key={item.title} item={item} />
            ))}
          {!isMobile && (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={t("Toggle sidebar")}
                onClick={toggleSidebar}
                className="hover:bg-neutral-200/50 dark:hover:bg-neutral-800/50 transition-colors mt-1 mb-5 overflow-hidden whitespace-nowrap"
              >
                {open ? <PanelLeftClose /> : <PanelLeftOpen />}
                <span className="uppercase text-semibold text-xs group-data-[collapsible=icon]:hidden">
                  {t("Collapse")}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroup>
    </div>
  );
}
