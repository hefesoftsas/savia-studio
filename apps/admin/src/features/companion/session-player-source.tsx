import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import type { CompanionSessionsClient, SessionChunk } from "./sessions-client";

/** Load one original segment at a time; native controls also support seeking. */
export function SessionSourcePlayer({
  client,
  sessionId,
  source,
  segments,
}: {
  client: CompanionSessionsClient;
  sessionId: string;
  source: SessionChunk["source"];
  /** Omit for full Ogg playback. A single segment previews a transcript entry. */
  segments?: readonly SessionChunk[];
}) {
  const t = useMessages(companionMessages);
  // Finalized audio is immutable. This player is keyed by session and source,
  // so a notes refresh or rename must not restart playback.
  const [chunks] = useState(() =>
    segments
      ?.filter((chunk) => chunk.source === source)
      .sort(
        (a, b) => a.startSeconds - b.startSeconds || a.sequence - b.sequence,
      ),
  );
  const [index, setIndex] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const release = useCallback(() => {
    request.current?.abort();
    request.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, []);

  const load = useCallback(
    async (part: number) => {
      release();
      const controller = new AbortController();
      request.current = controller;
      setIndex(part);
      setUrl(null);
      setLoading(true);
      setFailed(false);
      try {
        const blob = chunks
          ? await client.audio(sessionId, chunks[part], controller.signal)
          : await client.fullAudio(sessionId, source, controller.signal);
        if (controller.signal.aborted) return;
        const nextUrl = URL.createObjectURL(blob);
        objectUrl.current = nextUrl;
        setUrl(nextUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [chunks, client, release, sessionId, source],
  );

  useEffect(() => {
    void load(0);
    return release;
  }, [load, release]);

  useEffect(() => {
    const player = audio.current;
    if (!player || !url || failed) return;
    // Browsers may require a tap on the native controls after an async load.
    void player.play().catch(() => {});
    return () => {
      if (!player.paused) player.pause();
    };
  }, [url, failed]);

  const current = chunks?.[index];
  const previous = chunks?.[index - 1];
  const gap =
    previous &&
    current &&
    current.startSeconds > previous.startSeconds + previous.durationSeconds;
  const sourceName = t(source === "microphone" ? "Microphone" : "System audio");
  return (
    <div className="space-y-2">
      {chunks && chunks.length > 1 && (
        <p className="text-sm" aria-live="polite">
          {t("Part %{number} of %{total}", {
            number: index + 1,
            total: chunks.length,
          })}
        </p>
      )}
      {gap && (
        <p className="text-sm text-muted-foreground">
          {t("There is a gap before this part of the recording.")}
        </p>
      )}
      {loading && <p role="status">{t("Loading audio…")}</p>}
      {url && !failed && (
        <audio
          key={url}
          ref={audio}
          className="w-full"
          aria-label={sourceName}
          src={url}
          controls
          preload="metadata"
          onError={() => {
            if (objectUrl.current !== url) return;
            release();
            setUrl(null);
            setFailed(true);
          }}
          onEnded={() => {
            if (chunks && index + 1 < chunks.length) void load(index + 1);
          }}
        />
      )}
      {failed && (
        <p role="alert" className="text-sm">
          {t("Audio unavailable")}{" "}
          <Button size="sm" variant="outline" onClick={() => void load(index)}>
            {t("Retry audio")}
          </Button>
        </p>
      )}
      {chunks && chunks.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            className="max-sm:h-11"
            variant="outline"
            disabled={index === 0}
            onClick={() => void load(index - 1)}
          >
            {t("Previous part")}
          </Button>
          <Button
            size="sm"
            className="max-sm:h-11"
            variant="outline"
            disabled={index + 1 >= chunks.length}
            onClick={() => void load(index + 1)}
          >
            {t("Next part")}
          </Button>
        </div>
      )}
    </div>
  );
}
