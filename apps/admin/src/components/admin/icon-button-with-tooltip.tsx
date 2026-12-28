import { useTranslate } from "ra-core";
import {
  LabeledIconButton,
  type LabeledIconButtonProps,
} from "@/components/ui/labeled-icon-button";

export type IconButtonWithTooltipProps = LabeledIconButtonProps;

/** Accept React Admin message keys as well as literal labels. */
export function IconButtonWithTooltip({
  label,
  ...props
}: IconButtonWithTooltipProps) {
  const translate = useTranslate();
  return (
    <LabeledIconButton
      {...props}
      label={typeof label === "string" ? translate(label, { _: label }) : label}
    />
  );
}
