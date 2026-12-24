import "./meeting-player.css";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { meetingPlayerMessages } from "@/i18n/locales/meeting-player";
import { MeetingTimeline, type MeetingSource } from "./meeting-timeline";
import type {
  CompanionSessionsClient,
  RecordingSession,
} from "./sessions-client";

const timeLabel = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainder = value % 60;
  return `${hours ? `${hours}:` : ""}${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
};

export function MeetingPlayer({
  client,
  session,
  seek,
  previewing = false,
}: {
  client: CompanionSessionsClient;
  session: RecordingSession;
  /** Increment request for each external seek, including repeated clicks. */
  seek?: { seconds: number; request: number };
  /** Pause this player while a transcript segment preview is open. */
  previewing?: boolean;
}) {
  const t = useMessages(meetingPlayerMessages);
  // Saved session audio is immutable. The parent keys this player by session ID.
  const [timeline] = useState(() => new MeetingTimeline(client, session));
  const [state, setState] = useState(() => timeline.snapshot());
  const lastSeek = useRef<number | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = timeline.subscribe(setState);
    return () => {
      unsubscribe();
      timeline.dispose();
      lastSeek.current = undefined;
    };
  }, [timeline]);

  useEffect(() => {
    if (previewing) timeline.pause();
  }, [previewing, timeline]);

  useEffect(() => {
    if (!seek || lastSeek.current === seek.request) return;
    lastSeek.current = seek.request;
    timeline.seek(seek.seconds);
    if (!previewing && seek.seconds < timeline.duration) void timeline.play();
  }, [previewing, seek, timeline]);

  const sourceLabel = (source: MeetingSource) =>
    t(
      source === "both"
        ? "Both sources"
        : source === "microphone"
          ? "Microphone"
          : "System audio",
    );
  const available = timeline.sources.length > 0 && timeline.duration > 0;
  return (
    <section className="meeting-player" aria-label={t("Meeting playback")}>
      <div className="meeting-player-controls">
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t("Skip back 10 seconds")}
          disabled={previewing || !available || state.position <= 0}
          onClick={() => timeline.seek(state.position - 10)}
        >
          <RotateCcw aria-hidden="true" />
        </Button>
        <Button
          type="button"
          aria-label={t(state.playing ? "Pause meeting" : "Play meeting")}
          disabled={previewing || !available}
          onClick={() =>
            state.playing ? timeline.pause() : void timeline.play()
          }
        >
          {state.playing ? (
            <Pause aria-hidden="true" />
          ) : (
            <Play aria-hidden="true" />
          )}
          {t(state.playing ? "Pause meeting" : "Play meeting")}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t("Skip forward 10 seconds")}
          disabled={
            previewing || !available || state.position >= timeline.duration
          }
          onClick={() => timeline.seek(state.position + 10)}
        >
          <RotateCw aria-hidden="true" />
        </Button>
        {timeline.sources.length > 1 && (
          <label className="meeting-player-source">
            <span>{t("Audio source")}</span>
            <select
              value={state.source}
              disabled={previewing}
              onChange={(event) =>
                timeline.selectSource(event.target.value as MeetingSource)
              }
            >
              {(["both", ...timeline.sources] as const).map((source) => (
                <option key={source} value={source}>
                  {sourceLabel(source)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="meeting-player-position">
        <input
          type="range"
          min={0}
          max={timeline.duration || 1}
          step={0.1}
          value={state.position}
          disabled={previewing || !available}
          aria-label={t("Playback position")}
          aria-valuetext={`${timeLabel(state.position)} / ${timeLabel(timeline.duration)}`}
          onChange={(event) => timeline.seek(Number(event.target.value))}
        />
        <span className="meeting-player-time" aria-hidden="true">
          {timeLabel(state.position)} / {timeLabel(timeline.duration)}
        </span>
      </div>
      {state.buffering && <p role="status">{t("Loading audio…")}</p>}
      {state.error && (
        <div className="meeting-player-error">
          <p role="alert">{t("Audio could not be played. Try again.")}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void timeline.play()}
          >
            {t("Retry playback")}
          </Button>
        </div>
      )}
    </section>
  );
}
