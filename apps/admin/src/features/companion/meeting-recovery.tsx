import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { meetingMessages } from "@/i18n/locales/meeting";
import { companionMessages } from "@/i18n/locales/companion";
import { lockName } from "./meeting-room";
import { assertFinalized, audioEnd } from "./meeting-save";
import { sessionTime } from "./transcript-review";
import type {
  CompanionSessionsClient,
  RecordingSession,
} from "./sessions-client";

export function MeetingRecovery({
  client,
  session,
  onRecovered,
  onReturn,
}: {
  client: CompanionSessionsClient;
  session: RecordingSession;
  onRecovered: (next: RecordingSession) => void;
  onReturn?: () => void;
}) {
  const t = useMessages(meetingMessages),
    c = useMessages(companionMessages);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const end = audioEnd(session.chunks);
  useEffect(
    () => () => {
      inFlight.current?.abort();
    },
    [session.id],
  );
  const recover = async () => {
    if (inFlight.current || !session.webSource || !end || onReturn) return;
    const abort = new AbortController();
    const { signal } = abort;
    inFlight.current = abort;
    setBusy(true);
    setError(false);
    try {
      const save = async () => {
        signal.throwIfAborted();
        const saved = await client.finalizeMeeting(
          session.id,
          {
            expectedChunks: session.chunks.length,
            durationSeconds: end,
            recover: true,
          },
          signal,
        );
        assertFinalized(saved, session.id, session.chunks, end);
        const latest = await client.get(session.id, signal);
        signal.throwIfAborted();
        onRecovered(latest);
      };
      if (navigator.locks?.request)
        await navigator.locks.request(
          lockName(session.id),
          { ifAvailable: true },
          async (lock) => {
            if (!lock) throw new Error("Recording is active in another tab");
            await save();
          },
        );
      else await save();
    } catch {
      if (!signal.aborted) setError(true);
    } finally {
      if (!signal.aborted) {
        setOpen(false);
        setBusy(false);
      }
      inFlight.current = null;
    }
  };
  return (
    <section className="mt-5 space-y-3 border-y py-5">
      {onReturn ? (
        <>
          <p role="status" className="text-sm">
            {t("stillLive")}
          </p>
          <Button onClick={onReturn}>{t("open")}</Button>
        </>
      ) : !end ? (
        <p role="status">{t("none")}</p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {t("savedThrough", { time: sessionTime(end) })}
          </p>
          <Button onClick={() => setOpen(true)}>{t("recover")}</Button>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (!busy) setOpen(next);
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("question")}</DialogTitle>
                <DialogDescription>
                  {t("confirm", { time: sessionTime(end) })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  {c("Cancel")}
                </Button>
                <Button disabled={busy} onClick={() => void recover()}>
                  {t(busy ? "finishing" : "recover")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t("unavailable")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
