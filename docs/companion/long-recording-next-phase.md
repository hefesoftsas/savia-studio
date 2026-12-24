# Recording sessions: phase 2

Status: implementation under validation, 2026-10-05. Preview installers remain
experimental; physical-device hour-long qualification is separate from automated
synthetic validation.

## Capture and recovery

Desktop microphone and system sources remain separate. Continuous native streams
feed bounded 30-second PCM segments into local Ogg/Opus encoders; each segment is
limited to 8 MiB of raw PCM and 512 KiB encoded. A session stops at 3,600 seconds
and contains at most 120 segments per source (240 total). Timeline offsets preserve
gaps instead of silently joining missing audio. Device interruption is reported.

Desktop keeps one private pending draft in the native app data directory. Its
manifest is written atomically after completed audio segments. Closing preserves
completed audio; reopening exposes a recovered draft and never restarts recording
automatically. Discard removes that local draft, not uploaded backend audio.
Credentials are kept in memory, never in the capture spool, unless the user
opts into Remember on this device: origin and token are then stored as one
envelope in the OS keychain, reloaded and revalidated on launch, and removed
on demand. Saving verifies the origin and token with a fresh keychain read
before closing Connection settings. Failed saves keep settings open. A keychain
read failure on launch opens settings with an explicit error and keeps Remember
enabled, so a manual reconnect does not silently delete the existing entry.
Automatic reconnection does not rewrite the saved credential. The credential
bootstrap is invoked on mount, and a production-bundle regression test exercises
both loading and reconnection; source-only tests do not cover this boundary. See the
[desktop setup and macOS keychain troubleshooting](../../apps/companion/README.md#connect-to-savia).
An interrupted segment that has not been committed may be lost; completed
segments remain recoverable.

Recording is independent of the Savia connection and does not save credentials.
A failure to start the macOS system audio tap uses system-audio permission
guidance instead of the generic capture failure. Check **System Settings →
Privacy & Security → Screen & System Audio Recording**. Trying microphone-only
capture can isolate a system-audio startup failure; it does not establish that
credentials were saved or that upload is connected. A generic capture failure
still does not identify its native cause. A recovered interrupted draft without
completed chunks must be discarded before Start recording is available again.
The pending-draft message explains that Discard removes that draft's local audio;
a draft with recoverable chunks continues to offer preview and upload.

Mobile records AAC-LC mono 24 kHz at 32 kbps for up to an hour with the app open.
Its completed M4A file is split into independently playable segments before upload.
Background/locked-screen capture remains outside this increment: the foreground
capture lifecycle still stops on application interruption.

## Desktop support diagnostics

Desktop diagnostics record fixed stage labels, numeric native/HTTP status codes,
timestamps, elapsed operation time, OS/architecture/version, and a diagnostic
build identifier. They exclude API keys, URLs, HTTP headers/bodies, response
text, device names, recording identifiers, audio, transcripts, and filesystem
paths. Local logging failures do not fail capture or credential operations.
Logs persist across launches and rotate to one previous file, retaining at most
512 KiB combined. macOS files are private to the current user (0600, directory
0700).

To share a failure: reproduce it, open **Connection settings**, and choose
**Export diagnostic log**. A `savia-companion-diagnostics-*.jsonl` file is written
to Downloads for manual sharing. Export has its own UI state and does not acquire
the capture mutex, so it remains available while recording startup or a connection
is busy. It sends nothing to Savia or to support automatically.

If the UI cannot export, macOS retains the current and previous logs under
`~/Library/Logs/com.hefesoft.savia.companion/` as `diagnostics.jsonl` and
`diagnostics.previous.jsonl`. The stage sequence distinguishes connection failure
before saving from keychain write/read failure and audio-helper startup failure.

## Upload and workspace isolation

A recording session has a stable UUID, owner, selected workspace, sources and an
immutable timeline. Upload requires consent and `recordings:upload`. Retrying
with the same session UUID and source list in the same owner and workspace scope
returns the saved title and upload progress, even after a rename. Clients compare
saved segment identities and send only pending audio. Each independently validated
Ogg or M4A segment has an actual byte count, SHA-256, source, sequence, start and
duration. When resuming, the desktop and mobile apps check the SHA-256 of every
saved segment against the local draft before sending pending audio. A mismatch
stops the upload and leaves the draft available locally.
The mobile app shares one cancellation signal across creation, segment upload
and finalization. A cancelled request can be reconciled on an explicit retry
using the same session UUID.
Desktop and mobile keep the local draft until Savia confirms the submitted
session, its segment count and its duration.

Conflicting retries are rejected. An exact retry still succeeds if the
session was finalized in the meantime. A new segment racing with finalization is
discarded if the finalized session has no reference to its audio. If storage
cleanup fails, retrying the segment can finish cleanup. Finalization checks declared
counts, contiguous sequences and non-overlap within each source. M4A timelines
tolerate at most 100 ms of AAC container padding at a boundary; Ogg tolerance is
1 ms. Declared session duration never exceeds 3,600 seconds. Incomplete uploads
cannot be processed.

R2 is authoritative for session manifests, immutable audio and job results.
Owner/workspace namespaces and scopes apply to every read and write. No public
audio URL or browser persistence is introduced. See the generated OpenAPI/Scalar
Companion group for exact request and response contracts.

## Durable transcription and summaries

Generating notes requires separate provider consent and `recordings:process`.
The scheduled Worker visits up to 32 queue entries per invocation, with at most
four operations running concurrently in that invocation. Preview and production
render a once-per-minute cron trigger. A conditional-write checkpoint in R2
advances the scan after each claimed wave of at most four entries. Later invocations
continue after its last key and wrap at the end. Only a wave that can start is
reserved; the time budget never strands the tail of a larger reserved batch.
This reaches entries beyond the first 1,000 and gives
each session one operation per visit, instead of letting the first long recording
consume every step while later sessions wait. Small queues can complete multiple
sweeps within one invocation. Concurrent scans use compare-and-swap to advance
the checkpoint.

If the initial queue entry could not be written, opening or refreshing the
session details repairs the entry for the already authorized processing run.

The checkpoint is a scan position, not a completion acknowledgment. Entries remain
until their processing run terminates. A crash, active lease, temporary read error,
or elapsed dispatch budget leaves the entry available on a later sweep. New entries
inserted behind the checkpoint are also visited on the next sweep. A batch stops
reserving new waves after its 45-second dispatch budget and completes the current
wave; this budget does not abort a provider request. One damaged entry does not stop the batch.
Each cron emits a `companion_session_batch` log with candidate, attempted-operation,
and dispatch-failure counts, without owners, transcripts, or provider credentials.

This provides bounded parallel processing and rotating service between sessions,
not tenant quotas, global provider rate limiting, autoscaling, or a completion-time
SLA. Four is a per-invocation concurrency limit; overlapping invocations can run
more calls across distinct sessions. At the default batch size a stable queue of
1,024 entries takes at least 32 cron invocations per sweep, and slow providers can
make it longer. Large sustained workloads still need capacity sizing and a dedicated
queue/consumer tier. Provider failures remain visible in session status and must
not be inferred solely from dispatch-failure logs.

Each operation acquires an R2 conditional-write lease, checks the
owner's current active workspace membership and resolves backend provider settings.
No bearer token or provider key is stored in a job. Lease ownership prevents
concurrent workers from submitting the same operation.

Transcripts persist after each segment. Summaries reduce bounded transcript groups
and preserve structured decisions, actions and open questions before final output.
Progress survives browser closure and backend restarts. Cancellation stops future
submissions, preserves saved results and does not undo a request already submitted.
The admin review keeps a confirmed start or cancellation visible when an earlier
refresh arrives late.
A provider timeout or crash after submission enters `needs_attention`; the system
does not automatically repeat a possibly billable request. A new explicit retry
requires renewed consent and acknowledgment of possible additional charges.
Each processing run has its own queue identity so cleanup of an older run cannot
remove a later retry.

Transcription defaults to automatic language detection (`auto`) when processing
starts for the first time. The optional `language` accepts `auto` or a two-letter
code (for example `en`, `pt`, `fr`, `de`, `it`). An explicit user
choice is stored on the job, used for every chunk, and always wins over
detection. The summary follows the transcript language. Later requests that
omit `language` keep the saved choice. The language can change between processing
steps. Switching language after transcripts exist requires explicit
`retranscribe` consent, replaces saved transcripts and summaries, and may be
billed again. Cancelled jobs and jobs that need attention also require
`retryAmbiguous` when switching language. Short audio-file notes accept the same
`language` and `retranscribe` options.

## Session names

New sessions start with a user-editable name that defaults to the local
day and hour (for example `Recording 2026-10-06 09:47`), never a bare
recording identifier. Desktop and mobile capture both offer the name for
editing before upload. Any owner with `recordings:upload` can rename a
session later with `PATCH /v1/companion/sessions/{id}` (`{name: 1..255 chars}`;
see the generated OpenAPI/Scalar Companion group for the exact contract);
admin and mobile review screens expose a rename action.
In the admin review screen, a completed rename updates the session list even if
you switch to another session while the save is in progress.
A completed deletion also updates the list if a refresh is still in progress.

When summary processing completes, a session whose name is still a generic
default (`Recording <hex>`, localized variants, or `Recording.m4a`) is
renamed automatically: the summary model returns a concise `title` (1..80
chars, in the meeting language) in the same provider call, and the worker
adopts it. If the model returns no usable title, the worker falls back to a
UTC day-hour name (`Recording YYYY-MM-DD HH:mm`) derived from creation time.
A user-chosen name is never overwritten.

## Review and questions

Library listing returns metadata; individual session reads retrieve saved transcripts
and notes, keeping long recordings from expanding every list response.

Before upload, the desktop inbox retains multiple stopped, interrupted, or
recovered meetings across launches. Each UUID has an independent native spool
and atomic metadata; the legacy single draft migrates without discarding chunks.
A corrupt meeting is isolated from healthy entries. New capture always attempts
both sources, retries each unavailable source three times, and retains a source
that already started. It fails only if neither can start.

One local player mixes both available sources on their chunk timelines, preserving
offsets and gaps. Native bounded Opus decoding produces 48 kHz mono PCM; WebAudio
schedules a 20-second lookahead and releases nodes on pause, seek, selection,
and close. Preview requires no connection, key, consent, or provider request.
Uploads remain explicit and individual. Finalization marks the meeting uploaded
for its API origin; local copies stay until confirmed deletion. Meeting names,
audio, and metadata are native files rather than browser storage. Files have
private permissions but are not application-encrypted; local deletion is not
secure erasure and retention consumes device disk space.

Recordings → Recording sessions shows one session with combined playback,
processing state, partial transcripts, summary and questions. When a session has
more than one Ogg source, the review screen offers a single “combined call”
player: it loads each source as one chained file and plays microphone and
system audio together in lockstep, so a meeting is heard as one conversation.
Use **Start combined playback** to start every source from the same user action;
if the browser cannot start a source, the review screen displays an error and
offers the original audio ZIP download for review.
**Download original audio (ZIP)** downloads every uploaded segment without
conversion, grouped into `microphone/` and `system/` folders with sequence-numbered
`.ogg` or `.m4a` filenames. The download is available after upload is finalized;
preparation fetches and archives one fragment at a time to avoid full-session
binary copies, disables the button, and errors allow retry. Switching sessions or
leaving the review cancels preparation. Combined calls keep one visible player.
A secondary source that starts later stays paused until its start time.
`GET /v1/companion/sessions/{id}/audio?source=` returns one source as a single
chained Ogg file for listening and download. Each validated complete logical
stream gets a distinct serial number and recomputed page checksums; codec packets,
granule positions and pre-skip remain intact. The endpoint requires a finalized
session with Ogg-only segments (desktop captures) and is capped at 64 MB.
The web review UI allows up to 60 seconds for each full-source audio download;
individual segment requests keep the standard API timeout.
For a finalized session with a single Ogg source, choose **Play full audio**.
For M4A or mixed-format sources, choose **Play audio segments** to load the
first available part. Playback advances in timeline order, loading one original
part at a time. Use **Previous part** and **Next part** to switch manually.
An interval between parts is flagged. If the browser blocks automatic playback,
press Play in the native controls. **Retry audio** retries a failed part.
Switching sources or sessions cancels obsolete requests and releases the player.
The ZIP remains available independently of browser playback support.

Open **Transcript** to search and highlight text or download all available
entries as a time-ordered text file. Choose a timestamp to hear that segment
from its original source. Playback of other tracks stops. Only the selected
segment is requested, and closing the player returns focus to the timestamp.
See [browser capture and review](recording-imports.md) for search and download.

A session with saved transcript segments can answer questions before all work is
complete. Answers include the source/sequence/time references sent as evidence.
For long transcripts, bounded lexical retrieval selects whole excerpts; the UI
explicitly identifies partial evidence. It is not a guarantee of exhaustive search
or speaker identification. Verify answers against the transcript and audio.

Existing audio-file imports and short recording APIs remain available under the
Audio files view. Summaries and answers never create business records or send
external messages automatically.

## Session deletion

Any owner with `recordings:delete` can permanently delete a session with
`DELETE /v1/companion/sessions/{id}` (see the generated OpenAPI/Scalar
Companion group for the exact contract); the admin review screen exposes a
delete action with confirmation. Deletion removes the recording data, every
audio chunk and the pending job-schedule entry for that owner/workspace.
Cross-workspace deletes return 404. The local Companion draft and billed
provider usage are unaffected.

Retry an interrupted deletion from the review screen. Savia resumes cleaning
up any audio still stored for the session in that workspace. If the session
was already removed, the screen closes the dialog and updates the list. Savia
retains a small deletion marker that prevents reuse of the old session ID.
To upload a local recording again, create a session with a new ID.

## Validation and limits

Automated integration tests cover a synthetic hour consisting of 120 real AAC
segments, immutable retry recovery, pagination beyond 1,000 stored objects,
workspace isolation, durable leases, cancellation and upload-to-question routing.
Scheduler tests exercise 1,105 persisted queue entries, checkpoint continuity across
new repository instances, conditional concurrent claims, deleted cursor keys,
wraparound, damaged-entry isolation, and bounded parallel dispatch. A two-session
integration verifies concurrent transcription and persisted summaries using the
R2 test binding and a fake provider. These are automated correctness checks, not a
production load benchmark.
Frontend tests exercise separate retry consent, progress, clearing stale answers,
combined-call playback of both sources, and session deletion with list removal.
These checks do not substitute for microphone/loopback recordings on physical
Windows/macOS/Android/iOS devices, Bluetooth changes, mobile force termination,
or a paid hour-long provider qualification. Record those results using
[the validation protocol](validation.md).

See [mobile capture](mobile.md), [download publication](downloads.md), and
[the existing epics](epics.md). OpenRouter's
[STT documentation](https://openrouter.ai/docs/guides/overview/multimodal/stt),
checked on 2026-10-03, distinguishes upload size from provider processing time.

### Remembered upload acknowledgement

The desktop app shows a permission disclaimer before the first upload. Explicit
acceptance persists in a versioned private native file; missing or corrupt data
requires a fresh acknowledgement. Connection settings can reset it. Each meeting
has its own explicit upload action, which confirms authorization for that meeting
in the backend request. Acceptance alone never starts an upload. The preference
does not contain credentials, names, or recording audio, and browser storage is
not used.
