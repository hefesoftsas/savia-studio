import { createPortal } from "react-dom";
import { useMessages } from "@/i18n/core";
import { SAVIA_LOADING_LOGO } from "@savia/tenant-host/loading";
import "./logout-transition.css";

const messages = {
  closing: ["Cerrando sesión…", "Signing out…", "Encerrando sessão…"],
} as const;

/** Acknowledges explicit sign-out without interrupting auth cleanup or redirect. */
export function LogoutTransition() {
  const t = useMessages(messages);
  return createPortal(
    <div
      role="status"
      aria-label={t("closing")}
      className="savia-loading savia-logout-transition"
    >
      <img
        className="savia-loading-mark"
        src={SAVIA_LOADING_LOGO}
        alt=""
        width={88}
        height={88}
      />
      <p role="progressbar" aria-label={t("closing")}>
        {t("closing")}
      </p>
    </div>,
    document.body,
  );
}
