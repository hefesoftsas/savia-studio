import { useState, type FormEvent } from "react";
import { ActionIcon } from "../action-icon";
import {
  transcriptionModels,
  modelNames,
  type RunnerModels,
} from "../runner-models";
import {
  configuration,
  defaults,
  effortChoices,
  maxPresets,
  withModel,
  type ChatModel,
  type Configuration,
  type Library,
  type Preset,
} from "./conversation";
import { IconButton, type Translator } from "./ui";
import { modelLabel, serviceName, unpack, type Directory } from "./catalog";

const effortLabels = {
  none: "chatNone",
  minimal: "chatMinimal",
  low: "chatLow",
  medium: "chatMedium",
  high: "chatHigh",
  xhigh: "chatExtraHigh",
  max: "chatMax",
} as const;

type SettingsProps = {
  current: Configuration;
  dir: Directory;
  library: Library;
  t: Translator;
  apply: (next: Configuration) => void;
};

const parameters = [
  { id: "temperature", label: "chatTemperature", min: 0, max: 2, step: "any" },
  { id: "topP", label: "chatTopP", min: 0, max: 1, step: "any" },
  { id: "maxTokens", label: "chatMaxTokens", min: 1, max: 32768, step: 1 },
  { id: "contextTurns", label: "chatContext", min: 0, max: 63, step: 1 },
] as const;

