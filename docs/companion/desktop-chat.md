# Chat in Savia Companion

Open **Chat** in the desktop app. You can leave a recording or a Runner task
in progress and switch back at any time. A dot on the Chat tab indicates that
a reply is in progress, including a reply in another conversation.

## Start a conversation

1. Use your device's OpenCode Go profile, or open **Providers** from the
   model picker or the footer to connect another service. You can use
   external providers even when OpenCode is not installed.
2. Select the model name above the conversation. Search by name, ID or
   provider. Narrow the list by service, image input or adjustable reasoning
   effort. Use the arrow keys to browse, then press **Enter** to choose.
   The initial selection comes from your default chat preset or your
   current Runner model. Connecting a service never changes that selection.
3. Write a message or choose a suggested task. **Enter** sends it and
   **Shift + Enter** adds a line. A suggestion fills the draft for you to edit.
4. Read the reply as it arrives. Use **Stop generating** or **Esc** to cancel
   the request on this device. Partial text remains marked as stopped. The
   provider may already have processed some or all of the request.

Chat sends requests directly from the device. It works independently of
the Savia key, job queue and recording permissions. No Savia workspace data,
recording or Runner credential is automatically added to a prompt. The
standard chat and its Pi tools have no shell or workspace access. Their
conversations are separate from both the web assistant and the Runner log.
For a local coding project on macOS, open [Live agents](#run-codex-or-opencode-on-macos).

## Run Codex or OpenCode on macOS

1. Install and sign in to your chosen CLI on this Mac. Open **Chat → Live
   agents**, or choose **Live Codex and OpenCode** from the agent picker.
   **Installed** means that Companion found an executable. The CLI checks
   which accounts, providers, models and tools are available.
2. Choose **Codex** or **OpenCode** and select a trusted folder in the macOS
   picker. For a first test, choose **Use temporary folder**. It starts empty.
   Move any results you want to keep before changing folders or quitting
   Companion. Reconnecting to the same temporary folder keeps its contents.
3. Review the access notice and confirm that you trust the project before
   connecting. Project instructions, plugins and servers can run code or
   reach outside this folder. A working directory is not a security boundary.
4. Select a native agent, model and optional skills. Try **See what it can
   do** in a temporary folder, or ask for a read-only review in a project.
   The suggestion fills the draft. Press **Enter** to send. The CLI uses
   its own account, provider and usage limits. A request may incur charges.
5. Follow the response and expand **Activity** for public plan steps, tool
   status, times and permission decisions. Click the activity indicator in
   the title bar to find the current action. **Back to chat** preserves both
   views and their drafts. A pending review appears on the live agents
   button even when you are reading a regular chat.

The two CLIs expose different choices.

| Program                                                       | Native controls and behavior                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Codex App Server](https://learn.chatgpt.com/docs/app-server) | Companion starts an ephemeral, read-only thread with network access disabled in the command sandbox. Choose a model and up to 16 enabled, unambiguous native skills per message. A configured role requests delegation from the main agent. The main agent decides whether it can start that role.                               |
| [OpenCode ACP](https://opencode.ai/docs/cli/acp/)             | Choose from the reported primary modes and models, including connected Go models when available. The combined skills and commands menu accepts one selection per message. A command may run project-specific actions. Visible [subagents](https://opencode.ai/docs/agents/) are delegation requests to the current primary mode. |

Look for a dispatch event to confirm that the main agent launched a
subagent. A numbered label such as **Subagent 1** identifies its tool steps
when the CLI supplies the link. Either program can return the main reply
while a child is still working. **Listening for updates** keeps the connection
open for later messages and linked permission requests. A CLI can omit a
final child status. Only events published to this connection are visible.
Sessions created in other windows are separate.

### Review access and stop a session

Choose **Review permission** to read the operation before deciding. **Allow
once** applies to that request alone. **Deny** rejects it. A single tool
can issue several requests. Companion rejects unsupported requests and
checks previews for missing details, excessive size and common credential
patterns. Review the full action even if it passes these checks. Companion never accepts a
permanent permission change. A CLI can already have access to local files,
plugins, tools or external services. OpenCode keeps its native database,
history and saved permissions. Companion asks for review of allowed tool
rules for this process and preserves existing [denials](https://opencode.ai/docs/permissions/).
These checks cannot guarantee a prompt for every side effect.

**Stop and disconnect** or **Esc** during a task interrupts the session.
**Disconnect** closes an idle connection, including its update listener.
Completed changes and work already sent to a provider may persist. A session
also closes after an hour idle, an hour on a single request or ten minutes
waiting for a permission decision. The transcript remains visible until a
new session starts or the app closes. The timeline keeps the latest 250
steps per turn and omits private reasoning and raw tool output. Review any
model response before copying it.

Live agents use private standard input and output with the installed CLI.
Companion does not copy its ChatGPT vault, Pi library, saved chats or
recordings into these sessions. Native CLI history and billing policies
still apply. Changing the agent or model in an existing thread asks for
confirmation before sending context. Start a new session to keep contexts
separate. For reusable text profiles with Pi, see
[importing local instructions](#reuse-codex-and-opencode-instructions).

## Choose agents and skills

Use **Agents** beside the message field to select Researcher, Writer,
Planner or Reviewer. Select **Manage agents** to inspect their tools,
duplicate a built-in or create an agent. Give the new agent a name,
description and instructions. Keep the current model or assign one from
a connected provider. Select optional skills and local tools, save the agent
and choose **Apply selection**. Creating or selecting an agent sends nothing.

Choosing an agent with an assigned model sets that model for the conversation.
You can change the model afterward. A missing model or disconnected account
stays unavailable until you reconnect or select a different destination.
Selecting a skill by itself keeps the current model. The selection applies
to subsequent messages in this chat and can be included in a preset. Use
**Use standard chat** to clear the agent and skills. This keeps the model.

In the message field, type `@` for agent suggestions or `/skill:` for skills.
Use the arrow keys and **Enter** or press **Tab** to accept a suggestion.
A matching command selects the item and leaves the rest of the draft for
review. **Esc** closes the suggestions. The quick skill list supports
multiple selections. Use **Skills → Manage skills** to create a skill,
duplicate one, or copy it as Markdown.

### Use the included skills

Companion includes eight skills. The four below are installed alongside
`source-review`, `clear-writing`, `task-planning` and `quality-review`. They
remain available across restarts with history disabled. Choose a skill in
the picker or type its command, such as `/skill:check-figures`. Only selected
skills apply to a conversation. If you already imported one under the same
name, your editable copy takes precedence.

| Skill                                                    | Suggested use                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Meeting decisions](skills/meeting-decisions/SKILL.md)   | Turn notes into decisions, owners, deadlines and open questions.                      |
| [Compare options](skills/compare-options/SKILL.md)       | Evaluate proposals against common criteria and highlight missing evidence.            |
| [Check figures](skills/check-figures/SKILL.md)           | Reconcile totals and percentages. Enable Calculator on a custom agent for arithmetic. |
| [Issue reproduction](skills/issue-reproduction/SKILL.md) | Draft test steps and acceptance criteria from a bug report.                           |

### Reuse Codex and OpenCode instructions

Open **Skills → Manage skills → Codex and OpenCode** or the corresponding
**Manage agents** view. The desktop app lists names, origins, approximate
sizes and the presence of supporting folders. Filter by origin or search
by name. Opening a row reads that file for review. **Cancel** discards the
draft. **Save** adds an editable copy. Select the saved card and choose
**Apply selection** to use it. The original stays untouched. Use **Refresh**
to pick up filesystem changes. No background synchronization is performed.

| Source                                                                       | User folders                       | Supported text                                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| [Codex skills](https://learn.chatgpt.com/docs/build-skills)                  | `~/.codex/skills/<name>/SKILL.md`  | Markdown instructions with a name and description                               |
| Shared skills                                                                | `~/.agents/skills/<name>/SKILL.md` | The shared location appears once                                                |
| [OpenCode skills](https://opencode.ai/docs/skills/)                          | `~/.config/opencode/skills`        | Skill directories, grouped directories and top-level Markdown files             |
| [Codex agents](https://learn.chatgpt.com/docs/agent-configuration/subagents) | `~/.codex/agents/*.toml`           | Inline `developer_instructions`, with optional name, description and model hint |
| [OpenCode agents](https://opencode.ai/docs/agents/)                          | `~/.config/opencode/agents`        | Markdown body, optional frontmatter and nested agent folders                    |

The app honors absolute `CODEX_HOME`, `XDG_CONFIG_HOME` and
`OPENCODE_CONFIG_DIR` settings visible to its process. Discovery is limited
to user folders, up to 2,048 directory entries and 512 results. It skips
hidden folders, plugin caches, configuration files and links below a
configured root. OpenCode grouping is bounded to four levels. If a file
changes during review, refresh the list and open it again.

To use a project file such as `.opencode/agents/reviewer.md` or
`.codex/agents/reviewer.toml`, choose **Import file** from the appropriate
library tab. Supply a UTF-8 file up to 128 KiB. A portable skill can look
like this.

```markdown
---
name: decision-log
description: Identify decisions, owners and open questions in supplied notes.
---

List decisions with their owners and deadlines. Mark missing information
as unknown. Group open questions separately.
```

Skill names use lowercase letters, digits and single hyphens. Names are
limited to 64 characters, descriptions to 1,024 and instructions to 96,000.
Complete missing fields before saving. A library can contain 96 custom
skills and 24 custom agents. Choose up to 32 skills per conversation.
Custom copies remain in memory for the session unless you opt into
[encrypted history](#find-save-or-remove-chats).

Only reviewed text is reusable through this importer. It does not install packages, run
scripts, resolve includes, follow referenced files or adopt source permissions,
tools, MCP servers, credentials or provider settings. Local tools start off.
If a profile specifies a model, explicitly choose a connected model or
**Keep current model** before saving. A reasoning hint is informational.
Set reasoning in the chat's model options when supported. Treat files as
untrusted and remove secrets or private information before saving. The
importer rejects some common credential patterns but cannot detect every
secret. Opening, reviewing or saving a profile sends nothing to a provider.
Using the selected instructions in a message shares them with the chosen
model, subject to the existing delivery checks.

Built-in agents and role configurations that only specify a model have no
portable instruction body. Under **Agents → Manage agents → Codex and
OpenCode → Adaptations for Pi**, review optional text examples for the
[Savia Luna roles](agents/codex/) and the [four OpenCode roles](agents/opencode/).
These templates work with material supplied in chat. They do not launch
Codex or OpenCode, inherit their file access or start subagents. The examples
stay separate from detected files and never activate automatically.

### See what an agent does

A tool-enabled agent uses the [Pi agent loop](https://github.com/earendil-works/pi/tree/main/packages/agent)
with Companion's native provider transport. Each tool is opt-in through the
selected agent. Expand the activity row beneath the model name for the
active skills, model rounds, tool timestamps, results and any plan checklist.
The view contains public progress only. Partial text can appear while the
model is preparing a tool request. The last model answer is the reply used
for subsequent conversation context.

| Tool           | What it can do                                                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Calculator     | Evaluate arithmetic with numbers, parentheses, signs, addition, subtraction, multiplication, division and remainder.                                  |
| Clock          | Return the current date, time and time zone from this device.                                                                                         |
| Search text    | Find up to eight excerpts in user text and text attachments included in this request. It cannot access other conversations, files on disk or the web. |
| Plan checklist | Display up to 16 proposed steps. Checking off an item in a plan is a model report and does not perform an external action.                            |
| Read skill     | Load a selected skill by name when the model requests it. Other library entries are inaccessible.                                                     |

Without **Read skill**, the selected skill instructions accompany the first
request. With it, the model receives a list of selected names and descriptions
and may request the corresponding instructions. A selected skill larger than
32 KiB always travels with the initial request, in full, because it exceeds
the individual tool result budget. Oversized requests fail before sending.
The model receives agent
instructions and tool results. Ordinary chats and agents with no tools use
a single generation per selected model.

Each selected model can request up to five tool rounds with at most four
calls per round, followed by a final response. Additional requests count
toward provider usage and can incur charges. A comparison runs a separate
loop for each destination. **Stop generating** cancels pending work on
this device. A tool failure never switches accounts, models or billing
methods. When a catalog explicitly rules out tools, select a different
model or use an agent with no tools. The **Tools** filter shows only models
that advertise support. Some catalogs omit this information.

The native host validates every returned call. Continuations are bound to
the original provider, model, conversation, request and allowed tools.
Encrypted reasoning items required to continue a stateless ChatGPT request
stay in native memory. They never enter the WebView, transcripts or exports.
This integration does not grant the agent access to a shell, the local
filesystem, browsers, Runner credentials or business actions.

## Use an existing subscription

### ChatGPT in Companion Personal

The separate **Savia Companion Personal** desktop build supports
[Sign in with ChatGPT](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
for personal use on this device. Access depends on eligibility for ChatGPT
Plus or Pro and the selected workspace. Authorizing the plan is independent
of signing in to Savia. It does not import ChatGPT conversations or use
saved Codex credentials. No OpenAI API key is required for this connection.

1. In **Chat**, click **Use my ChatGPT plan** if this is your first connection,
   or open **Providers → ChatGPT**. Click **Continue with ChatGPT**.
2. In the system browser, choose your account and workspace. Review and
   authorize plan usage. Return to Companion. You can cancel a pending
   sign-in in Companion. An unanswered request expires after ten minutes.
   If sign-in succeeds without plan permission, the account is saved with
   **Enable plan usage**. That account cannot list models or send requests.
   Choose the button to review consent in the browser, or sign out. A
   canceled or denied sign-in creates no account.
3. Dismiss the first-use notice and select a model. **View models** returns
   to the account catalog. Connecting an account does not change a thread's
   current model or send a prompt. To make a model the default for new
   conversations, save it in a preset.
4. **Using ChatGPT plan** appears beside the composer when a selected
   destination uses the plan. Requests may use included allowance or
   credits according to your ChatGPT settings. **Manage usage** opens
   [ChatGPT usage settings](https://chatgpt.com/settings/usage). If a
   limit pauses requests, check the applicable limit and choose **Resume**
   when ready. This checks the model list. It never replays a prompt or
   switches to API billing. A subsequent request can still hit the limit.

Companion retrieves the account's [visible models and capabilities](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
and streams text from the public Responses endpoint. It sends the selected
conversation context with each request and disables server-side response
storage. Image input and reasoning effort require matching catalog metadata.
The [plan route](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
does not accept the API sampling, stop or output-token controls offered for
some other providers. PDF analysis and audio transcription still require a
separate, explicit OpenCode Go operation. Runner jobs and meeting processing
are unchanged.

Companion requests a stream of events and validates the event format even
when the network omits the usual media type. A reply is complete only when
ChatGPT confirms completion. A network page, invalid event or interrupted
stream produces a distinct error. Retrying is always a manual action.

After an update, macOS may ask for permission to access the keychain.
Verify the application name and respond in the system dialog. If the prompt
stays open for more than 30 seconds, the provider list can still finish
loading when you approve it. **Providers → Retry** starts another check.

**Managing accounts.** The native host keeps an encrypted session on the
device, with a dedicated key in the OS credential store, separate from
optional chat history. It renews eligible sessions as needed. Under
**Providers → ChatGPT**, choose **Add another account** for a new account
or workspace and **Use account** to select an existing one. Only the
active account supplies models. A saved conversation keeps its original
account reference, even if another account offers the same model name.

**Sign out** stops that account's running replies in this instance, attempts
to revoke the renewable session and removes the local tokens. A masked
account label, the local host ID and registration mapping let you sign back
in to the same account. If remote revocation cannot be confirmed, disconnect
Companion in ChatGPT settings. **Forget account** is available after sign-out.
It removes the registration from this device and breaks the link between
that profile and previous chats. Neither action deletes conversations.
See [OpenAI's account and session guidance](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

### Claude subscriptions and Savia

[Anthropic restricts Claude subscription sign-in](https://code.claude.com/docs/en/legal-and-compliance)
to its supported applications. [Claude Platform linked billing](https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app)
is separate and cannot link a Claude subscription. Direct chat with Claude
inside Companion requires an Anthropic API key and separate API billing.

To use a subscription, open **Providers → Claude → Use my subscription in
Claude → Open Claude connectors**. Companion opens the official settings
page without sending a prompt, file, key or tenant address. In Savia, copy
the full URL of a protected server from **Tenant settings → MCP servers**.
In Claude, [add a custom connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
select automatic OAuth registration and review the requested Savia grants.
The conversation takes place in Claude. Your organization may require
administrator approval. See the [Savia MCP setup](../remote-mcp.md#claude-setup).

## Connect a provider

| Selection             | How to connect                                                                                                                                                                        | Catalog and chat                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenCode Go           | Set up the local OpenCode profile named `opencode-go` with an API key. Use **Check profile** after configuring it.                                                                    | Companion reads the [public model catalog](https://opencode.ai/inference/go/v1/models) without sending credentials. It keeps text-in, text-out chat models and sends requests with the local Go credential and a conversation session ID.             |
| OpenAI API            | Enter an OpenAI API key. [OpenAI bills API use separately from ChatGPT subscriptions](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform). | Companion filters the [account model list](https://developers.openai.com/api/reference/resources/models/methods/list) to known chat families and uses Chat Completions. Models requiring the Responses API alone are outside this connection's scope. |
| Claude                | Use an API key from the Anthropic Console.                                                                                                                                            | Companion reads the [Claude model list](https://platform.claude.com/docs/en/api/models/list) and uses the [Messages streaming protocol](https://platform.claude.com/docs/en/build-with-claude/streaming).                                             |
| OpenRouter            | Enter an OpenRouter API key.                                                                                                                                                          | The [model catalog](https://openrouter.ai/docs/api_reference/models) is requested from `/api/v1/models/user` for this key. Requests disable provider fallbacks and require parameter support.                                                         |
| OpenAI-compatible API | Enter a trusted public HTTPS base URL and the key issued by that service.                                                                                                             | One compatible connection can be active at a time. It must accept bearer authorization, return a `data` array with model IDs from `GET /models` and support streaming `POST /chat/completions`.                                                       |

For API connections, enter the key only in the matching **Providers** form. Click **Connect** to
request the model list. This sends no prompt and starts no generation.
Choose a model from the results to use it. Account permissions, available
credit, actual model access and accepted parameter combinations are determined
by each service. A successful catalog lookup cannot verify all of them.

Keys are session-only by default. **Save in the system keychain** lets the
native host restore a service on this device. It refreshes the catalog when
you open Chat. Provider keys are separate from chat history, Runner settings,
Savia credentials and exports. **Disconnect** removes the connection and its
saved key on this device. It leaves conversations intact. Revoke the key at
the service if needed. OpenCode manages its own profile separately.

A compatible server receives its own key and the messages you send to it.
Verify the operator and the base URL first. Use a domain and the default
HTTPS port. Omit credentials, query strings, fragments and the final route.
For example, a service with a chat route at
`https://api.example.org/v1/chat/completions` needs the base
`https://api.example.org/v1`. The native host checks the destination, rejects
private addresses, pins the validated addresses and refuses redirects. Changing
the base URL gives the connection a new identity. An old chat cannot silently
switch to the new server even if the model IDs match.

Use **Refresh models** in a connected provider's details to update its catalog.
The bundled Go snapshot contains 34 chat models. During a network outage the
picker indicates the bundled or last loaded list. If an external service
denies catalog access or returns no chat models, Companion stops offering
its previous list. A missing model or disconnected service leaves the saved
selection intact. Reconnect or explicitly choose a different model.

## Review what is sent

- A change of provider that would share earlier conversation turns, an edited
  question or a retried prompt opens a review before sending. The dialog
  lists the destinations. Cancel to keep editing your draft. Increasing the
  context can require a new review if it includes earlier turns.
- A comparison across services requires review before either request starts.
  Each service receives the selected branch, including applicable instructions
  and attachments. Each request can use quota separately.
- Models flagged by Go for training show a warning and require confirmation
  for each send. Check the selected service's privacy terms before sharing
  sensitive information. The absence of this flag does not guarantee a
  particular retention or training policy.

## Choose models and reuse settings

- Changing the model applies to the next message in this conversation. Every
  reply identifies its own model. Changes in Chat leave Runner jobs and
  Runner preferences alone.
- **Compare models** in the model picker lets you select a second model.
  The next send makes **two requests**, each with the same visible context.
  Both replies are retained as versions. Wide windows show them side by
  side. In a compact window use the numbered model buttons to move between
  replies. **Use this reply** selects the context for your next message.
  The model in the header still controls which model answers next.
- Open **Model settings** with the sliders beside the message field. You can
  set system instructions, reasoning effort and the transcription model.
  **Advanced parameters** includes temperature (0–2), Top P (0–1), maximum
  output tokens (1–32,768), previous turns (0–63), and up to four stop
  sequences of 256 UTF-8 bytes each. Empty controls leave optional parameters
  to the provider. Claude Messages needs an output limit and defaults to
  4,096 tokens here. The picker and settings reflect model capabilities when
  available. The Claude temperature limit is 1. Reducing context, changing
  a parameter or removing an image may be necessary for a comparison.
  Companion never retries automatically or substitutes a model.
- Select **Save preset** to name a setup. Check **Use for new chats** to make
  it the default. Manage presets in **Saved presets**. Unpin the default to
  start new conversations with the Runner model again.
- The book button opens **Prompt templates**. Create, edit or delete reusable
  text and insert it into a draft. Templates and presets are session-only
  until you enable local history. Saving either is an explicit library action
  even when performed from a temporary chat.

Only the selected path is sent. Companion includes up to 63 previous
question-and-answer pairs and drops older whole pairs when necessary to fit
the 1 MiB request limit. Set previous turns to zero to send the new question
and optional system instructions alone. An oversized new message is rejected
before it is sent. Input and output token counts appear when supplied by the
provider. Usage depends on the model, settings and attachments.

## Work with replies

- Edit a question to create a new version. Regenerate with the model currently
  shown in the header. The arrows beside a message switch versions, including
  any follow-up messages belonging to that version.
- Open **Message options** to fork the selected path into a new chat. A fork
  of a temporary chat is also temporary. Forking does not request another
  reply. Ratings are local to the conversation.
- **Delete from here** asks before removing a message and its descendants.
  Other branches remain available. Deleting the last remaining branch removes
  the conversation.
- Copy a message, code block or link with its copy control. Replies support
  Markdown, lists, code and tables. The desktop view skips raw HTML and
  remote images. It offers link copying without navigating the app.
- If the reply is interrupted or rejected, check the error, settings and
  account limits before retrying. A retry, continuation or regeneration
  starts another request and may consume quota.

## Attach files

Use the paperclip, paste files, or drop them on the message field. Attach up
to four files together. Select a file chip to review it or use its remove
button to leave it out.

| File                                                    | Processing                                                                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain text, Markdown, CSV, JSON and common source files | Read locally as UTF-8. Up to 100,000 characters per file.                                                                                                                                      |
| DOCX and XLSX                                           | Extract text locally from a bounded archive up to 5 MiB. Embedded objects and macros are not executed.                                                                                         |
| PNG, JPEG and WebP                                      | Include the image with the message. Each image is limited to 512 KiB before encoding and the whole request must fit 1 MiB.                                                                     |
| PDF                                                     | Confirm a separate request to an eligible OpenCode Go model. Review the returned text or summary before attaching it. The file limit is 5 MiB.                                                 |
| WAV, OGG, MP3 and M4A                                   | Confirm a separate transcription request and select the audio model. Supported decoding depends on the device. The input limit is 50,000,000 bytes. Review the transcript before attaching it. |

PDF and audio import require a separate OpenCode Go profile. The review
identifies the destination before sending the file. If the current model
is outside the Runner PDF list, select an eligible Go model explicitly.
Only the reviewed text goes into the draft. A PDF can be summarized or exceed
the extraction limit. Check the [audio capability notes](model-configuration.md#desktop-companion-runner)
before transcribing. Sending the draft to the selected chat provider is a
separate action. Only share content you are authorized to process.

## Find, save or remove chats

Open **Chat history** with the clock button. It stays visible as a sidebar
from 800 pixels wide. Search titles and messages across versions. The chat
menu lets you rename, pin, export or delete a conversation. You can keep
working on a different chat while an earlier reply is still streaming.

By default, chats remain in the current app session. Select **This session
only → Save on this device** to persist the current and future conversations,
their attachments, settings, ratings, public agent activity, templates, presets,
custom agents and skills. Open a **New
temporary chat** to exclude its messages from storage. Drafts are never
written to the history snapshot. Temporary mode does not change how the
provider processes a request.

The native backend maintains a versioned encrypted snapshot in the app's
private data directory. A separate random key lives in macOS Keychain or
Windows Credential Manager. The library belongs to this app and OS user,
independently of Savia workspaces. It does not sync across devices. The
browser preview cannot send requests or persist history. The library supports
500 conversations, 50 presets, 100 templates, 24 custom agents, 32 custom
skills and up to 4,096 messages per
conversation, within a combined 16 MiB encrypted-history data limit.

If you see **Unsaved changes**, open that status for recovery steps. A keychain
failure, unreadable history or conflicting write never silently replaces a
saved copy. Export needed changes before quitting. **Turn off chat history**
asks before erasing the stored copy and keeps your current window in memory.
**Export Markdown** writes an unencrypted file to Downloads after confirmation.
It contains the visible branch and attachment names, excluding the original
files, system instructions, agent activity, other versions and ratings. Exported files remain
in Downloads when history is cleared.

## Keyboard shortcuts

| Action                            | Shortcut             |
| --------------------------------- | -------------------- |
| Send a message                    | Enter                |
| Insert a line break               | Shift + Enter        |
| Stop generation or close a dialog | Esc                  |
| Search conversations              | Cmd/Ctrl + K         |
| New chat                          | Cmd/Ctrl + Shift + O |
| Choose model                      | Cmd/Ctrl + Shift + M |
| Prompt templates                  | Cmd/Ctrl + /         |

The conversation controls and preset workflow draw on the
[LibreChat chatting guide](https://www.librechat.ai/docs/user_guides/chatting)
and [model picker guide](https://www.librechat.ai/docs/user_guides/models).
Companion uses its own desktop interface, storage and native connection.
