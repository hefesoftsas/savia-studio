import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ReactCodeMirror from "@uiw/react-codemirror";
import { autocompletion } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { EditorView } from "@codemirror/view";
import { XMLValidator } from "fast-xml-parser";
import xmlFormat from "xml-formatter";
import { Button } from "@/components/ui/button";
import { VariableNames, variableCompletion } from "./variable-completion";

const CodeMirror = memo(ReactCodeMirror);
const basicSetup = {
  lineNumbers: true,
  foldGutter: true,
  highlightActiveLine: true,
  autocompletion: true,
};

type CodeEditorProps = {
  value: string;
  onChange(value: string): void;
  language?: "json" | "xml" | "javascript" | "text";
  label: string;
  height?: string;
  readOnly?: boolean;
};

export function CodeEditor({
  value,
  onChange,
  language = "json",
  label,
  height = "22rem",
  readOnly = false,
}: CodeEditorProps) {
  // CodeMirror reconfigures the view when setup, extensions or the change
  // handler acquire a new identity. A draft edit often recreates the same
  // variable list and a new callback even when the language is unchanged.
  const currentNames = useContext(VariableNames);
  const [names, setNames] = useState(currentNames);
  if (
    names !== currentNames &&
    (names.length !== currentNames.length ||
      names.some((name, index) => name !== currentNames[index]))
  )
    setNames(currentNames);
  const change = useRef(onChange);
  useLayoutEffect(() => {
    change.current = onChange;
  }, [onChange]);
  const notify = useCallback((text: string) => change.current(text), []);
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  const [error, setError] = useState("");
  useEffect(() => setError(""), [language, value]);
  const completion = useMemo(
    () => autocompletion({ override: [variableCompletion(names)] }),
    [names],
  );
  const extension = useMemo(() => {
    const languageExtension =
      language === "xml"
        ? xml()
        : language === "javascript"
          ? javascript()
          : json();
    return [
      languageExtension,
      completion,
      EditorView.contentAttributes.of({ "aria-label": label }),
      EditorView.lineWrapping,
    ];
  }, [completion, label, language]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setDark(root.classList.contains("dark"));
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  const format = () => {
    try {
      let next = value;
      if (language === "json")
        next = JSON.stringify(JSON.parse(value), null, 2);
      if (language === "xml") {
        const valid = XMLValidator.validate(value);
        if (valid !== true) {
          setError(
            `Revisa las etiquetas XML en la línea ${valid.err.line}, columna ${valid.err.col}.`,
          );
          return;
        }
        next = xmlFormat(value, {
          indentation: "  ",
          collapseContent: true,
          lineSeparator: "\n",
        });
      }
      onChange(next);
      setError("");
    } catch (exception) {
      // Parser messages can contain input fragments. Only show numeric coordinates.
      const point =
        exception instanceof SyntaxError
          ? /\(line (\d+) column (\d+)\)$/.exec(exception.message)
          : null;
      setError(
        language === "xml"
          ? "Revisa las etiquetas y atributos del XML."
          : point
            ? `Revisa el JSON en la línea ${point[1]}, columna ${point[2]}.`
            : "Revisa las comillas, comas y llaves del JSON.",
      );
    }
  };

  return (
    <section className="overflow-hidden rounded-md border bg-card">
      <div className="flex min-h-10 items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
          {!label.endsWith(" " + language.toUpperCase()) &&
            " · " + language.toUpperCase()}
        </span>
        {language === "json" || language === "xml" ? (
          <Button
            disabled={readOnly}
            onClick={format}
            size="sm"
            type="button"
            variant="outline"
          >
            Formatear
          </Button>
        ) : null}
      </div>
      <CodeMirror
        basicSetup={basicSetup}
        editable={!readOnly}
        extensions={extension}
        height={height}
        onChange={notify}
        readOnly={readOnly}
        theme={dark ? "dark" : "light"}
        value={value}
      />
      {error ? (
        <p className="border-t px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
