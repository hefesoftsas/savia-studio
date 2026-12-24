# Companion validation protocol

Owner: Savia platform maintainers. Reviewed: 2026-10-01.
Status: test protocol; one [macOS system-output smoke run](macos-system-audio-smoke.md) recorded. Full native and live-provider qualification remains pending.

## Evidence rules

Use synthetic speech/tone fixtures or recordings whose participants have explicitly
allowed this evaluation. Keep raw media, transcripts and provider responses in
restricted storage outside Git. Commit only sanitized aggregate reports and
fixture-generation code. Every result needs an immutable code revision, exact
OS/build, hardware/device identity and a reproducible procedure. Mark each run
`not-run`, `pass`, `fail` or `blocked`; an untested cell never counts as supported.

A passing unit test with generated WAV data only verifies the inspector. It does
not prove actual recording, permission behavior or transcription accuracy. Real
OS capture gates require native binaries and listening to produced files.

Provider validation must also exercise `CompanionService` without an injected
fetch adapter in the Workers runtime. Calling the native runtime fetch with the
service as its receiver throws `Illegal invocation` before any provider request;
adapter-only tests do not detect this failure. Keep the default transport bound
to the global runtime and verify an authorized synthetic upload through preview.

## Platform and device coverage

| Target                   | Minimum initial test cases                                                                                                         | Current status                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| macOS                    | Apple Silicon on oldest selected 14.2+ build and current supported release; built-in mic/output, USB headset and Bluetooth headset | Not run.                                       |
| Windows                  | Windows 11 x64 on oldest selected and current supported build; built-in audio, USB headset and Bluetooth headset                   | Not run.                                       |
| Additional architectures | Intel Mac, Windows ARM and Windows 10 build-specific tests                                                                         | Deferred; no support claim.                    |
| Meeting applications     | Teams, Zoom and Meet, with exact native/browser app versions recorded                                                              | Not run; test with allowed synthetic meetings. |

Test user permission grant, deny, revoke and re-grant. On macOS repeat with a signed
application on a fresh user profile. On Windows test microphone privacy settings,
endpoint changes and unavailable/exclusive devices. Confirm capture stops after
stop, discard, crash and logout according to the accepted session policy.

## Browser recording plugin

Use an isolated browser profile, a test workspace and a second tab with an
approved audio fixture. For automated tests, use a simulated microphone and
restrict network access to the local test server. Check the input meters with
the fixture playing. Muting the entire browser process can also silence the
shared tab track.

### Web meeting mode

1. Open **Recordings → Meeting**. Check both signals independently with
   **Test audio**. Verify that no recording or processing request is sent
   before consent. Start with the tested devices and check that the picker
   does not reopen. The video track should already have stopped.
2. Record two inputs for 60 minutes of active audio. Pause and resume,
   navigate to another page in the workspace, mark a moment from the
   floating controls and return to the meeting. Switch the foreground tab.
   Check that the timer excludes paused time and that the saved time only
   advances after both tracks have been acknowledged.
3. At automatic stop, expect 120 independently decodable 30-second Ogg Opus
   segments per source, a 3,600-second session and an idle processing job.
   Play each track and both together, seek across a segment boundary, jump
   to markers and check the last ten seconds. Verify that original downloads
   match the acknowledged segment digests.
4. In a separate take, interrupt uploads before stopping. Download the
   pending ZIP, verify its timeline and audio, restore the connection and
   retry. Check that the session contains a single copy of each segment.
   In another take, close the tab after one full pair. In a fresh tab,
   confirm recovery of the saved audio and markers. Verify that playback
   does not reopen the microphone or display picker.
5. With a test provider, start processing only after an explicit request,
   leave the review page and resume the run. Try concurrent requests for the
   same step. Verify one provider call per claimed step and no transcript
   in progress responses. Review an action, save it as a private task,
   toggle completion in **My Day** and follow the link back to the session.
   Check that another account and another workspace cannot read or update it.

### Quick recording

