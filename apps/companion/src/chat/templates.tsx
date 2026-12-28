import { useState } from "react";
import { ActionIcon } from "../action-icon";
import { maxInput, maxTemplates, type Template } from "./conversation";
import { Confirm, IconButton, MenuAction, Sheet, type Translator } from "./ui";

export const starters = [
  { label: "chatStartSummary", seed: "chatSeedSummary", icon: "file" },
  { label: "chatStartPlan", seed: "chatSeedPlan", icon: "plan" },
  { label: "chatStartWriting", seed: "chatSeedWriting", icon: "edit" },
] as const;

export function Templates({
  templates,
  save,
  t,
  close,
  insert,
  draft,
  remembered,
}: {
  templates: Template[];
  save: (next: Template[]) => void;
  t: Translator;
  close: () => void;
  insert: (text: string) => void;
  draft: string;
  remembered: boolean;
}) {
  const [editing, setEditing] = useState<Template>();
  const [removing, setRemoving] = useState<Template>();
  const [full, setFull] = useState(false);
  const [query, setQuery] = useState("");
  const apply = (text: string) => {
    if ((draft ? draft.length + 2 : 0) + text.length > maxInput) {
      setFull(true);
      return;
    }
    insert(text);
  };
  const filter = (value: string) =>
    value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const matches = templates.filter((s) => filter(s.name) || filter(s.text));
  const included = starters.filter(
    (s) => filter(t(s.label)) || filter(t(s.seed)),
  );
  if (editing) {
    const existing = templates.some((s) => s.id === editing.id);
    return (
      <Sheet
        title={t(existing ? "chatTemplateEdit" : "chatTemplateNew")}
        t={t}
        close={close}
      >
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            const next = {
              ...editing,
              name: editing.name.trim(),
              text: editing.text.trim(),
            };
            if (!next.name || !next.text) return;
            save(
              existing
                ? templates.map((s) => (s.id === next.id ? next : s))
                : [next, ...templates],
            );
            setEditing(undefined);
            setQuery("");
          }}
        >
          <label>
            {t("chatTemplateName")}
            <input
              type="text"
              value={editing.name}
              required
              maxLength={64}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              autoFocus
            />
          </label>
          <label>
            {t("chatTemplateText")}
            <textarea
              value={editing.text}
              rows={6}
              required
              maxLength={12000}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            />
          </label>
          <p className="chat-caption">
            {t(remembered ? "chatTemplateSaved" : "chatSession")}
          </p>
          <div className="chat-actions">
            <button
              type="button"
              className="chat-quiet"
              onClick={() => setEditing(undefined)}
            >
              {t("chatCancel")}
            </button>
            <button
              type="submit"
              className="chat-primary"
              disabled={!editing.name.trim() || !editing.text.trim()}
            >
              {t("chatSave")}
            </button>
          </div>
        </form>
      </Sheet>
    );
  }
  if (removing)
    return (
      <Sheet title={t("chatTemplateDelete")} t={t} close={close}>
        <Confirm
          t={t}
          close={() => setRemoving(undefined)}
          label={t("chatTemplateDelete")}
          danger
          onConfirm={() => {
            save(templates.filter((s) => s.id !== removing.id));
            setRemoving(undefined);
          }}
        >
          {removing.name}
        </Confirm>
      </Sheet>
    );
  return (
    <Sheet title={t("chatTemplates")} t={t} close={close}>
      <p className="chat-form-copy">{t("chatTemplateInfo")}</p>
      {templates.length > 2 && (
        <label className="chat-search chat-template-search">
          <ActionIcon kind="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-focus
            aria-label={t("chatTemplates")}
            placeholder={t("chatTemplates")}
          />
        </label>
      )}
      {full && (
        <p role="alert" className="chat-error">
          {t("chatTemplateTooLong")}
        </p>
      )}
      <div className="chat-menu-group">
        {matches.map((item) => (
          <div key={item.id} className="chat-manage-preset">
            <button
              type="button"
              className="chat-preset-title"
              onClick={() => apply(item.text)}
              title={t("chatTemplateUse")}
            >
              <span>{item.name}</span>
              <small>{item.text}</small>
            </button>
            <IconButton
              label={t("chatTemplateEdit") + " · " + item.name}
              icon="edit"
              onClick={() => setEditing(item)}
            />
            <IconButton
              label={t("chatTemplateDelete") + " · " + item.name}
              icon="delete"
              onClick={() => setRemoving(item)}
            />
          </div>
        ))}
        {included.map((item) => (
          <MenuAction
            key={item.seed}
            icon={item.icon}
            onClick={() => apply(t(item.seed))}
          >
            {t(item.label)}
          </MenuAction>
        ))}
        {!included.length && !matches.length && (
          <p className="chat-caption">{t("chatNoTemplates")}</p>
        )}
      </div>
      {templates.length < maxTemplates ? (
        <MenuAction
          icon="plus"
          onClick={() =>
            setEditing({
              id: crypto.randomUUID(),
              name: "",
              text: draft.length <= 12000 ? draft : "",
            })
          }
        >
          {t("chatTemplateNew")}
        </MenuAction>
      ) : (
        <p className="chat-caption">{t("chatTemplateFull")}</p>
      )}
    </Sheet>
  );
}
