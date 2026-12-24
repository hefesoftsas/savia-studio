import "./transcript-review.css";
import { Fragment, useId, useMemo, useRef, useState } from "react";
import { Download, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadRecordingFile, recordingBaseName } from "./recording-files";
import { useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";

export type TranscriptReviewEntry = {
  text: string;
  startSeconds?: number;
  source?: "microphone" | "system";
  onListen?: (trigger: HTMLButtonElement) => void;
};

// Group combining marks with their base character so highlights retain accents.
const characters = /\P{M}\p{M}*|\p{M}+/gu;
function foldCharacter(character: string) {
  return character.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function indexText(value: string) {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (const match of value.matchAll(characters)) {
    const character = match[0];
    const start = match.index!;
    const part = foldCharacter(character);
    folded += part;
    for (let index = 0; index < part.length; index++) {
      starts.push(start);
      ends.push(start + character.length);
    }
  }
  return { folded, starts, ends };
}

function highlightMatches(
  value: string,
  search: string,
  index: ReturnType<typeof indexText> | null,
) {
  if (!index || !search) return value;
  const { folded, starts, ends } = index;
  const result = [];
  let offset = 0;
  let position = folded.indexOf(search);
  while (position !== -1) {
    const start = starts[position];
    const end = ends[position + search.length - 1];
    if (start >= offset) {
      result.push(
        <Fragment key={start}>
          {value.slice(offset, start)}
          <mark>{value.slice(start, end)}</mark>
        </Fragment>,
      );
      offset = end;
    }
    position = folded.indexOf(search, position + search.length);
  }
  return [...result, value.slice(offset)];
}

function validTime(seconds: number | undefined): seconds is number {
  return seconds !== undefined && Number.isFinite(seconds) && seconds >= 0;
}

export function sessionTime(seconds: number) {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function TranscriptReview({
  recordingName,
  entries,
}: {
  recordingName: string;
  entries: readonly TranscriptReviewEntry[];
}) {
  const t = useMessages(companionMessages);
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = query.replace(characters, foldCharacter).trim();
  const searching = Boolean(search);
  // Build offsets only while searching. Reuse them as the query changes.
  const ordered = useMemo(
    () =>
      entries
        .map((entry) => ({
          ...entry,
          index: searching ? indexText(entry.text) : null,
        }))
        .sort((a, b) => {
          const aTime = validTime(a.startSeconds) ? a.startSeconds : Infinity;
          const bTime = validTime(b.startSeconds) ? b.startSeconds : Infinity;
          return aTime === bTime ? 0 : aTime - bTime;
        }),
    [entries, searching],
  );
  const matches = search
    ? ordered.filter((entry) => entry.index?.folded.includes(search))
    : ordered;
  const hasSpeech = ordered.some((entry) => entry.text.trim());
  const sourceLabel = (source: TranscriptReviewEntry["source"]) =>
    source === "microphone"
      ? t("Microphone")
      : source === "system"
        ? t("System audio")
        : undefined;
  const metadata = (entry: TranscriptReviewEntry) =>
    [
      validTime(entry.startSeconds)
        ? sessionTime(entry.startSeconds)
        : undefined,
      sourceLabel(entry.source),
    ]
      .filter(Boolean)
      .join(" · ");

  function download() {
    const content = ordered
      .map((entry) => {
        const label = metadata(entry);
        return label ? `${label}\n${entry.text}` : entry.text;
      })
      .join("\n\n");
    downloadRecordingFile(
      new Blob([content], { type: "text/plain;charset=utf-8" }),
      `${recordingBaseName(recordingName, 80)}-transcript.txt`,
    );
  }

  return (
    <details className="recording-transcript mt-6 min-w-0">
      <summary className="cursor-pointer font-medium">
        {t("Transcript")}
      </summary>
      {!hasSpeech ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {t("No speech returned.")}
        </p>
      ) : (
        <div className="mt-4 max-w-prose space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="recording-transcript-search space-y-2">
              <label htmlFor={searchId} className="text-sm font-medium">
                {t("Search transcript")}
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id={searchId}
                  ref={searchInput}
                  className="max-sm:h-11"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <Button
                    type="button"
                    className="max-sm:h-11"
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      searchInput.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" />
                    {t("Clear")}
                  </Button>
                )}
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-9 max-w-full whitespace-normal text-left max-sm:min-h-11"
              onClick={download}
            >
              <Download aria-hidden="true" />
              {t("Download transcript (.txt)")}
            </Button>
          </div>
          {search && (
            <p role="status" className="text-sm text-muted-foreground">
              {matches.length === 1
                ? t("1 matching entry")
                : matches.length > 1
                  ? t("%{count} matching entries", { count: matches.length })
                  : t("No matching entries.")}
            </p>
          )}
          <div className="space-y-5">
            {matches.map((entry, index) => {
              const label = metadata(entry);
              return (
                <div
                  key={`${index}:${entry.startSeconds ?? ""}:${entry.source ?? ""}`}
                >
                  {label && entry.onListen ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="px-0 tabular-nums max-sm:h-11"
                      aria-label={t("Play segment at %{position}", {
                        position: label,
                      })}
                      onClick={(event) => entry.onListen?.(event.currentTarget)}
                    >
                      <Play aria-hidden="true" />
                      {label}
                    </Button>
                  ) : label ? (
                    <p className="text-xs text-muted-foreground">{label}</p>
                  ) : null}
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {highlightMatches(entry.text, search, entry.index)}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </details>
  );
}
