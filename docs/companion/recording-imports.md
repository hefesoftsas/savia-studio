# Record and import audio

The Recordings page accepts audio from your computer and from connected Google
Drive, OneDrive Personal, and OneDrive for Business accounts. Imported files remain
private to the current account and are stored in Savia; edits to the source cloud
file do not synchronize with the saved recording.

## Record a meeting in the browser

If Savia offers an update, reload it before starting a meeting. The browser
revalidates the recorder script and styles against the current module manifest.
Save any open take before reloading.

### Choose a recording mode

|                        | Meeting                                 | Quick recording                             |
| ---------------------- | --------------------------------------- | ------------------------------------------- |
| Open                   | **Recordings → Meeting**                | **Recordings → Audio files → Record audio** |
| Active recording limit | 60 minutes                              | Up to 25 minutes                            |
| Audio                  | One Ogg Opus track per input            | One mixed WAV                               |
| Saving                 | Private, every 30 seconds after consent | Manual, after review                        |
| Find it later          | **Recording sessions**                  | **Audio files**                             |

Both modes work in the web app without a runner or extension. Check your
organization’s recording policy and obtain permission from participants.

### Meeting

1. Use a recent desktop Chrome or Edge in an active Savia workspace. Rename
   the meeting if needed. Choose **Microphone and meeting tab** for a browser
   call. Select **Microphone and system audio** for a desktop app, or
   **Microphone only** for people in the room. Pick your microphone from the
   list. Some browsers show device names only after a successful audio check.
2. Choose **Test audio**. In the browser picker, select the meeting tab or a
   supported screen or window for system capture and enable audio sharing.
   Allow microphone access. Speak and play sound on the other end. Check that
   each meter responds. The test stops after 60 seconds and saves nothing.
   Choose **Change inputs** to release the inputs and change the microphone.
3. Confirm permission to record and save privately in Savia. **Start recording**
   reuses the tested inputs. If you skip the test, the browser asks for the
   inputs when recording starts. Savia discards the video track immediately.
   If a shared source lacks audio, choose another source and try again.
4. The timer counts recorded audio. **Pause recording** pauses both inputs.
   Type an optional note and choose **Important**, **Decision** or **Task**.
   The timestamp records the point when you started typing or pressed the
   button. You can mark up to 120 moments. While navigating within the same
   Savia workspace, use the floating recorder to pause, resume, mark a moment,
   return to the meeting or stop.
5. **Stop recording** saves the final partial block. The recording also
   stops after an hour or if an input disconnects. Keep the browser tab
   open until **Meeting saved** appears. The saved time shows the end of
   the audio confirmed on all requested tracks. If saving stalls, check
   your connection and select **Retry saving**. The browser retries
   transient errors and reuses the same meeting and block identifiers.
   If you cannot reconnect, choose **Download pending files (ZIP)** after
   stopping. Keep this private copy safe. It contains just the unconfirmed
   Ogg files and a JSON timeline with pending markers. Downloading leaves
   the queue available to retry while the tab stays open.
6. Choose **Review meeting**. Play both tracks together or one at a time,
   seek to a timestamp or jump to a marker. **Download original audio (ZIP)**
   preserves the original files by input. To request transcription and a draft
   summary, review the provider notice and choose **Generate transcript and
   summary**. This separate step uses the configured OpenRouter settings
   and may incur charges. Recording alone never starts it. Leave the review
   page open while the request runs. If you leave, return to this session and
   select **Continue processing** to resume the same run. If a provider
   outcome is uncertain, check usage before confirming a retry.
7. Review a task marker or an action from the summary. Edit the title and
   optional due date before confirming. Linked tasks are private to your
   account in the active workspace. Complete or reopen them in the meeting
   or **My Day → Tasks**. The link opens the source meeting. No task is
   automatically assigned to another person. Deleting the meeting also
   deletes its markers and linked tasks.

### Recover a closed meeting

Open **Meeting → Unfinished meetings** or **Recording sessions**. Select
the meeting and choose **Recover audio** after checking that the recording
has stopped on all devices. Verify the saved time and confirm. This closes
the session to further uploads. If more blocks arrived, refresh before
retrying. A tab that closes between the two uploads may leave one track
shorter. The review page flags recovered audio.

