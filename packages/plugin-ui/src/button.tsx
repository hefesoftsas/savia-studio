import {
  Archive,
  ArrowDown,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Ban,
  Calculator,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  ClipboardList,
  Download,
  Ellipsis,
  Eye,
  FileText,
  History,
  ListChecks,
  Mail,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps } from "react";
import "./button.css";

const icons = {
  add: Plus,
  archive: Archive,
  attach: Paperclip,
  back: ArrowLeft,
  calculate: Calculator,
  cancel: X,
  confirm: Check,
  details: ChevronDown,
  collapse: ChevronUp,
  documents: FileText,
  download: Download,
  edit: Pencil,
  filter: SlidersHorizontal,
  forward: ArrowRight,
  help: CircleHelp,
  history: History,
  list: ClipboardList,
  mail: Mail,
  next: ChevronRight,
  open: ArrowUpRight,
  options: Ellipsis,
  play: Play,
  previous: ChevronLeft,
  refresh: RefreshCw,
  remove: Trash2,
  reorder: ArrowDownUp,
  reverse: Ban,
  save: Save,
  schedule: CalendarDays,
  search: Search,
  select: ListChecks,
  send: Send,
  settings: Settings,
  up: ArrowUp,
  down: ArrowDown,
  upload: Upload,
  user: UserRound,
  view: Eye,
};

type PluginButtonProps = ComponentProps<"button"> & {
  /** Leave unset when the button supplies its own icon. */
  action?: keyof typeof icons;
  icon?: LucideIcon;
};

export function PluginButton({
  action,
  icon,
  children,
  className,
  ...props
}: PluginButtonProps) {
  const Icon = icon ?? (action && icons[action]);
  return (
    <button
      {...props}
      className={
        className ? `savia-plugin-button ${className}` : "savia-plugin-button"
      }
      data-savia-plugin-button=""
    >
      {Icon && (
        <Icon
          className="savia-plugin-button-icon"
          size={16}
          aria-hidden="true"
          focusable="false"
        />
      )}
      {children}
    </button>
  );
}
