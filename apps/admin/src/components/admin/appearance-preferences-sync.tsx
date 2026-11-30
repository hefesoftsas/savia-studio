import { useCallback, useEffect, useRef, useState } from "react";
import type { AppearancePreferences } from "@/api/user-preferences-client";
import { getSessionGeneration } from "@/auth/session-scope";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";

type Appearance = Pick<AppearancePreferences, "theme" | "colorTheme">;
type AppearanceSnapshot = {
  value: Appearance | null;
  needsSave: boolean;
};

function sameAppearance(a: Appearance | null, b: Appearance | null) {
  return a?.theme === b?.theme && a?.colorTheme === b?.colorTheme;
}

/** Inherits the workspace appearance until the user explicitly selects their own. */
export function useAppearancePreferences(defaults: Appearance) {
  const preferences = useOptionalAppServices()?.userPreferences;
  const [personal, setPersonal] = useState<Appearance | null>(null);
  const current = useRef<Appearance | null>(null);
  const revision = useRef(0);
  // Keep explicit choices in the queue even if a write needs to be retried.
  const pending = useRef(
    Promise.resolve<AppearanceSnapshot>({ value: null, needsSave: false }),
  );

  const apply = useCallback((settings: Appearance | null) => {
    if (sameAppearance(current.current, settings)) return;
    current.current = settings;
    setPersonal(settings);
  }, []);

  useEffect(() => {
    if (!preferences?.getAppearance) return;
    let active = true;

    const refresh = () => {
      const request = ++revision.current;
      const session = getSessionGeneration();
      pending.current = pending.current.then(async (previous) => {
        if (!active || session !== getSessionGeneration() || previous.needsSave)
          return previous;
        try {
          const saved = await preferences.getAppearance();
          if (!active || session !== getSessionGeneration()) return previous;
          if (request === revision.current) apply(saved);
          return { value: saved, needsSave: false };
        } catch {
          return previous;
        }
      });
    };

    refresh();
    window.addEventListener("savia:account-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("savia:account-changed", refresh);
    };
  }, [apply, preferences]);

  function changeAppearance(choice: Partial<Appearance>) {
    const request = ++revision.current;
    const session = getSessionGeneration();
    apply({ ...(current.current ?? defaults), ...choice });

    if (!preferences?.saveAppearance) return;
    pending.current = pending.current.then(async (previous) => {
      if (session !== getSessionGeneration()) return previous;
      // A selection made during hydration changes only the selected field.
      const next = { ...(previous.value ?? defaults), ...choice };
      try {
        if (previous.needsSave || !sameAppearance(previous.value, next))
          await preferences.saveAppearance({ version: 1, ...next });
        if (session !== getSessionGeneration()) return previous;
        if (request === revision.current) apply(next);
        return { value: next, needsSave: false };
      } catch {
        return { value: next, needsSave: true };
      }
    });
  }

  return { appearance: personal ?? defaults, changeAppearance };
}
