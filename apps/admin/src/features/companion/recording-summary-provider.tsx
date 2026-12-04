import { useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import type { RecordingTextProvider } from "./client";

export function RecordingSummaryProvider({
  value,
  onChange,
  disabled,
  label = "Summary provider",
}: {
  value: RecordingTextProvider;
  onChange: (provider: RecordingTextProvider) => void;
  disabled: boolean;
  label?: "Summary provider" | "Transcription provider";
}) {
  const t = useMessages(companionMessages);
  return (
    <label className="block max-w-xs text-sm font-medium">
      {t(label)}
      <select
        className="mt-2 block w-full rounded-md border bg-background p-2 font-normal"
        value={value}
        onChange={(event) =>
          onChange(
            event.currentTarget.value === "companion-runner"
              ? "companion-runner"
              : "openrouter",
          )
        }
        disabled={disabled}
      >
        <option value="openrouter">OpenRouter</option>
        <option value="companion-runner">Companion Runner</option>
      </select>
    </label>
  );
}
