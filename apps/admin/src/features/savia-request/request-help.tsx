import type { ReactElement } from "react";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const contentClassName =
  "z-[100] max-w-[min(18rem,calc(100vw-2rem))] text-sm leading-5";

export function RequestHelp(props: { label: string; children: string }) {
  return (
    <HelpTooltip
      {...props}
      triggerClassName="size-8 pointer-coarse:size-11 shrink-0 text-muted-foreground"
      contentClassName={contentClassName}
    />
  );
}

export function ActionTip({
  label,
  children,
}: {
  label: string;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent collisionPadding={12} className={contentClassName}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
