import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { FileText, Folder } from "lucide-react";
import { useMessages } from "@/i18n/core";
import { pagesSidebarMessages } from "./pages-sidebar-messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function PageCreateOptions({
  trigger,
  parentId,
  onNavigate,
}: {
  trigger: ReactElement;
  parentId?: string;
  onNavigate(): void;
}) {
  const t = useMessages(pagesSidebarMessages);
  const route = (kind: string) =>
    `/pages?${new URLSearchParams({ create: kind, ...(parentId ? { parent: parentId } : {}) })}`;
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem asChild>
          <Link to={route("page")} onClick={onNavigate}>
            <FileText size={15} />
            {t("New page")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to={route("folder")} onClick={onNavigate}>
            <Folder size={15} />
            {t("New folder")}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
