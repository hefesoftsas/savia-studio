import { useLoadingDelay } from "@/components/admin/use-loading-delay";
import {
  SAVIA_LOADING_MESSAGE,
  SAVIA_LOADING_LOGO,
} from "@savia/tenant-host/loading";
import { cn } from "@/lib/utils";
import {
  LoadingRecovery,
  useLoadingTimeout,
} from "@/components/admin/loading-recovery";

export type PwaSpinnerSize = "xs" | "sm" | "md" | "lg" | "xl";

const sizeClass: Record<PwaSpinnerSize, string | undefined> = {
  xs: "savia-ring-xs",
  sm: "savia-ring-sm",
  md: undefined,
  lg: "savia-ring-lg",
  xl: "savia-ring-xl",
};

/**
 * Branded PWA ring spinner (visual only).
 *
 * Pair it with visible text inside a `role="status"` container so
 * assistive technology announces the loading state.
 */
export function PwaSpinner({
  size = "md",
  className,
}: {
  size?: PwaSpinnerSize;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid="pwa-spinner"
      className={cn("savia-ring", sizeClass[size], className)}
    />
  );
}

export const PWA_SPLASH_MESSAGE = SAVIA_LOADING_MESSAGE;

// The private shell preloads start before React. Repaint their last known
// progress when the initial HTML is replaced, even if no new file has loaded.
function resumeStartupProgress(node: HTMLParagraphElement | null) {
  if (node) document.dispatchEvent(new Event("savia:boot-mounted"));
}

/**
 * Full-screen branded boot splash for PWA cold start and lazy
 * bootstrap fallbacks. Mirrors the static splash inlined in
 * `index.html` so first paint and React takeover look identical.
 *
 * It also doubles as the admin `loading` page during the auth check:
 * `loadingPrimary`/`loadingSecondary` are accepted for
 * `LoadingComponent` compatibility and intentionally ignored so the
 * boot sequence keeps a single continuous visual.
 */
export function PwaSplash({
  message = PWA_SPLASH_MESSAGE,
  startup = false,
  contained = false,
  recoveryHref,
  recoverOnTimeout = true,
}: {
  message?: string;
  startup?: boolean;
  contained?: boolean;
  recoveryHref?: string;
  recoverOnTimeout?: boolean;
  loadingPrimary?: string;
  loadingSecondary?: string;
}) {
  const Container = contained ? "div" : "main";
  const timedOut = useLoadingTimeout(
    `${message}:${contained}`,
    recoverOnTimeout,
  );
  const visible = useLoadingDelay(contained);
  if (!visible) return null;
  return (
    <Container
      role="status"
      aria-label={timedOut ? undefined : message}
      className={cn("savia-loading", contained && "savia-loading-contained")}
      style={
        contained
          ? { minHeight: "100%", height: "100%", width: "100%" }
          : undefined
      }
    >
      {timedOut ? (
        <LoadingRecovery signInHref={recoveryHref} />
      ) : (
        <>
          <img
            className="savia-loading-mark"
            src={SAVIA_LOADING_LOGO}
            alt=""
            width={88}
            height={88}
          />
          {contained && <PwaSpinner size="xl" />}
          {contained ? (
            <p>{message}</p>
          ) : (
            <p
              role="progressbar"
              aria-label={message}
              data-savia-startup={startup ? "" : undefined}
              ref={startup ? resumeStartupProgress : undefined}
            >
              {message}
            </p>
          )}
        </>
      )}
    </Container>
  );
}
