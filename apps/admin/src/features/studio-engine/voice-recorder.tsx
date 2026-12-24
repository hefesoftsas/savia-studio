import { useEffect, useRef, useState, type RefObject } from "react";
import { Mic, Pause, Play, Trash2, Check } from "lucide-react";
import { useMessages } from "@/i18n/core";
import { voiceRecorderMessages } from "./voice-recorder-messages";

export function VoiceRecorder({
  frame,
  direct = false,
  title,
}: {
  direct?: boolean;
  title: string;
  frame: RefObject<HTMLIFrameElement | null>;
}) {
  const t = useMessages(voiceRecorderMessages);
  const currentT = useRef(t);
  useEffect(() => {
    currentT.current = t;
  }, [t]);
  const dialog = useRef<HTMLDialogElement>(null);
  const controls = useRef<{
    begin: () => void;
    discard: () => void;
    pause: () => void;
    finish: () => void;
  } | null>(null);
  const [state, setState] = useState<
    "confirm" | "limit" | "waiting" | "recording" | "paused" | "saving"
  >("waiting");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    function request(e: MessageEvent) {
      const node = frame.current;
      if (
        !node ||
        !node.contentWindow ||
        e.source !== node.contentWindow ||
        e.origin !== "null" ||
        e.data?.ns !== "savia-voice-v1" ||
        !e.ports[0]
      )
        return;
      const port = e.ports[0];
      if (
        controls.current ||
        !navigator.userActivation?.isActive ||
        document.visibilityState !== "visible"
      ) {
        port.postMessage({
          error: currentT.current(
            "Pulsa Grabar audio para iniciar la grabación.",
          ),
        });
        port.close();
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        port.postMessage({
          error: currentT.current(
            "El micrófono requiere una conexión segura y un navegador compatible. También puedes elegir un audio.",
          ),
        });
        port.close();
        return;
      }
      let closed = false,
        stream: MediaStream | undefined,
        recorder: MediaRecorder | undefined,
        timer = 0,
        elapsed = 0,
        start = 0;
      let approved = false,
        saved: File | undefined;
      const parts: Blob[] = [];
      const stopTracks = () =>
        stream?.getTracks().forEach((track) => track.stop());
      function done(result: { file?: File; error?: string } = {}) {
        if (closed) return;
        closed = true;
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", hide);
        window.removeEventListener("pagehide", discard);
        node?.removeEventListener("load", discard);
        if (recorder && recorder.state !== "inactive") recorder.stop();
        stopTracks();
        dialog.current?.close();
        controls.current = null;
        port.postMessage(result);
        port.close();
      }
      function discard() {
        done();
      }
      function hide() {
        if (document.hidden) discard();
      }
      function finish() {
        approved = true;
        if (saved) {
          done({ file: saved });
          return;
        }
        stop();
      }
      function stop() {
        if (!recorder || recorder.state === "inactive") return;
        setState("saving");
        window.clearInterval(timer);
        recorder.stop();
        stopTracks();
      }
      function pause() {
        if (recorder?.state === "recording") {
          elapsed += performance.now() - start;
          recorder.pause();
          setState("paused");
        } else if (recorder?.state === "paused") {
          start = performance.now();
          recorder.resume();
          setState("recording");
        }
      }
      controls.current = { begin, discard, finish, pause };
      setSeconds(0);
      setState(direct ? "waiting" : "confirm");
      dialog.current?.showModal();
      port.onmessage = discard;
      port.postMessage({ ready: true });
      window.addEventListener("pagehide", discard);
      node.addEventListener("load", discard);
      let started = false;
      if (direct) begin();
      function begin() {
        if (closed || started) return;
        started = true;
        setState("waiting");
        navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((input) => {
            stream = input;
            if (closed || document.hidden) {
              stopTracks();
              discard();
              return;
            }
            document.addEventListener("visibilitychange", hide);
            recorder = new MediaRecorder(input, { audioBitsPerSecond: 64000 });
            recorder.ondataavailable = (event) => {
              if (!closed && event.data.size) parts.push(event.data);
            };
            recorder.onerror = () =>
              done({
                error: currentT.current(
                  "No se pudo grabar. Revisa el micrófono e inténtalo de nuevo.",
                ),
              });
            input
              .getAudioTracks()[0]
              ?.addEventListener("ended", () =>
                done({
                  error: currentT.current("Se desconectó el micrófono."),
                }),
              );
            recorder.onstop = () => {
              if (closed) return;
              const type = (
                parts[0]?.type ||
                recorder?.mimeType ||
                "audio/webm"
              ).split(";")[0];
              const ext = type.includes("mp4")
                ? "m4a"
                : type.includes("ogg")
                  ? "ogg"
                  : "webm";
              if (!parts.length || !dialog.current?.open) {
                done({ error: currentT.current("No se capturó audio.") });
                return;
              }
              stopTracks();
              window.clearInterval(timer);
              saved = new File(
                parts,
                currentT.current("Nota de voz") + "." + ext,
                { type },
              );
              if (approved) done({ file: saved });
              else setState("limit");
            };
            recorder.start();
            start = performance.now();
            setState("recording");
            timer = window.setInterval(() => {
              const ms =
                elapsed +
                (recorder?.state === "recording"
                  ? performance.now() - start
                  : 0);
              setSeconds(Math.floor(ms / 1000));
              if (ms >= 120000) stop();
            }, 200);
          })
          .catch((err) =>
            done({
              error:
                err.name === "NotAllowedError"
                  ? currentT.current(
                      "Permite el uso del micrófono en el navegador para grabar.",
                    )
                  : currentT.current(
                      "No se pudo abrir el micrófono. Comprueba que esté disponible.",
                    ),
            }),
          );
      }
    }
    window.addEventListener("message", request);
    return () => {
      window.removeEventListener("message", request);
      controls.current?.discard();
    };
  }, [frame, direct, title]);
  const paused = state === "paused";
  return (
    <dialog
      ref={dialog}
      aria-label={t("Nota de voz")}
      onCancel={() => controls.current?.discard()}
      className="fixed inset-0 m-auto w-[min(92vw,25rem)] rounded-2xl border bg-background p-4 text-foreground shadow-xl backdrop:bg-black/25"
    >
      <div className="flex items-center gap-3">
        <Mic
          aria-hidden
          className={state === "recording" ? "text-red-600" : "text-primary"}
        />
        <strong role="status">
          {state === "confirm"
            ? t("Nota de voz")
            : state === "limit"
              ? t("Grabación finalizada")
              : state === "waiting"
                ? t("Esperando permiso…")
                : paused
                  ? t("En pausa")
                  : state === "saving"
                    ? t("Preparando audio…")
                    : t("Grabando")}
        </strong>
        <span className="ml-auto tabular-nums">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} /
          2:00
        </span>
      </div>
      {state === "confirm" && (
        <p className="mt-3 text-sm">
          {t(
            "¿Grabar una nota para %{title}? Solo se compartirá al pulsar Listo.",
            { title },
          )}
        </p>
      )}
      <div className="mt-4 flex items-center justify-between gap-2 text-sm">
        <button
          type="button"
          aria-label={t("Descartar grabación")}
          title={t("Descartar grabación")}
          className="flex size-11 items-center justify-center rounded-full text-red-600"
          onClick={() => controls.current?.discard()}
        >
          <Trash2 size={19} />
        </button>
        {state === "confirm" && (
          <button
            type="button"
            className="h-11 rounded-full bg-primary px-4 text-primary-foreground"
            onClick={() => controls.current?.begin()}
          >
            {t("Iniciar grabación")}
          </button>
        )}
        {state === "limit" && (
          <button
            type="button"
            className="h-11 rounded-full bg-primary px-4 text-primary-foreground"
            onClick={() => controls.current?.finish()}
          >
            {t("Listo")}
          </button>
        )}
        {(state === "recording" || paused) && (
          <>
            <button
              type="button"
              className="flex h-11 items-center gap-1 rounded-full border px-3"
              onClick={() => controls.current?.pause()}
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
              {paused ? t("Seguir") : t("Pausar")}
            </button>
            <button
              type="button"
              className="flex h-11 items-center gap-1 rounded-full bg-primary px-3 text-primary-foreground"
              onClick={() => controls.current?.finish()}
            >
              <Check size={16} />
              {t("Listo")}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