export function Settings({
  current,
  dir,
  models,
  library,
  apply,
  t,
  savePresets,
}: SettingsProps & {
  models: RunnerModels;
  savePresets: (presets: Preset[], defaultPreset: string | null) => void;
}) {
  const [values, setValues] = useState(current);
  const selected = dir.choices.get(values.model);
  const [nonce, refresh] = useState(0);
  const [name, setName] = useState("");
  const [validation, setValidation] = useState<
    "chatInvalidSettings" | "chatPresetExists" | "chatPresetLimit"
  >();
  const [savingPreset, setSavingPreset] = useState(false);
  const [useDefault, setUseDefault] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<string>();

  const reset = (next: Configuration) => {
    setValues(next);
    setValidation(undefined);
    refresh((v) => v + 1);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const stop = String(data.get("stop") || "")
      .split(/\r?\n/)
      .filter(Boolean);
    const numbers = Object.fromEntries(
      parameters.map(({ id }) => {
        const raw = data.get(id);
        return [id, raw ? Number(raw) : undefined];
      }),
    );
    const parsed = configuration.safeParse({
      ...values,
      ...numbers,
      stop: stop.length ? stop : undefined,
    });
    if (!parsed.success) {
      setValidation("chatInvalidSettings");
      return;
    }
    if (savingPreset) {
      if (!name.trim()) {
        setValidation("chatInvalidSettings");
        return;
      }
      if (
        library.presets.some(
          (p) =>
            p.id !== editing &&
            p.name.toLowerCase() === name.trim().toLowerCase(),
        )
      ) {
        setValidation("chatPresetExists");
        return;
      }
      if (!editing && library.presets.length >= maxPresets) {
        setValidation("chatPresetLimit");
        return;
      }
      const preset = {
        id: editing ?? crypto.randomUUID(),
        name: name.trim(),
        settings: parsed.data,
      };
      const list = editing
        ? library.presets.map((p) => (p.id === editing ? preset : p))
        : [...library.presets, preset];
      savePresets(
        list,
        useDefault
          ? preset.id
          : library.defaultPreset === editing
            ? null
            : library.defaultPreset,
      );
    }
    apply(parsed.data);
  };

  return (
    <form className="chat-form" onSubmit={submit}>
      <label>
        {t("chatModel")}
        <select
          value={values.model}
          onChange={(e) =>
            setValues(
              withModel(
                values,
                e.target.value as ChatModel,
                dir.choices.get(e.target.value as ChatModel),
              ),
            )
          }
        >
          {!selected && (
            <option value={values.model}>
              {modelLabel(values.model, dir)}
            </option>
          )}
          {dir.providers
            .filter((p) => p.models.length > 0)
            .map((p) => (
              <optgroup key={p.id} label={serviceName(p)}>
                {Array.from(dir.choices.values())
                  .filter((option) => option.provider.id === p.id)
                  .map((option) => (
                    <option
                      key={option.model}
                      value={option.model}
                      disabled={!p.connected}
                    >
                      {option.name}
                    </option>
                  ))}
              </optgroup>
            ))}
        </select>
      </label>
      <label>
        {t("chatInstructions")}
        <textarea
          rows={3}
          maxLength={8000}
          value={values.instructions}
          placeholder={t("chatInstructionsHint")}
          onChange={(e) =>
            setValues({ ...values, instructions: e.target.value })
          }
        />
      </label>
      {!!selected?.efforts.length && (
        <label>
          {t("chatEffort")}
          <select
            value={values.effort ?? ""}
            onChange={(e) =>
              setValues({
                ...values,
                effort: (e.target.value ||
                  undefined) as Configuration["effort"],
              })
            }
          >
            <option value="">{t("chatAuto")}</option>
            {effortChoices
              .filter((key) => selected.efforts.includes(key))
              .map((key) => (
                <option key={key} value={key}>
                  {t(effortLabels[key])}
                </option>
              ))}
          </select>
        </label>
      )}
      <details className="chat-advanced">
        <summary>{t("chatAdvanced")}</summary>
        <p className="chat-caption">{t("chatProviderOptions")}</p>
        <div key={nonce} className="chat-parameter-grid">
          {parameters
            .filter(({ id }) =>
              id === "temperature"
                ? selected?.temperature
                : id === "topP"
                  ? selected?.topP
                  : id !== "maxTokens" ||
                    !unpack(values.model).provider.startsWith("chatgpt-"),
            )
            .map(({ id, label, min, max: ceiling, step }) => {
              const max =
                id === "temperature" && selected?.provider.kind === "anthropic"
                  ? 1
                  : id === "maxTokens" && selected?.output
                    ? Math.min(ceiling, selected.output)
                    : ceiling;
              return (
                <label key={id}>
                  {t(label)}
                  <input
                    name={id}
                    type="number"
                    min={min}
                    max={max}
                    step={step}
                    defaultValue={values[id]}
                    placeholder={min + " – " + max}
                    onInvalid={(event) => {
                      event.currentTarget.closest("details")!.open = true;
                    }}
                  />
                </label>
              );
            })}
          {selected?.stop && (
            <label className="chat-stop-sequences">
              {t("chatStopWords")}
              <textarea
                name="stop"
                rows={2}
                maxLength={1027}
                placeholder={t("chatStopWordsHint")}
                defaultValue={values.stop?.join("\n")}
              />
            </label>
          )}
        </div>
        <label>
          {t("Runner audio model")} · OpenCode Go
          <select
            value={values.transcription}
            onChange={(e) =>
              setValues({
                ...values,
                transcription: e.target.value as Configuration["transcription"],
              })
            }
          >
            {transcriptionModels.map((model) => (
              <option key={model} value={model}>
                {modelNames[model]}
              </option>
            ))}
          </select>
        </label>
        <p className="chat-caption">{t("Runner audio capability")}</p>
      </details>
      {library.presets.length > 0 && (
        <details className="chat-advanced">
          <summary>{t("chatPresets")}</summary>
          {library.presets.map((p) => (
            <div className="chat-manage-preset" key={p.id}>
              {removing === p.id ? (
                <>
                  <span>{p.name}</span>
                  <button
                    type="button"
                    className="chat-quiet"
                    onClick={() => setRemoving(undefined)}
                  >
                    {t("chatCancel")}
                  </button>
                  <button
                    type="button"
                    className="chat-quiet danger"
                    onClick={() => {
                      savePresets(
                        library.presets.filter((v) => v.id !== p.id),
                        library.defaultPreset === p.id
                          ? null
                          : library.defaultPreset,
                      );
                      if (editing === p.id) {
                        setEditing(undefined);
                        setSavingPreset(false);
                        setUseDefault(false);
                        setName("");
                      }
                      setRemoving(undefined);
                    }}
                  >
                    {t("Delete")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="chat-preset-title"
                    onClick={() => reset(p.settings)}
                  >
                    <span>{p.name}</span>
                    <small>
                      {library.defaultPreset === p.id
                        ? t("chatDefault") + " · "
                        : ""}
                      {modelLabel(p.settings.model, dir)}
                    </small>
                  </button>
                  <IconButton
                    icon="edit"
                    label={t("chatEditPreset") + " · " + p.name}
                    onClick={(e) => {
                      setEditing(p.id);
                      setSavingPreset(true);
                      setName(p.name);
                      setUseDefault(p.id === library.defaultPreset);
                      reset(p.settings);
                      e.currentTarget.closest("dialog")?.scrollTo?.({ top: 0 });
                    }}
                  />
                  <IconButton
                    icon="pin"
                    aria-pressed={p.id === library.defaultPreset}
                    label={t(
                      p.id === library.defaultPreset
                        ? "chatFromRunner"
                        : "chatPresetDefault",
                    )}
                    onClick={() =>
                      savePresets(
                        library.presets,
                        p.id === library.defaultPreset ? null : p.id,
                      )
                    }
                  />
                  <IconButton
                    icon="delete"
                    label={t("chatRemovePreset")}
                    onClick={() => setRemoving(p.id)}
                  />
                </>
              )}
            </div>
          ))}
        </details>
      )}
      <label className="chat-check">
        <input
          type="checkbox"
          checked={savingPreset}
          onChange={(e) => {
            setSavingPreset(e.target.checked);
            if (!e.target.checked) {
              setEditing(undefined);
              setName("");
              setUseDefault(false);
            }
          }}
        />
        {t(editing ? "chatEditPreset" : "chatSavePreset")}
      </label>
      {savingPreset && (
        <>
          <label>
            {t("chatPresetName")}
            <input
              type="text"
              maxLength={64}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="chat-check">
            <input
              type="checkbox"
              checked={useDefault}
              onChange={(e) => setUseDefault(e.target.checked)}
            />
            {t("chatPresetDefault")}
          </label>
        </>
      )}
      {validation && (
        <p className="chat-error" role="alert">
          {t(validation)}
        </p>
      )}
      <div className="chat-actions">
        <button
          type="button"
          className="chat-quiet"
          onClick={() => reset(defaults(models))}
        >
          {t("chatReset")}
        </button>
        <button type="submit" className="chat-primary">
          {t(savingPreset ? "chatSave" : "chatApply")}
        </button>
      </div>
    </form>
  );
}
