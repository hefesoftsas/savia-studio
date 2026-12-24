import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { Button } from "./button";

/** Keep the action name beside its icon, including on touch screens. */
export function ResponsiveActionButton({
  icon: Icon,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "asChild"> & {
  icon: LucideIcon;
  children: string;
}) {
  return (
    <Button title={children} {...props}>
      <Icon aria-hidden="true" />
      <span>{children}</span>
    </Button>
  );
}