Check **Test audio** in each available mode. Both start actions must require
consent. Provide input to each meter separately and confirm that its signal
indicator remains visible through the next quiet interval. During the test
there should be no recording processor, generated WAV, upload or playback.
Start recording without a second picker or microphone request and check that
the recording clock starts at zero. Verify the saved WAV excludes the test
interval. Repeat with **End test**, a closed tab, a disconnected source and
the 60-second timeout. All test tracks must stop without an unsaved-audio
prompt. After the test, a new attempt must start with clear indicators.

1. Start with **Microphone only**. Confirm that no tab picker opens. Check
   that the permission checkbox gates capture and that closing the recorder
   while permission is pending releases any subsequently granted track.
2. Try **Microphone and meeting tab**. Cancel the picker, omit shared audio,
   then select a window instead of a tab. Each attempt should stop without
   requesting the microphone. On a valid selection, check that the video track
   ends immediately, both audio tracks are live and both meters respond.
3. Leave the shared source silent for the first 15 seconds while supplying
   microphone audio. Verify the warning clears when the tab begins playing.
   Pause, verify both audio tracks are disabled and the timer stops, then
   resume. Cancel an attempt to leave the page and verify capture continues.
4. Close the shared tab during recording. Check that the microphone stops
   and the partial WAV plays. Download it, simulate a failed save, then retry.
   The two requests must carry identical bytes, filename and upload ID. No
   upload should precede **Save recording**. Do not request paid processing.
5. Repeat until automatic stop. At 16 kHz, expect 1,500 active seconds and a
   48,000,044-byte mono PCM16 WAV. Check every minute against the fixture,
   import the result, and compare the stored bytes with the local copy.
6. Search a session transcript, open a matching timestamp with the keyboard,
   and close it with Escape. Verify that only that segment was requested,
   focus returns to the timestamp, and text export includes filtered-out
   entries. Check one continuous Ogg source and a segmented M4A session.

For system audio, use a controlled desktop call or approved local audio player
and a browser and OS that offer audio sharing. Record the browser, OS, selected
surface and audio-sharing settings. Physical capture needs validation on each
target setup.

1. Choose **Microphone and system audio** when available. Cancel the picker,
   select a tab or an unknown surface, and omit shared audio in separate trials.
   Each attempt should end before the microphone permission prompt.
2. Select Entire screen or a supported window with audio enabled, then allow
   the microphone. Verify the video track ends immediately and the two meters
   respond independently. Check for other app sounds or notifications in the
   resulting WAV.
3. Keep shared audio silent for 15 seconds while speaking into the microphone.
   Check the warning, then play the fixture and verify it clears. In a new
   take, supply shared sound and leave the microphone silent for 15 seconds.
   Verify that the microphone warning clears when speech begins. Check the
   eight-second warning with both inputs silent. Stop sharing during capture
   and verify the partial WAV is available for review.

## Short capture experiment

1. Record environment, selected source devices, code revision and permission state.
2. Start recording manually. Confirm source labels, indicator and live levels.
   Pause and resume once; confirm the timer freezes while paused, the take
   continues on resume, and paused time is excluded from the recorded duration.
3. Feed distinct synthetic spoken phrases into the microphone and selected output,
   including a synchronization marker. Never use a generated PCM fixture alone as
   evidence that the OS supplied audio.
4. Record mic-only, output-only, both, and all-sources-disabled runs. For combined
   capture retain separate source files and a shared manifest.
5. Stop and verify files are finalized and independently decodable. Listen to both
   sources. Confirm expected phrases and markers, and record acoustic bleed.
6. Inspect a short finalized PCM16 WAV copy using:

   ```sh
   pnpm --filter @savia/companion audio:inspect /absolute/path/to/sample.wav
   ```

7. Record metrics and listening findings; reject silent or missing-source output.
   RMS/zero ratios are diagnostics, not universal speech quality thresholds.
8. Repeat deny/revoke and device-disconnect cases; verify truthful failure messages
   instead of an apparently successful recording containing silence.

## Sustained and failure experiments

