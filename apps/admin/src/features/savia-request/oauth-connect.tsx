import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { SaviaRequestApi } from "./savia-request-api";
import type { RequestRun } from "./types";

export function OAuthConnect({
  api,
  id,
  stepId,
  environment,
  disabled,
}: {
  api: SaviaRequestApi;
  id: string;
  stepId: string;
  environment?: RequestRun["environment"];
  disabled: boolean;
}) {
  const [url, setUrl] = useState("");
  const [callback, setCallback] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(action: "begin" | "finish" | "disconnect") {
    setBusy(true);
    setMessage("");
    setUrl("");
    try {
      const result = await api.authorize(
        id,
        stepId,
        action,
        environment,
        action === "finish" ? callback : undefined,
      );
      if (result.url) setUrl(result.url);
      else
        setMessage(
          action === "disconnect"
            ? "Conexión eliminada."
            : "Autorización conectada.",
        );
    } catch {
      setMessage(
        "No se pudo completar OAuth. Verifica los datos guardados y reinicia la autorización.",
      );
    } finally {
      setCallback("");
      setBusy(false);
    }
  }
  return (
    <fieldset
      disabled={disabled || busy}
      className="grid gap-2 rounded border p-3 text-sm"
    >
      <legend>OAuth 2.0 · PKCE</legend>
      <p>
        Guarda el paso con una URL HTTPS fija. Abre la autorización y pega la
        URL completa de retorno registrada con el proveedor.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => void submit("begin")}>
          Iniciar autorización
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void submit("disconnect")}
        >
          Desconectar
        </Button>
      </div>
      {url && (
        <a
          className="underline"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          Autorizar en el proveedor
        </a>
      )}
      <Input
        aria-label="URL completa de retorno"
        type="password"
        autoComplete="off"
        value={callback}
        onChange={(e) => setCallback(e.target.value)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!callback}
        onClick={() => void submit("finish")}
      >
        Completar autorización
      </Button>
      {message && <p role="status">{message}</p>}
    </fieldset>
  );
}
