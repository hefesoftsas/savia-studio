import ReactMarkdown from "react-markdown";

export default function RichTextMarkdown({ value }: { value: string }) {
  return (
    <div className="space-y-2 break-words [&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_blockquote]:border-l [&_blockquote]:pl-3">
      <ReactMarkdown
        skipHtml
        allowedElements={[
          "p",
          "strong",
          "em",
          "ul",
          "ol",
          "li",
          "a",
          "br",
          "blockquote",
          "code",
        ]}
        unwrapDisallowed
        components={{
          a: ({ href, children }) =>
            href && /^(https?:|mailto:)/i.test(href) ? (
              <a
                href={href}
                target={/^mailto:/i.test(href) ? undefined : "_blank"}
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {value}
      </ReactMarkdown>
    </div>
  );
}
