import { useLayoutEffect, useMemo, useRef } from "react";

/** Keep a validation callback tied to the committed step that started it. */
export function useFormValidationScope(
  ...step: Array<string | number | boolean | undefined>
) {
  const key = JSON.stringify(step);
  const scope = useMemo(() => Symbol(key), [key]);
  const active = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    active.current = scope;
    return () => {
      active.current = null;
    };
  }, [scope]);
  return {
    isCurrent: () => active.current === scope,
    invalidate: () => {
      active.current = null;
    },
  };
}
