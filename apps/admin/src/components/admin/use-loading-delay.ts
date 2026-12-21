import { useEffect, useState } from "react";

export const LOADING_DELAY_MS = 1_000;

export function useLoadingDelay(enabled = true) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), LOADING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  return !enabled || visible;
}
