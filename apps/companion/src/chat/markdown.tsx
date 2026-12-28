import { memo, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton, type Translator } from "./ui";

const plugins = [remarkGfm];

function publicLink(href?: string) {
  if (!href) return;
  try {
    const url = new URL(href);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    /* Relative references and malformed links are plain text. */
  }
}

// Replies are untrusted. Never load external images, embed raw HTML, or
// navigate the privileged desktop WebView to a provider-controlled page.
export const ReplyBody = memo(function ReplyBody({
  text,
  t,
}: {
  text: string;
  t: Translator;
}) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const url = publicLink(href);
        return !url ? (
          <>{children}</>
        ) : (
          <span className="chat-link" title={url}>
            {children}
            <CopyButton text={url} title={t("chatCopyLink")} t={t} />
          </span>
        );
      },
      img: ({ alt }) => (alt ? <span>{alt}</span> : null),
      table: ({ children }) => (
        <div className="chat-table" tabIndex={0}>
          <table>{children}</table>
        </div>
      ),
      pre: ({ node, children }) => {
        const code = node?.children[0];
        const raw =
          code?.type === "element" && code.tagName === "code" ? code : null;
        const value = raw?.children[0];
        const text =
          value?.type === "text" ? value.value.replace(/\n$/, "") : "";
        const language = String(raw?.properties.className ?? "").match(
          /language-([\w#+.-]{1,32})/,
        )?.[1];
        return (
          <div className="chat-code">
            <div>
              <span>{language}</span>
              <CopyButton text={text} title={t("chatCopyCode")} t={t} visible />
            </div>
            <pre tabIndex={0}>{children}</pre>
          </div>
        );
      },
    }),
    [t],
  );
  return (
    <div className="chat-prose" dir="auto">
      {text.length <= 120_000 ? (
        <Markdown skipHtml components={components} remarkPlugins={plugins}>
          {text}
        </Markdown>
      ) : (
        <div className="chat-plain">{text}</div>
      )}
    </div>
  );
});
