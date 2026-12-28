import { useState } from "react";
import { ActionIcon } from "../action-icon";
import type { Answer, Message } from "./conversation";
import { Confirm, MenuAction, Sheet, type Translator } from "./ui";

export function MessageOptions({
  t,
  message,
  close,
  fork,
  remove,
  rate,
}: {
  t: Translator;
  message: Message;
  close: () => void;
  fork: () => void;
  remove: () => void;
  rate: (rating: Answer["rating"]) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  return (
    <Sheet
      title={t(deleting ? "chatRemoveBranch" : "chatMessageOptions")}
      close={close}
      t={t}
    >
      {deleting ? (
        <Confirm
          t={t}
          close={close}
          label={t("chatRemoveBranch")}
          danger
          onConfirm={remove}
        >
          {t("chatRemoveBranchHint")}
        </Confirm>
      ) : (
        <>
          {message.role === "assistant" && message.text && (
            <div className="chat-menu-group">
              <div className="chat-rating">
                {(["up", "down"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={value === message.rating}
                    onClick={() =>
                      rate(value === message.rating ? undefined : value)
                    }
                  >
                    <ActionIcon
                      kind={value === "up" ? "thumbsUp" : "thumbsDown"}
                    />
                    {t(value === "up" ? "chatRateUp" : "chatRateDown")}
                  </button>
                ))}
              </div>
              <p className="chat-caption">{t("chatRateHint")}</p>
            </div>
          )}
          <MenuAction icon="fork" onClick={fork}>
            {t("chatFork")}
          </MenuAction>
          <MenuAction
            icon="delete"
            className="danger"
            onClick={() => setDeleting(true)}
          >
            {t("chatRemoveBranch")}
          </MenuAction>
        </>
      )}
    </Sheet>
  );
}
