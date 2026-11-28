# Localization

Owner: Core UI team. Reviewed: 2026-10-03.

Savia supports Spanish (`es`, default), English (`en`) and Portuguese (`pt`) in
its built-in administration, low-code UI and shipped extensions. The selected locale controls system
copy, accessibility labels, validation and presentation of record values.
Changing languages preserves mounted forms and unsaved edits, including email,
registration, SSO and social sign-in settings. Office and page search retain
their current settings while the interface changes language. The selection
is stored in `localStorage` under `savia.locale` and restored on the next
visit, so the UI language persists between sessions on the same device.
Public forms persist independently with the same key.

## Coverage

Module catalogs cover permissions, roles, accounts, users, tenants, branding,
credentials, assistant settings, public forms, collection and field designers,
record lists and details, relationships, imports, workflows, integration
configuration, personal connections and virtual AI employees. Appointment booking,
public reservation wizards, page search, Companion downloads and My Day
calendars, mail, tasks and dashboard widgets also use ES/EN/PT catalogs. Solution package catalogs, previews and manifests resolve
package, object and field labels through the same ES/EN/PT fallback while
stored names, option values and records remain unchanged. Shared navigation,
dialogs, pagination and basic form controls also use the selected language. Public forms have an independent language
selector and do not initialize the authenticated administration application.

The existing react-admin catalogs remain the source for standard admin actions.
Module catalogs live in `apps/admin/src/i18n/locales/` or alongside their
feature in `apps/admin/src/features/` as `*messages.ts`. Each message contains
Spanish, English and Portuguese entries in that order. `useMessages(catalog)`
provides typed lookup and `%{name}` interpolation. React renders the result as
text; interpolation does not interpret HTML or recursively replace values.

## Record labels and values

Fields and static options can define `labels.es`, `labels.en` and `labels.pt`.
The designer exposes these translations separately from the default label.
Missing translations fall back to the existing label. Translating an option
never changes its stored value. Custom view aliases and authored content are
preserved; they are not looked up in a global text replacement dictionary.

Formatting uses `es-CO`, `en-US` and `pt-BR`. Currency codes and precision come
from the field configuration. Dates, booleans and numeric displays follow the
active locale while serialized values remain unchanged. Native date/time picker
chrome may follow the browser or operating system language.

Currency editing accepts the selected locale's decimal and grouping separators.
It rejects malformed grouping rather than guessing a different numeric value.
An input focused before a language change finishes parsing with its original
editing locale, then displays the committed value in the new locale.

Shared record validation accepts an optional locale. UI callers supply it;
legacy API callers that omit it retain their previous messages. No storage
migration is required. This change uses the existing preference store and does
not introduce a new browser persistence layer.

## Contribution and regression contract

Add product copy to the owning catalog and call its translator in the component.
Use locale-aware formatters for values and stable identifiers for state and API
payloads. Never translate enum values, currency codes, JSON keys, provider IDs,
user-entered text or record values. Include the translator or locale in memo
and effect dependencies when their work depends on translated text. A settings
request depends on its tenant, client and retry state. Store its message key
and translate it during rendering so a language change preserves loaded values,
drafts and pending saves.

The existing admin test lane runs `i18n/coverage.test.ts`. It checks that every
core and feature module message has three nonempty translations with matching interpolation
tokens. Its TypeScript AST scan rejects literal visible JSX text, accessibility
and presentation attributes, and direct conditional/template copy in the
explicit core directories listed in that test. Reviewed technical examples,
brands and translation keys have exact file/text exceptions with reasons in
`source-exceptions.json`.

Shipped extensions use the same ES/EN/PT contract through
`@savia/studio-shared/plugin-localization` (`translatePluginMessage`,
`resolveLocalizedContent`, `localizeExternalError`) and the optional
`PluginLocaleProvider` React context. The host bridges its selected locale
without remounting extension screens, so drafts are retained. Each extension
owns its `messages`/`locales` catalog; the workbench translator falls back
to the authored caption when a key is absent, never translating stored values,
IDs or raw provider details. Extension manifests may provide optional
`labels`/`descriptions` overrides. DisplayText and FormHtml fields accept
optional per-locale content with fallback to the authored default; the
FormHtml/React sandbox exposes `locale` and `t(catalog, key, params)` and
accepts parent locale updates only from its host. Structured external failures
are mapped to a localized message while the original service detail stays
available verbatim.

This is a scoped regression contract, not proof of translation quality or a scan
of arbitrary runtime data. Dynamic object maps, JSON-schema diagnostics and
unlisted provider codes need normal review. Integration responses and
user-authored content without translations are not automatically translated.
Their owners must provide localized content when needed.

FormHtml markup is sanitized after the selected locale's template is rendered.
Supported formatting, links and `data-savia-set-value` buttons remain usable.
Unsupported link schemes and executable HTML are removed before insertion.

Tests also verify locale switching without remounting the real admin context,
field/option labels, validation, interpolation, currency parsing and preservation
of focused drafts. Browser verification should exercise all three languages,
small screens and saving an unchanged numeric value after a language switch.

Companion mobile ships matching ES/EN/PT ARB catalogs and follows the device
language. Recording and draft file sizes use the active locale's decimal
separator. Flutter widget tests require the Flutter SDK; the admin lane does
not execute mobile tests.