Only confirmed audio and markers within the recovered timeline can be
restored. There is no persistent recording cache in the browser. A crash,
reload, sign-out or workspace change can lose the current block and any
backlog awaiting upload. With an unreliable connection this may be longer
than 30 seconds. Before the first successful upload there may be nothing
to recover. Reopening Savia never restarts audio capture.

### Quick recording

1. Open **Recordings → Audio files → Record audio**. **Microphone only** is
   selected by default. Choose **Microphone and meeting tab** for a call in
   another browser tab. When screen sharing is available, **Microphone and
   system audio** can include a desktop call in an app such as Zoom or Teams.
   Headphones help avoid recording the same speech twice. Switching sources
   clears the permission checkbox.
2. Confirm that you have permission to record. Choose **Test audio** to
   check the inputs first, or **Start recording** to record immediately.
   For a meeting tab, select that tab and enable audio sharing in the browser
   picker. For system audio, select a screen (Entire screen is recommended) or
   a supported window and enable system audio in the picker. Allow the
   microphone when prompted. Savia stops the picker’s video track immediately
   and never stores video.
3. If you cancel or omit shared audio, recording does not start. Tab mode
   accepts only a browser tab. System mode rejects tabs, unknown surfaces and
   selections without live shared audio before requesting microphone access.
   Retry with a supported selection or explicitly choose another mode.
4. During the optional test, speak and play sound from the meeting. Each
   meter shows the current level. **Signal detected** stays visible once that
   input has received sound. Background noise can also trigger this indicator.
   **Start recording** reuses the selected inputs and starts a new file at
   zero. The test creates no recording and uploads nothing. **End test**
   releases the inputs and returns to source selection. The test also ends
   after 60 seconds or if an input disconnects.
5. During recording, a warning appears after eight seconds of near silence
   across the inputs. In a shared mode, if only one input has received sound
   after 15 seconds, check the microphone or the shared source named in the
   warning. **Pause recording** disables both inputs and freezes the timer.
   The browser sharing session stays open. **Resume recording** continues the
   same take. Paused time is excluded from the file and displayed duration.
   A reminder appears in the last minute of the available recording time.
6. Choose **Stop recording**, even while paused, to listen and edit the name.
   If an audio track ends or capture stalls, Savia stops both inputs and offers
   the audio received so far for review. If there is no audio, check the inputs
   and record again.
7. **Download a copy (.wav)** saves the take on your device, including after a
   failed upload. **Save recording** uploads it to your private Savia library.
   Neither action starts transcription or a summary.

The browser mixes the inputs into one mono PCM16 WAV file. It requests 16 kHz
for speech and stops at 25 minutes of audio (48,000,044 bytes). If the browser
uses a different rate, the timer shows the actual limit, capped at 25 minutes
and 50 MB. Keep the tab open. Unsaved audio lives in memory. The recorder asks
before discarding audio or leaving the screen, and requests a browser warning on
reload or close. These warnings cannot recover a take after a crash, sign-out,
or account change. Download or save before leaving.

