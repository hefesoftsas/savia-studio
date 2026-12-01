import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import {
  audioFormat,
  MAX_RECORDING_BYTES,
  type CompanionRecordingsClient,
  type ConnectedDrive,
  type DriveAudioFile,
  type DriveProvider,
  type Recording,
} from "./client";

type UploadAttempt = { id: string } & (
  | { file: File }
  | { provider: DriveProvider; fileId: string; connectionVersion: string }
);

type DriveSnapshot = {
  client: CompanionRecordingsClient;
  version: number;
  status: "loading" | "ready" | "error";
  drives: ConnectedDrive[];
};

export function RecordingUpload({
  client,
  onSaved,
  onClose,
  onBusy,
}: {
  client: CompanionRecordingsClient;
  onSaved: (recording: Recording) => void;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const t = useMessages(companionMessages);
  const [driveSnapshot, setDriveSnapshot] = useState<DriveSnapshot>();
  const [source, setSource] = useState<"local" | DriveProvider>("local");
  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState<{
    connectionVersion: string;
    files?: DriveAudioFile[];
    error?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchingDrive, setSearchingDrive] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<{
    scope: string;
    message: string;
  } | null>(null);
  const [failedUpload, setFailedUpload] = useState<{
    client: CompanionRecordingsClient;
    attempt: UploadAttempt;
  } | null>(null);
  const retry = failedUpload?.client === client ? failedUpload.attempt : null;
  const currentDrives = driveSnapshot?.client === client ? driveSnapshot : null;
  const selectedDrive =
    currentDrives?.status === "ready"
      ? currentDrives.drives.find((drive) => drive.provider === source)
      : undefined;
  const searching = searchingDrive === selectedDrive?.connectionVersion;
  const currentSearch =
    selectedDrive &&
    searchResult?.connectionVersion === selectedDrive.connectionVersion
      ? searchResult
      : null;
  const files = currentSearch?.files;
  const uploadScope =
    source === "local" ? "local" : selectedDrive?.connectionVersion;
  const error =
    currentSearch?.error ??
    (uploadError?.scope === uploadScope ? uploadError?.message : undefined);
  const mounted = useRef(true),
    inFlight = useRef(false),
    scopeVersion = useRef(0),
    driveVersion = useRef(0),
    searchVersion = useRef(0);
  const loadDrives = useCallback(async () => {
    const version = ++driveVersion.current;
    setDriveSnapshot((previous) => ({
      client,
      version,
      status: "loading",
      drives: previous?.client === client ? previous.drives : [],
    }));
    try {
      const drives = await client.connectedDrives();
      if (version !== driveVersion.current) return;
      setDriveSnapshot({ client, version, status: "ready", drives });
      setSource((current) =>
        drives.some((drive) => drive.provider === current) ? current : "local",
      );
    } catch {
      if (version !== driveVersion.current) return;
      setDriveSnapshot({ client, version, status: "error", drives: [] });
      setSource("local");
    }
  }, [client]);
  useEffect(() => {
    mounted.current = true;
    setSearchResult(null);
    setSearchingDrive(null);
    setUploadError(null);
    void loadDrives();
    window.addEventListener("savia:personal-integrations-changed", loadDrives);
    return () => {
      mounted.current = false;
      scopeVersion.current++;
      driveVersion.current++;
      searchVersion.current++;
      window.removeEventListener(
        "savia:personal-integrations-changed",
        loadDrives,
      );
    };
  }, [loadDrives]);
  useRealtimeRefresh({
    topics: ["personal-integrations"],
    refreshScope: client,
    accepts: (event) => event.collection === "connections",
    refresh: loadDrives,
  });
  const save = async (attempt: UploadAttempt) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const version = scopeVersion.current;
    const scope = "file" in attempt ? "local" : attempt.connectionVersion;
    setBusy(true);
    onBusy(true);
    setUploadError(null);
    try {
      const recording =
        "file" in attempt
          ? await client.upload(attempt.file, attempt.id)
          : await client.importFile(
              attempt.provider,
              attempt.fileId,
              attempt.id,
            );
      if (version === scopeVersion.current) {
        setFailedUpload(null);
        onSaved(recording);
      }
    } catch (e) {
      if (version === scopeVersion.current) {
        const deleted =
          e instanceof ApiClientError &&
          e.status === 409 &&
          e.code === "RECORDING_DELETED";
        setFailedUpload(deleted ? null : { client, attempt });
        setUploadError({
          scope,
          message: deleted
            ? t(
                "file" in attempt
                  ? "This recording was deleted. Select the file again to create a new recording."
                  : "This recording was deleted. Choose Import again to create a new recording.",
              )
            : e instanceof Error
              ? e.message
              : t("Unable to upload the recording. Try again."),
        });
      }
    } finally {
      inFlight.current = false;
      onBusy(false);
      if (mounted.current) setBusy(false);
    }
  };
  const search = async () => {
    if (
      !selectedDrive ||
      currentDrives?.version !== driveVersion.current ||
      !query.trim() ||
      searching
    )
      return;
    const version = ++searchVersion.current;
    const { provider, connectionVersion } = selectedDrive;
    setSearchingDrive(connectionVersion);
    setUploadError(null);
    setSearchResult(null);
    try {
      const files = await client.searchFiles(provider, query.trim());
      if (version === searchVersion.current)
        setSearchResult({ connectionVersion, files });
    } catch (e) {
      if (version === searchVersion.current)
        setSearchResult({
          connectionVersion,
          error:
            e instanceof Error
              ? e.message
              : t("Unable to search audio files. Try again."),
        });
    } finally {
      if (version === searchVersion.current) setSearchingDrive(null);
    }
  };
  return (
    <section aria-label={t("Upload recording")} className="mb-6 border-b pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">{t("Upload recording")}</h2>
        <Button
          variant="ghost"
          size="sm"
          className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
          aria-label={t("Close")}
          disabled={busy}
          onClick={onClose}
        >
          <X className="size-4 sm:hidden" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">{t("Close")}</span>
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("MP3, WAV, M4A or OGG/Opus · Up to 50 MB. Private to your account.")}
      </p>
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end">
        <label className="flex flex-col gap-2 text-sm font-medium">
          {t("Source")}
          <select
            className="h-11 max-w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring sm:h-9 sm:max-w-80"
            value={source}
            disabled={busy}
            onChange={(e) => {
              searchVersion.current++;
              setSource(e.target.value as typeof source);
              setSearchResult(null);
              setSearchingDrive(null);
              setUploadError(null);
            }}
          >
            <option value="local">{t("Local disk")}</option>
            {currentDrives?.drives.map((drive) => (
              <option
                key={drive.provider}
                value={drive.provider}
                disabled={currentDrives.status !== "ready"}
              >
                {drive.label}
              </option>
            ))}
          </select>
        </label>
        {source === "local" ? (
          <label className="flex min-w-0 flex-col gap-2 text-sm font-medium">
            {t("Audio file")}
            <input
              className="max-w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-secondary-foreground focus-visible:outline-2 focus-visible:outline-ring"
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,.opus,.oga,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (
                  !audioFormat(file.name) ||
                  !file.size ||
                  file.size > MAX_RECORDING_BYTES
                ) {
                  setUploadError({
                    scope: "local",
                    message: t("Choose an audio file up to 50 MB."),
                  });
                  return;
                }
                void save({ id: crypto.randomUUID(), file });
              }}
            />
          </label>
        ) : (
          <form
            className="flex min-w-0 flex-1 flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-medium">
              {t("Search audio files")}
              <input
                className="h-11 rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring sm:h-9"
                maxLength={100}
                value={query}
                disabled={busy || searching || !selectedDrive}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              className="max-sm:h-11"
              disabled={busy || searching || !selectedDrive || !query.trim()}
            >
              {t(searching ? "Searching…" : "Search")}
            </Button>
          </form>
        )}
      </div>
      {currentDrives?.status === "error" && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("Cloud connections could not be loaded. Local disk is available.")}
        </p>
      )}
      {currentDrives?.status === "ready" && !currentDrives.drives.length && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t(
            "Connect Google Drive or OneDrive in Personal integrations to import cloud audio.",
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {source === "local" && retry && "file" in retry && (
        <Button
          variant="outline"
          className="mt-2 max-sm:h-11"
          disabled={busy}
          onClick={() => void save(retry)}
        >
          {t("Retry upload")}
        </Button>
      )}
      {busy && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          {t("Uploading recording…")}
        </p>
      )}
      {files?.length === 0 && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {t("No audio files found. Try another filename.")}
        </p>
      )}
      {files && files.length > 0 && (
        <ul className="mt-4 divide-y">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex items-center justify-between gap-4 py-3 text-sm"
            >
              <span className="min-w-0 break-words">{file.name}</span>
              <Button
                size="sm"
                variant="outline"
                className="max-sm:h-11"
                disabled={busy || searching}
                aria-label={`${t("Import")} ${file.name}`}
                onClick={() => {
                  if (
                    !selectedDrive ||
                    currentDrives?.version !== driveVersion.current
                  )
                    return;
                  const { provider, connectionVersion } = selectedDrive;
                  const sameImport =
                    retry &&
                    "provider" in retry &&
                    retry.provider === provider &&
                    retry.connectionVersion === connectionVersion &&
                    retry.fileId === file.id;
                  void save(
                    sameImport
                      ? retry
                      : {
                          id: crypto.randomUUID(),
                          provider,
                          fileId: file.id,
                          connectionVersion,
                        },
                  );
                }}
              >
                {t("Import")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
