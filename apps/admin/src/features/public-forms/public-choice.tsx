import { ChevronDown } from "lucide-react";
import { useState, type ComponentProps } from "react";

type ChoiceProps = Pick<
  ComponentProps<"select">,
  "id" | "name" | "required" | "aria-invalid" | "aria-describedby"
> & {
  options?: { value: string; label: string }[];
  placeholder: string;
  value?: string;
  onValueChange?: (value: string) => void;
};

// Keep the system picker, validation, focus and submitted value on a real
// select. Its single-line display cannot wrap a long answer on a phone.
export function PublicChoice({
  options,
  placeholder,
  value,
  onValueChange,
  ...props
}: ChoiceProps) {
  const [answer, setAnswer] = useState("");
  const current = value ?? answer;
  const label =
    current && options?.find((option) => option.value === current)?.label;
  return (
    <div className="public-choice">
      <select
        {...props}
        value={current}
        onChange={(event) => {
          if (value === undefined) setAnswer(event.target.value);
          onValueChange?.(event.target.value);
        }}
      >
        <option value="">{placeholder}</option>
        {options?.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span aria-hidden="true">
        {label || placeholder}
        <ChevronDown className="size-4 shrink-0" />
      </span>
    </div>
  );
}
