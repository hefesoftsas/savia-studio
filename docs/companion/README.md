# Savia Companion

## Desktop chat

Open **Chat → model name → Providers** to use the local OpenCode Go profile
or connect OpenAI, Claude, OpenRouter or an OpenAI-compatible API. Search
models, compare replies, edit questions, review attachments and optionally
save an encrypted history. Runner keeps working independently. See the
[desktop chat guide](desktop-chat.md) for setup, privacy, presets, file
limits, shortcuts and how to stop a response.

On macOS, open [Chat → Live agents](desktop-chat.md#run-codex-or-opencode-on-macos)
to run the installed Codex or OpenCode CLI in a trusted project. Select native
models and skills, follow live activity and review requests for tool access.

For a personal local build, [use an existing subscription](desktop-chat.md#use-an-existing-subscription)
to select eligible ChatGPT models without an API key. You can also connect
Savia tools from Claude and chat there with a Claude subscription.

## Companion Runner

The desktop Companion can connect to a Savia API from its **Runner** tab. For
local development, enter `http://127.0.0.1:8787` or the origin of the local API.
Select **Get a key** to open **Connections** on that instance. Generate a Runner
key, paste it into Companion, then select **Connect**. Choose your models and
select **Start Runner** to take jobs. The key lasts 30 days. You can replace
or revoke it from **Connections**. An existing Savia OAuth access token with `savia.api.read` and
`savia.api.write` also works. A diagnostic can verify the
connection. Personal **Connections** shows the last authenticated heartbeat
and the active AI capabilities for your account. The separate recording
connection uses its own credentials.

Companion opens at 820 × 680 logical pixels when space permits. You can
resize the window or minimize it to the Windows taskbar or macOS Dock.
On macOS, select the Savia icon in the menu bar or the Dock to bring
Companion back. Runner keeps polling while the window is hidden or minimized.
Keep the Mac awake and connected. Quitting Companion or putting the Mac to
sleep interrupts polling.

### Models and agent activity

**Runner → Models** has separate choices for the agent and transcription.
The agent handles chat, images and documents, including recording summaries.
The audio choice applies to transcription jobs only. Both start with the existing
Muse Ember 1.1 setting. See [model configuration](model-configuration.md#desktop-companion-runner)
for alternatives and audio limitations. Changing a choice applies to the next
task and leaves work in progress on its original model. The selection alone
does not submit a job.

While the Runner is working, its tab shows an activity light. The status panel
shows the current operation and elapsed time. **Agent activity** opens the
latest local task automatically. Expand a task to review its timestamps, model,
file transfers, tool requests, delivery attempts and outcome. For example,
a request to search files means the model asked Savia to do so. Savia checks
permissions and handles execution separately. Check the originating conversation
for the result. A task such as a diagnostic can finish without using a model.

The desktop app keeps up to ten local task histories in memory, with up to 32
steps each. Changing connections or quitting clears the steps. The list also
shows recent jobs available from Savia. Remote jobs have no local steps.
The activity view leaves out prompts, replies, tool arguments, file contents,
keys and raw provider errors. If delivery is **Unconfirmed**, check the result
in Savia before submitting the task again.

### Remembering a Runner connection

Keys stay in memory by default. Select **Save in the keychain and reconnect
on launch** before connecting to save a verified key in the operating
system credential store. Each desktop app identifier and server origin
(scheme, hostname and port) has its own entry, separate from recording
credentials. Model choices stay in memory unless you save the key. With a
saved key, Companion also saves the two choices for that server. If saving
a change fails, the previous choices stay active. Use **Change** and enter
another address to switch servers.
Editing the address clears the key field. **Use saved key for this server**
retrieves only that server's key.

macOS may ask for permission again after a local build is re-signed.
If the keychain does not respond within 30 seconds, the connection form
becomes available again. A late response cannot replace a manually entered
connection.

On launch, Companion reconnects to the last saved server. By default, select
**Start Runner** to take jobs. After saving a verified key, open **Startup
and connection** to enable **Start processing on launch** for that key. The setting
stays with the keychain entry. Manually looking up a key never starts processing. **Stop
Runner** stops new claims and allows work already requested to finish.
Clear the checkbox to stay stopped on the next launch. Replacing the saved
key resets the checkbox. Companion warns during the final seven days if
automatic renewal is unavailable, paused or having trouble.

On macOS, **Open at macOS login** independently controls a per-user LaunchAgent
for this application identifier. It takes effect on the next sign-in. It stores
no key, URL or job data. Uncheck it before removing the app. macOS may require
approval in Login Items. The default is off.

If the network drops, the inventory refresh
retries every ten seconds and when the window regains focus or the network
returns. Enabled workspace sections and the Recordings tab follow instance
changes on the next successful refresh without restarting Companion. A refresh
never resubmits a diagnostic. Check recent jobs before
retrying a submission whose response was lost. An expired or rejected key
requires a new connection.

### Automatically renewing a Runner key

1. Save your desktop Runner key in the keychain. In **Runner → Startup and
   connection**, choose **Request automatic renewal**.
2. Open **Connections** in Savia while signed in to the same account. Compare
   the 16-character code with the one displayed in Companion. Approve only
   an exact match within 15 minutes. If the request expires, request it again.
3. Select **Start Runner**. Enable **Start processing on launch** if you want
   it to resume after closing Companion. Check for **Automatic renewal enabled**
   under **Startup and connection**.

Each key lasts 30 days. When seven days remain, the server marks the key due.
The running desktop switches keys between jobs, verifies its connection and
keeps the saved models and launch settings. It retries temporary failures.
The Mac must run Companion with a connection to that server at least once
during this window. If the key expires first, generate a new one and pair again.

For a lost device, revoke the key in **Connections**. **Disable renewal**
stops future changes and leaves the current key valid until its expiration.
Replacing or revoking the key also cancels the pairing. Forgetting a key on
the device clears local storage only. OAuth access tokens and separately
managed Linux device keys do not participate in desktop renewal.

### Connection history

The Runner keeps the last eight connection, outage, recovery, credential and
job-delivery health changes in memory. It shows categories and timestamps only;
the history is discarded when the app closes. **Copy Runner health history**
copies only allowlisted event categories and numeric timestamps after you select
the button. **Export diagnostic log** in Settings saves a bounded support log
with operation names, coarse outcomes, HTTP status codes, durations and basic
build/platform metadata. The inspected export path excludes credentials, server
addresses, job identifiers and payloads, recordings, transcripts and error
response text.

While processing, the status shows whether the Runner is working, sending
a result or retrying delivery. After a transient delivery failure, the desktop
app retries the same result with its original job ID and lease up to four
times over 20 seconds plus request time. The server accepts a matching receipt
once and returns it on identical replays. Closing the app clears the in-memory
result. Job payloads are never saved in the keychain.

On a compatible server, select **Resume diagnostic** on an interrupted device
check after its lease expires. The original job returns to the queue when the
account has no other active job. Only one Runner can acquire the new lease.
A stale lease cannot finish the reclaimed job. AI and external operations
are never re-executed automatically after a crash. Verify their outcome before
submitting new work.

Stop the Runner and open **Startup and connection**. Choose **Disconnect** to
clear an in-memory key, or **Forget key and disconnect** to remove the
current server's local key. Revocation is separate and is available in
**Connections** on Savia. If the system credential store is unavailable,
check its permissions. A successful server connection alone does not
confirm that the key was saved.

The Runner tab shows links for My Day, My Pages, My Appointments and
Recordings when the connected workspace has enabled the corresponding plugins
and your account has access. Recordings also requires Companion support on
the server. The list refreshes on connection, every ten seconds and when the
window gains focus, even while job processing is stopped. Links open Savia
with your browser session and never include the Runner key. The local
development API on port 8787 opens the admin app on port 5173.

When Recordings is disabled, Companion lets you finish an active capture,
then hides the recording tab and keeps local files. A recording connection
to another instance follows that instance's own settings, refreshed every
30 seconds and on focus. Standalone capture remains available without a
connection. Older servers that omit section information retain the previous
recording behavior and do not supply workspace links.

The desktop Runner uses the `opencode-go` credential in the local OpenCode
profile. Without that credential, you can still run a diagnostic. In
**Assistant options**, choose **Savia Companion Runner** to use the device's
agent model for a text conversation or virtual employee. The same model is
available for text edits in Pages, plugin authoring and inline code
suggestions in Studio. Savia still checks
access and executes authorized assistant tools on the server. The selected
context is sent to OpenCode Go. Review the selected model's usage and data
terms before sharing sensitive content.

The assistant defaults to the configured OpenRouter model. It reports when the
Runner is unavailable and leaves the provider selection in place so you can
retry or choose OpenRouter. On an updated Companion, the assistant can analyze
attached PNG, JPEG, and WebP images with the selected agent model. Each
Runner request can include up to 512 KiB of images. Connections indicates when image analysis is
available for your Runner.

In **Recordings**, choose **Transcription provider** for the audio and
**Summary provider** for the notes. OpenRouter is the default for both.
For Companion Runner, select an audio-capable transcription model on the
device. It can process WAV and captured Ogg Opus. macOS Companion converts
imported M4A and MP3 to WAV before submission. The short-lived Runner job
fetches the owner's authorized audio and removes the transfer copy after
processing. Session jobs keep both
provider choices while running. Retries can change the provider for remaining
work, and existing transcripts can be summarized independently.
In local development, `bun run dev` runs the session queue when
`COMPANION_ENABLED=true`. Keep Companion running while it processes Runner jobs.
The saved recording and session question APIs also accept
`provider: "companion-runner"` for transcript-based answers.

Studio extensions can request `provider: "companion-runner"` for PDF, DOCX, or
XLSX document analysis, including uploads and saved file retries. Remote imports
use the same provider choice and the extension's configured download hosts.
The Runner fetches the authorized file revision through its job lease. It sends
PDFs to OpenCode Go and extracts readable Word text and Excel cell values on
the device before sending the extracted text. It reports a readable-text error
for Office files that cannot be extracted within the analysis limits.
**Connections** shows which document formats the connected Runner supports.
Extensions can continue to choose `provider: "openrouter"`.

> Phase 2 update (2026-10-03): see [recording sessions](long-recording-next-phase.md)
> for one-hour capture, native draft recovery and durable processing. Short-sample
> limits and earlier verification results below describe the preceding increment.

Owner: Savia platform maintainers. Reviewed: 2026-10-05.
Status: bounded desktop/API validation implementation; hardware and live-provider gates pending.

Savia Companion is a proposed optional desktop application for manually recording
meetings, uploading audio to Savia, transcribing it, and producing reviewable
minutes with a language model. It is a platform capability; it assumes no
particular industry or meeting provider. The conversation's “Xabia Company” is
interpreted as Savia Companion for this scaffold; confirm the product name before
publishing installers or registering application identifiers.

## What exists today

`apps/companion` now includes a Tauri desktop host, capture controls and bounded
source processing through Savia. Active tenant members and platform administrators
can use their own recordings. Provider requests are opt-in and keep credentials on
the backend. Stopped tracks use mono Opus at a target
32 kbps. Stopped sources can be previewed locally from the native draft before
upload. Explicit Upload stores private samples in R2; Discard removes the local
draft. The desktop interface detects the OS/WebView language at launch; a manual
selection lasts only for the current window.
The desktop is a compact capture window. The main Savia app has a Recordings
page with authenticated playback/download and consented transcript/summary
generation. Notes persist on the backend and can be reviewed after reloading.
The WAV inspection CLI remains available for diagnostics.
See the [implementation status](implementation-status.md) for completed code versus
unpassed hardware/provider gates and the remaining epic scope.

| Document                                                                              | Purpose                                                                           |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [Workspace instructions](../../apps/companion/README.md)                              | Run the available CLI and tests; understand current limits.                       |
| [Desktop language](desktop-language.md)                                               | OS/WebView detection, Spanish fallback, and window-only language selection.       |
| [Model configuration](model-configuration.md)                                         | Choose desktop Runner models and manage the separate OpenRouter defaults.         |
| [Live-flow smoke test](live-flow-smoke.md)                                            | Real storage, playback, OpenRouter notes and the remaining macOS capture failure. |
| [Implementation status](implementation-status.md)                                     | Implemented prototype scope and remaining epic gates.                             |
| [Architecture and research](architecture.md)                                          | Deployment decision, component boundaries, reusable OSS and source links.         |
| [Detailed epics](epics.md)                                                            | Dependencies, stories, acceptance criteria, risks and completion gates.           |
| [Validation protocol](validation.md)                                                  | Real-device coverage, controlled audio tests and evidence templates.              |
| [First implementation plan](../superpowers/plans/2026-10-01-companion-feasibility.md) | Ordered next steps and review constraints for the capture proof.                  |

## Delivery strategy

Start with local native capture and Savia-managed remote transcription. Validate
Mac and Windows independently before building the complete meeting product. Use
OpenRouter for STT only after testing its current model capabilities and provider
privacy behavior; use a separate text model for meeting summaries. Do not deploy
an additional VPS transcription stack during the initial proof.

A service cannot capture a laptop's audio without a local recorder or a meeting
bot. Hosting a recorder's server component on a VPS would not remove native OS
capture work. Self-hosted STT remains a later option when measurements show that
privacy, cost, throughput or offline requirements justify operating it.

## Milestones and status

| Gate                    | Outcome                                                    | Current evidence                                                 |
| ----------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| G0: foundation          | Workspace, executable sample inspector, traceable plan     | Present; automated checks recorded in the change report.         |
| G1: native feasibility  | Audible mic and system samples on each initial OS          | Pending real-device tests.                                       |
| G2: service feasibility | Authorized upload and measured STT end-to-end              | One live synthetic sample passed; broader qualification pending. |
| G3: internal pilot      | Reviewed minutes, recoverable sessions, tenancy and quotas | Pending.                                                         |
| G4: distributable pilot | Signed packages, install/update/recovery test cases        | Pending.                                                         |
| G5: general release     | Sustained pilot metrics and operational ownership          | Pending.                                                         |

Do not set a delivery date from this document. After G1 and G2, estimate remaining
stories using measured effort and unresolved risks. Reliability, OS permissions,
Bluetooth switching, drift and signing are likely to dominate the schedule.
Track actual results in restricted evidence storage, and link sanitized reports
from the backlog. Never commit meeting audio, credentials or confidential transcripts.

## Foundation verification

On 2026-10-01, `bun install --lockfile-only --ignore-scripts` passed and
registered the dependency-free workspace. `bun run --cwd apps/companion test`
passed five synthetic WAV tests, and `audio:inspect --help` passed. Targeted
formatting and local documentation links were checked during integration. These
checks validate this scaffold only. That foundation check preceded desktop implementation; current build/test results
are recorded in the implementation status. The [live-flow smoke test](live-flow-smoke.md) records subsequent real provider
evidence and the remaining native capture failure.

See [Record and import audio](recording-imports.md) for browser microphone,
meeting tab and system audio capture, one-hour web meetings, private recovery,
linked tasks, audio imports up to 50 MB, and transcript search and download.

## Application downloads

Integrations → Apps lists published Android, Windows and macOS preview downloads.
See [download publication](downloads.md) for release prerequisites, asset naming
and the distinction between unpublished builds and available downloads.
