import { useEffect, useState } from "react";

const MAX_TIMEOUT_MS = 2_147_483_647;

type LinkExpiration = {
  expiresAt?: string | null;
  revokedAt?: string | null;
};

export function useLinkExpirationClock(
  links: readonly LinkExpiration[] | undefined,
): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!links?.length) return;
    const currentLinks = links;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function syncClock() {
      if (timer !== undefined) clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const nextExpiry = currentLinks.reduce<number | undefined>(
        (nearest, link) => {
          if (link.revokedAt || !link.expiresAt) return nearest;
          const expiry = Date.parse(link.expiresAt);
          if (!Number.isFinite(expiry) || expiry <= current) return nearest;
          return nearest === undefined ? expiry : Math.min(nearest, expiry);
        },
        undefined,
      );
      if (nextExpiry === undefined) return;
      timer = setTimeout(
        syncClock,
        Math.min(nextExpiry - current, MAX_TIMEOUT_MS),
      );
    }

    syncClock();
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      document.removeEventListener("visibilitychange", syncClock);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [links]);

  return now;
}
