import { useEffect, useState, type ComponentProps } from "react";

type EnhancedEditor = typeof import("./code-editor").CodeEditor;
let loaded: EnhancedEditor | undefined;

// Cache only the component, never request content. The parent owns the draft
// in both modes, including when the editor chunk is unavailable offline.
export function ProgressiveCodeEditor(props: ComponentProps<EnhancedEditor>) {
  const [Editor, setEditor] = useState(() => loaded);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (Editor) return;
    let current = true;
    void import("./code-editor").then(
      ({ CodeEditor }) => {
        loaded = CodeEditor;
        if (current) setEditor(() => CodeEditor);
      },
      () => {
        // Keep the native editor usable. A future mount can retry the import.
      },
    );
    return () => {
      current = false;
    };
  }, [Editor]);

  // Never replace a focused text control in the middle of an edit or IME input.
  if (Editor && !focused) return <Editor {...props} />;
  return (
    <section className="overflow-hidden rounded-md border bg-card">
      <div className="flex min-h-10 items-center border-b bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground">
        {props.label} · {(props.language ?? "json").toUpperCase()}
      </div>
      <textarea
        aria-label={props.label}
        className="block w-full resize-none bg-transparent p-3 font-mono text-sm"
        style={{ height: props.height ?? "22rem" }}
        spellCheck={false}
        value={props.value}
        readOnly={props.readOnly}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </section>
  );
}
