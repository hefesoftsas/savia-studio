import { useCallback } from "react";

import { automationMessages } from "./messages";
import { translateFlowsMessage, useFlowsLocale } from "@/savia/locale";

export function useNativeMessages() {
  const locale = useFlowsLocale();
  return useCallback(
    (key: string, params: Record<string, string | number> = {}) =>
      translateFlowsMessage(automationMessages, locale, key, params),
    [locale],
  );
}