Run 5-minute smoke tests, 30-minute baseline tests and 2-hour qualification tests.
These durations are proposed validation coverage, not product duration limits.
Before each qualification series, agree allowable source skew, drift, gap length,
CPU/memory, disk growth and clipping with the product/audio owners. Record numeric
thresholds and measured values in the report; do not retroactively move a threshold
to turn a failed run into a pass.

| Failure or transition                          | Required evidence                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Bluetooth connect/disconnect or profile switch | Actual routes before/after, detected gap, sample rate change and UI outcome.                                         |
| USB unplug/replug / default output change      | No unintended source switch; gap/recovery timeline is explicit.                                                      |
| Sleep/wake / wall clock adjustment             | Monotonic offsets remain ordered; discontinuity is visible.                                                          |
| Crash / force quit during write                | Finalized prior chunks recover; incomplete tail is identified, not uploaded as valid.                                |
| Disk quota/full / permission denied            | Capture/backpressure policy is visible and media stays bounded.                                                      |
| Network outage / reconnect / revoked token     | No loss of retained accepted chunks; only missing authorized chunks resume.                                          |
| Duplicate upload / delayed acknowledgement     | Same logical chunk produces one persisted transcript result.                                                         |
| Provider accepted then timed out               | Ambiguous billed attempt is reconciled; no blind unlimited retry.                                                    |
| Stop/cancel/discard/delete                     | Native handles close; queued work and retention follow the defined state transitions.                                |
| Pause/resume during capture                    | Timer freezes while paused; resume appends to the same take with no overlap; stop from paused finalizes prior audio. |
| Two tenants requesting the same object/job     | All unauthorized access is denied, including temporary URLs and retries.                                             |

Inspect every upload chunk with an independent decoder, including chunks whose
boundaries split speech. Arbitrary byte slicing and unfinalized recorder fragments
are invalid. Measure missing/duplicated words and distinguish local capture gaps
from STT failures. Provider speaker indexes may reset per chunk; do not merge them
into global identities without a tested reconciliation method.

## Provider benchmark

Only run paid requests after an authorized test account, bounded spending ceiling
and permitted fixture set are configured. This change makes no provider calls.
Run the same independently decodable samples against each candidate STT model:
Spanish single speaker, Spanish multi-speaker, accents, domain vocabulary,
crosstalk, background noise, silence and bilingual segments.

Capture model ID, actual provider if available, request format, audio seconds,
payload bytes, submit/finish times, returned capabilities, usage/cost, failures and
retry decisions. Score against a human-checked reference using word error rate,
missing/duplicated boundary words and timestamp alignment; diarization needs its
own labeled reference and scoring. Missing provider usage must be represented as
unknown, not zero. Separate upload latency, queue wait, STT latency and summary
latency. Do not embed current prices as permanent expectations.

Confirm privacy/retention policy for the actual STT route and selected model.
Prove supported routing controls rather than inheriting assumptions from chat.
If mandatory policy cannot be enforced, the model fails eligibility even if its
transcript quality is high. Validate timeout, rate limiting, malformed responses,
partial completion and cancellation in contract tests before a live benchmark.

## Result template

```text
Run ID / date / operator:
Epic and story:
Commit / native build identity / signing state:
OS version and build / CPU architecture:
Devices / drivers / firmware / selected input and output:
Meeting app and version:
Permissions and privacy settings:
Fixture identity / permitted-use record / reference transcript:
Capture duration / source tracks / container and codec:
Provider / model / provider-policy evidence date:
Pre-agreed thresholds:
Expected behavior:
Observed behavior and metric values:
Restricted evidence location / sanitized report link:
Cost (known, estimated or unknown) / billed attempts:
Result (not-run, pass, fail, blocked):
Failure classification / reproduction / next owner:
Reviewer and gate decision:
```

## First go/no-go

Pass G1 separately for each initial OS only when microphone and output are audible,
permissions are truthful, files decode, start/stop releases resources and route
changes are represented honestly. If a platform fails, retain its evidence and
change the adapter or support scope before expanding UI/backend work. Pass G2 only
when actual authorized upload/STT runs, tenant isolation, limits and policy checks
succeed. Later pilot gates add recovery, long sessions, summary evaluation and
signed installer qualification; a demo recording alone does not pass them.
