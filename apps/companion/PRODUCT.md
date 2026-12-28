# Savia Companion product context

## Platform

Desktop application for macOS and Windows with a React WebView and native capture.
The preview supports manually started sessions up to one hour of recorded audio,
with pause/resume that keeps one take; paused wall-clock time is excluded from
the one-hour budget and the timeline continues where audio stopped.
Real-device support claims require the platform validation protocol.

## Purpose and users

Savia users record their own permitted meetings, inspect source tracks and request
remote transcription and a reviewable summary. Audio, transcripts, processing progress and notes persist privately in Savia.
A private native meeting inbox preserves completed segments after interruption
and retains multiple meetings across launches. New recordings preserve earlier
meetings. Each meeting can be renamed, previewed, uploaded individually, or
explicitly deleted. A single local player combines both sources on their stored
timeline without an API connection or upload. Uploaded local copies remain until
deleted. Capture always attempts both sources with three attempts per unavailable
source and keeps any available source; it fails if neither can start.

Desktop Chat supports the device's OpenCode Go profile and separate
OpenAI, Claude, OpenRouter and compatible API connections. Users can choose
a model, branch a conversation, compare responses, reuse settings and opt
into a private local history. Users can build agents, combine skills and
inspect the local tools used to answer each message. A send authorizes the
selected agent to run a bounded loop with the chosen model and tools. File
processing requires an explicit user action. Switching tabs preserves ongoing recordings, chat
replies and Runner tasks. A personal local edition lets eligible users
authorize ChatGPT plan usage. Claude users can open the official connector
settings to work with Savia in Claude.

On macOS, users can start a separate live Codex or OpenCode session in a
trusted project or a temporary folder. They can choose native models and
skills, request delegation, review tool permissions one at a time and follow
public activity. The selected program owns its account and project access.
Returning to the regular chat keeps the live session available.

## Constraints

Workspace provider keys stay on the server. The native desktop host owns
personal Chat connections. Each key remains in memory unless the user opts
into the OS keychain for that provider. Approving ChatGPT plan access saves
a renewable session in a separate encrypted vault on this device. The user
can switch accounts, sign out or forget an inactive registration.
Chat credentials are never included
in conversation data or used for Runner jobs. Cross-provider context sharing
requires review before sending. No automatic recording or business writes.
The Savia credential stays in memory; only an explicit “remember on this
device” opt-in stores origin and token in the OS keychain and reconnects on
launch, removable at any time from connection settings.
Microphone and output sources are not speaker identities. Keep Savia attribution.
The monorepo's current monochrome interface and emerald theme are the visual
reference; this app extends that family. Controls must work with keyboard input
and report native/backend failures clearly. The interface ships in Spanish,
English and Portuguese: it detects the OS/WebView language at each launch and
falls back to Spanish. A manual choice in connection settings lasts for the
current window only; the app does not persist that preference.

Upload uses a button on each local meeting. A startup disclaimer explains
participant authorization and per-meeting responsibility; acceptance persists
in a versioned private native preference and can be reset in connection settings.
Acceptance never uploads audio automatically. Help icons sit beside the label
they explain, and their floating bubbles stay within the viewport.