[Screen and tab audio availability](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
depends on the browser, operating system and selected surface. A window may
include audio from other apps or notifications, and some pickers offer no
audio sharing. Check the meters and avoid sharing sensitive sounds. If local draft recovery is required, [desktop Companion](long-recording-next-phase.md)
can keep a pending draft on the device.

## Upload and review

1. Open **Recordings → Audio files → Upload recording**.
2. Use **Local disk** to select a file, or choose a connected drive, search by
   filename, and choose **Import** beside the desired audio file.
3. Listen to the saved recording or download the original audio.
4. To request a transcript and meeting notes, check the providers and language
   and choose **Generate summary**. Uploading alone does not send audio to an
   AI provider. Processing may incur charges.

In **Audio files** and **Recording sessions**, open **Transcript** to search
the available text without regard to case or accents. Clear the search to show
all entries. **Download transcript (.txt)** always includes the full available
transcript, even when filtered. Session entries include timestamps and source
labels in chronological order. In a finalized session, choose a timestamp to
listen to just that original segment. Close the player to return to the same
search result. Search and export run locally and do not start additional
processing.

If the upload response is lost, retry from the open form. Choose **Retry upload**
for a local file, **Import** again for the same cloud file, or **Save recording**
again for a browser recording. These actions reuse the original upload
identifier. If Savia already saved the same file, it returns that recording.
If you deleted that recording before retrying, start a new upload or import. For
a browser draft still open, choose **Save recording** again after Savia
reports the deletion. That action saves the take with a new identifier.
The browser allows up to five minutes for both local uploads and cloud imports.
Cloud imports include the server's download from the connected drive and the
save to Savia.

The transcript language remains selectable after processing. Retrying a summary
in the saved language reuses the saved transcript. Changing the language asks you
to confirm that the transcript and summary will be replaced and transcription may
incur another provider charge. **Automatic** is the saved language choice when no
explicit language was selected; Savia does not claim a detected-language result
unless the transcription provider supplies one.

On mobile, the selected audio leads the page. When multiple recordings are available,
use **Select a recording** to switch; desktop keeps the list beside the player.
If the audio download stalls, use **Refresh** to try again.

## Delete saved audio files

Select an audio file and choose **Delete recording**, then confirm with
**Delete permanently**. Savia deletes that account's saved audio, transcript, summary, and all associated
assistant conversations and messages, including recording chats from different
workspaces. The original file on your device or connected drive is preserved.
Canceling leaves the recording unchanged. If conversation cleanup fails, the audio
is preserved so deletion can be retried. If deletion fails, the recording stays
in the list and can be retried. Deletion is disabled during uploads or processing.
Savia retains an empty deletion marker for the old identifier so a delayed
upload retry cannot restore the deleted audio.
Deleting a workspace also clears the recording-processing and deletion markers
for audio stored in that workspace.

## Access and privacy

All active tenant members can use **Recordings**, regardless of role. Platform
administrators can also use it. Users without an active membership cannot access
the feature. Audio, transcripts, notes, and connected-drive imports belong to the
authenticated user; tenant membership, including an administrator role, does not
grant access to another member's recordings.

Opening or saving existing notes checks recording ownership through storage
metadata. Audio is downloaded for playback or audio processing.

The deployment must still enable `COMPANION_ENABLED=true`. Preview enables it;
production remains disabled until explicitly configured.

## Limits and connections

- Supported imports: MP3, WAV, M4A, and OGG/Opus (including `.opus` and `.oga`
  extensions), up to **50 MB**
  (50,000,000 bytes) per file. Both local uploads and cloud downloads enforce the
  actual byte limit on the server. Invalid audio is rejected.
- Imported recordings have no 60-second duration limit. Duration appears when it
  can be determined from the audio; otherwise the original file remains available
  for playback and download.
- The short capture/transcription validation endpoints used by Savia Companion
  keep their existing limits. Imports use a separate binary upload route so they
  do not need base64 encoding in the browser.
- Cloud choices require both an enabled provider and a connected personal account.
  Configure these accounts in **Personal integrations**. Sign-in with Google or
  Microsoft alone does not grant file access. A disconnected or expired connection
  must be connected again before import. If the connection changes while the
  form is open, search again in the connected drive. If the selected drive is
  no longer available, the form switches to **Local disk**.
- File access and credentials remain on the server. The server resolves the
  authenticated user's connection and reads the selected file identifier; the
  browser never submits a download URL or a provider token.
- Transcription depends on the configured OpenRouter model/provider's formats,
  payload limits, and timeout. Saving a 50 MB file does not guarantee that every
  transcription provider accepts it. A processing failure preserves the saved
  audio and any successfully saved transcript. Processing is never automatically
  retried.
- When OpenRouter rejects a processing request, Savia shows the operation and
  upstream HTTP status. Provider response content and credentials are not shown.
  If transcription completed before a later summary failure, reload the saved
  notes to recover the transcript and retry only the summary when appropriate.

## API

The generated OpenAPI reference documents the binary upload and cloud import
endpoints, together with the existing recording list, audio download, deletion,
and consented notes endpoints. Recording metadata includes the original filename,
origin, audio format, byte count, and nullable duration for imported files.
