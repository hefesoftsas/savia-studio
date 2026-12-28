# Companion model configuration

## Desktop Companion Runner

In the desktop app, open **Runner → Models**. Each task uses the selection
in effect when this device starts handling it, before it downloads a file.
Changing a model does not retry a job or regenerate previous results.

| Choice        | Used for                                                                      | Available models                                   |
| ------------- | ----------------------------------------------------------------------------- | -------------------------------------------------- |
| Agent         | Chat, virtual employees, image and document analysis, summaries and questions | Muse Ember 1.1 (default), GPT-6 Luna, GPT-5.6 Luna |
| Transcription | Audio sent to the Runner for transcription                                    | Muse Ember 1.1 (existing default), Gemini 4 Argon  |

The [OpenCode Go catalog](https://opencode.ai/inference/go/v1/models)
lists WAV input for Gemini 4 Argon. It does not list audio input for Muse
Ember 1.1. To use the audio-capable option, select it explicitly before
submitting the transcription. Model availability, usage limits and charges
can vary by account. Companion never switches models after a failure.

The desktop app reads the existing OpenCode Go profile on the device. Keep
the Go credential in OpenCode and enter only the Savia Runner key in the
Runner tab. A local profile check confirms the presence of a credential.
It cannot verify account limits or access to a particular model. **Diagnostic**
checks the Savia connection without submitting an AI request.

Choices last for the current connection unless you opt into keychain storage.
With a saved Runner key, the choices are stored with that server's entry.
Older entries and the headless Runner retain the original default. The web app
selects the Runner as the provider. Only the device chooses a model. Updated
servers accept the selected model in Studio document and transcription
receipts. Older servers receive the original receipt format and can still
show the default in saved metadata. Check **Agent activity** on the device
for the model used by a local job.

## Direct desktop Chat

The [Chat tab](desktop-chat.md#connect-a-provider) can use the device's
OpenCode Go profile, OpenAI, Anthropic Claude, OpenRouter or one public
OpenAI-compatible HTTPS service. Its catalog is independent of the fixed
Runner choices above. The native host loads the Go chat catalog and keeps a
bundled snapshot for offline discovery. The other lists come from each
connected service. A new chat starts with your default chat preset or the
current Runner selection. Selecting a model in Chat affects only that thread.
Runner, workspace model policies and server credentials stay unchanged.

The [personal build](desktop-chat.md#chatgpt-in-companion-personal) adds a
separate ChatGPT plan connection. Its account-scoped choices are distinct
from OpenAI API choices. An account change invalidates the old catalog and
a saved conversation never switches accounts automatically. Only models
listed for the selected account can receive requests. For Claude subscriptions,
see [Savia tools in Claude](desktop-chat.md#claude-subscriptions-and-savia).

The picker shows the destination, image and tool support, and context window where
available. Controls for effort, sampling, stop sequences and output limits
depend on the selected model. Some APIs only provide IDs, so support is
inferred conservatively and the service can still reject combinations.
[Agent tools](desktop-chat.md#choose-agents-and-skills) are available in Chat
through Pi. The Tools filter uses explicit capability metadata, including
Go’s tools flag and OpenRouter’s supported parameters. A missing flag leaves
tool availability unknown. A negative flag blocks tool-enabled requests.
An [imported agent](desktop-chat.md#reuse-codex-and-opencode-instructions)
can display a source model and reasoning hint. When the source names a model,
select a connected model or explicitly keep the current one. Review reasoning
options separately. Importing never connects a provider or applies credentials.
Comparing models starts a separate generation for each model. A tool-enabled
generation can make up to six model requests. Cross-provider comparisons
and Go models marked for training require explicit review before sending.

PDF and audio imports use the Go selections in the table above. Review the
processing model and resulting text before including it in a chat with
another provider. See [attachments](desktop-chat.md#attach-files).

## OpenRouter model configuration

Platform administrators manage defaults in **Keys and services → Platform
credentials → Meeting recordings**. Tenant administrators manage their tenant's
OpenRouter key, assistant model, transcription model, summary model, image-generation model and text-to-speech model in
**Keys and services → Services → Workspace credentials → OpenRouter**.
Select the workspace before editing. Administrators can manage only tenants
where they hold an active `tenant_admin` or `agency_admin` membership;
platform administrators retain access to platform defaults and all tenants.

The model fields use the same searchable OpenRouter catalog, with names,
capabilities and estimated token prices. Transcription suggestions include dedicated speech-to-text models
(such as Whisper when returned by OpenRouter) and chat models accepting audio
input and producing text; summary suggestions produce text. Assistant suggestions
support tools. Transcription models do not need tool support. The catalog requests
`text`, `transcription`, `image`, and `speech` output modalities and preserves all returned
models before filtering suggestions; popularity does not exclude lower-ranked
transcription models. The catalog uses the saved
key for the selected tenant, falling back to the shared key when inherited.
If the catalog cannot load, the panel reports it and retains saved model IDs.
Model IDs are syntax-validated; provider availability and format support can
still vary by model.

- **Transcription model** uses OpenRouter's `audio/transcriptions` API with JSON
  `input_audio` for dedicated speech-to-text models, or `chat/completions` with
  an `input_audio` message for chat models. The selected route is saved with the
  model; both routes use the same effective OpenRouter key. A tenant override takes priority over the global choice,
  then the deployment default (`google/gemini-2.5-flash` unless configured otherwise).
- **Summary model** uses OpenRouter text generation. A tenant override takes
  priority over a global summary choice, then the tenant's effective assistant
  model.
- Blank model fields inherit these defaults. Tenant **Save** persists the key and
  all model choices. Platform **Save models** updates the transcription,
  summary, image-generation, and text-to-speech choices.

Image generation and text-to-speech have independent selectors in the existing
OpenRouter settings panel, both globally and for each tenant. Blank tenant fields
inherit the corresponding platform choice. Blank platform fields leave that
operation unconfigured; the assistant model is not silently used for generation.
Suggestions include only models advertising the corresponding output capability.
Image generation is distinct from understanding received images: vision continues
to use the assistant or employee model. Transcription remains the model for
understanding received audio.

The generation selectors suggest inexpensive compatible models using catalog
prices with explicit billing units. Unknown or invalid prices do not count as
zero, and prices with different units are not treated as directly comparable.
Refresh the catalog to update suggestions; a refresh never replaces a saved
administrator selection. Recommendations describe published base rates, not a
quote for a particular resolution, duration, provider, or quality setting.

Saving these two generation model choices persists configuration only. It does
not synthesize speech, generate images, or enable automatic generated-media
replies in WhatsApp. Those provider and delivery adapters need a separate runtime
integration.

The assistant and recordings share the effective OpenRouter key for the tenant.
Keys remain encrypted on the server; the browser receives their configured or
inherited state and can replace or clear them. Stored keys are never returned.

Selections apply to subsequent requests, including processing saved recordings
in Savia. Completed notes remain cached; changing models does not regenerate
notes or initiate a provider request. A retained transcript is reused after a
summary failure, so changing the transcription model does not replace that
already saved transcript automatically.

Existing installations require `0014_assistant_meeting_models.sql` for SQLite/D1
and `0031_assistant_transcription_endpoint.sql` for SQLite/D1,
and `0042_assistant_generation_models.sql` for the generation selectors,
or the corresponding PostgreSQL migrations. This change does not enable Companion, publish
audio or start paid provider calls. Existing Whisper model IDs use the dedicated route when no route was saved;
other legacy IDs retain chat completions. Select a model from the catalog to save
its advertised route. Catalog availability does not verify Spanish quality,
accepted codecs, or provider limits; those require a controlled provider test.

Catalog capabilities and billing units follow OpenRouter's
[image-generation discovery](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)
and [text-to-speech discovery](https://openrouter.ai/docs/guides/overview/multimodal/tts)
documentation. Pricing suggestions are refreshed from provider metadata rather
than pinned to a particular model ID.
