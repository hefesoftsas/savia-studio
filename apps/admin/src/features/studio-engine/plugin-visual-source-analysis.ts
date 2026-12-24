import ts from "typescript";
import {
  parsePluginOriginalSourceFiles,
  PLUGIN_ORIGINAL_SOURCE_MAX_BYTES,
} from "@savia/studio-shared/plugin-projects";
import { pluginRunnerEditPathSchema } from "@savia/studio-shared/plugin-authoring";
import type { IdeFiles } from "./plugin-ide-project";
import type {
  VisualAnalysis,
  VisualRange,
  VisualTarget,
} from "./plugin-visual-source-types";

const maxTargets = 80;
const maxText = 500;
const maxModuleLength = 256 * 1024;
const workbenchFile = "packages/plugin-ui/src/workbench.tsx";
const visualAttribute = "data-savia-visual";
const tags = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "span",
  "button",
  "label",
]);

type Insertion = { at: number; value: string };
type Candidate = {
  file: string;
  renderFile: string;
  source: ts.SourceFile;
  renderSource: ts.SourceFile;
  element: ts.JsxElement;
  tag: string;
  text: string;
  property?: string;
  range: VisualRange;
};

function parse(path: string, text: string): ts.SourceFile | undefined {
  if (text.length > maxModuleLength) return;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  // The parser recovers from invalid syntax; recovered positions are not safe to edit.
  if (
    (source as ts.SourceFile & { parseDiagnostics: readonly unknown[] })
      .parseDiagnostics.length
  )
    return;
  return source;
}

function visit(
  root: ts.Node,
  predicate: (node: ts.Node) => boolean,
): ts.Node[] {
  const result: ts.Node[] = [];
  const walk = (node: ts.Node) => {
    if (predicate(node)) result.push(node);
    ts.forEachChild(node, walk);
  };
  walk(root);
  return result;
}

function line(source: ts.SourceFile, node: ts.Node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function safeElement(element: ts.JsxElement, source: ts.SourceFile): boolean {
  const attributes = element.openingElement.attributes.properties;
  return (
    !attributes.some(
      (attribute) =>
        ts.isJsxSpreadAttribute(attribute) ||
        attribute.name.getText(source) === visualAttribute,
    ) && tags.has(element.openingElement.tagName.getText(source))
  );
}

function inRepeatedExpression(node: ts.Node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      ts.isForStatement(parent) ||
      ts.isForInStatement(parent) ||
      ts.isForOfStatement(parent)
    )
      return true;
    if (
      ts.isCallExpression(parent) &&
      ts.isPropertyAccessExpression(parent.expression) &&
      ["map", "flatMap", "reduce", "filter"].includes(
        parent.expression.name.text,
      )
    )
      return true;
  }
  return false;
}

function literalCandidate(
  file: string,
  source: ts.SourceFile,
  element: ts.JsxElement,
): Candidate | undefined {
  if (
    !safeElement(element, source) ||
    inRepeatedExpression(element) ||
    element.children.length !== 1
  )
    return;
  const child = element.children[0];
  let text: string;
  let start: number;
  let end: number;
  if (ts.isJsxText(child)) {
    text = child.text;
    // JSX whitespace and entities have special rendering rules.
    if (!text || text !== text.trim() || /[&\r\n]/.test(text)) return;
    start = child.pos;
    end = child.end;
  } else if (
    ts.isJsxExpression(child) &&
    child.expression &&
    ts.isStringLiteral(child.expression)
  ) {
    text = child.expression.text;
    start = child.getStart(source);
    end = child.end;
  } else return;
  if (!text || text.length > maxText) return;
  return {
    file,
    renderFile: file,
    source,
    renderSource: source,
    element,
    tag: element.openingElement.tagName.getText(source),
    text,
    range: { start, end, kind: "jsx" },
  };
}

// A retained graph can contain any plugin entry or auxiliary module. A shared
// Workbench marker is safe only when exactly one imported Workbench is used.
function workbenchCandidates(modules: Record<string, string>): Candidate[] {
  const renderer =
    modules[workbenchFile] && parse(workbenchFile, modules[workbenchFile]);
  if (!renderer) return [];
  const usages: {
    path: string;
    source: ts.SourceFile;
    node: ts.JsxSelfClosingElement | ts.JsxOpeningElement;
  }[] = [];
  for (const [path, text] of Object.entries(modules)) {
    if (
      !/\.[tj]sx$/.test(path) ||
      path.startsWith("packages/plugin-ui/") ||
      !text.includes("@savia/plugin-ui") ||
      !text.includes("Workbench")
    )
      continue;
    const source = parse(path, text);
    if (!source) return [];
    const imports = visit(
      source,
      (node) =>
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === "@savia/plugin-ui",
    ) as ts.ImportDeclaration[];
    const names = new Set<string>();
    for (const declaration of imports) {
      const clause = declaration.importClause;
      const bindings = clause?.namedBindings;
      if (clause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings))
        continue;
      for (const item of bindings.elements) {
        if (
          !item.isTypeOnly &&
          (item.propertyName?.text ?? item.name.text) === "Workbench"
        )
          names.add(item.name.text);
      }
    }
    if (!names.size) continue;
    const elements = visit(
      source,
      (node) =>
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        names.has(node.tagName.getText(source)),
    ) as (ts.JsxSelfClosingElement | ts.JsxOpeningElement)[];
    for (const node of elements) usages.push({ path, source, node });
  }
  if (usages.length !== 1) return [];
  const { path, source, node } = usages[0];
  if (!ts.isJsxSelfClosingElement(node) || inRepeatedExpression(node))
    return [];
  const workbenchName = node.tagName.getText(source);
  const workbenchReferences = visit(
    source,
    (item) => ts.isIdentifier(item) && item.text === workbenchName,
  );
  if (
    workbenchReferences.length !== 2 ||
    !workbenchReferences.includes(node.tagName)
  )
    return [];
  const attrs = node.attributes.properties;
  if (attrs.some(ts.isJsxSpreadAttribute)) return [];
  const configAttrs = attrs.filter(
    (attr) => ts.isJsxAttribute(attr) && attr.name.getText(source) === "config",
  ) as ts.JsxAttribute[];
  const binding = configAttrs[0]?.initializer;
  if (
    configAttrs.length !== 1 ||
    !binding ||
    !ts.isJsxExpression(binding) ||
    !binding.expression ||
    !ts.isIdentifier(binding.expression)
  )
    return [];
  const name = binding.expression.text;
  const declarations = visit(
    source,
    (item) =>
      ts.isVariableDeclaration(item) &&
      ts.isIdentifier(item.name) &&
      item.name.text === name,
  ) as ts.VariableDeclaration[];
  if (declarations.length !== 1) return [];
  const declaration = declarations[0];
  if (
    !ts.isVariableDeclarationList(declaration.parent) ||
    !(declaration.parent.flags & ts.NodeFlags.Const) ||
    !ts.isVariableStatement(declaration.parent.parent) ||
    declaration.parent.parent.parent !== source ||
    !declaration.initializer ||
    !ts.isObjectLiteralExpression(declaration.initializer)
  )
    return [];
  if (declaration.parent.parent.modifiers?.length) return [];
  const properties = declaration.initializer.properties;
  if (
    properties.some(
      (prop) => !ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name),
    )
  )
    return [];
  const propertyNames = properties.map((prop) =>
    (prop as ts.PropertyAssignment).name.getText(source),
  );
  if (new Set(propertyNames).size !== propertyNames.length) return [];
  const references = visit(
    source,
    (item) =>
      ts.isIdentifier(item) &&
      item.text === name &&
      !(ts.isJsxAttribute(item.parent) && item.parent.name === item),
  );
  if (
    references.length !== 2 ||
    !references.includes(declaration.name) ||
    !references.includes(binding.expression)
  )
    return [];
  const result: Candidate[] = [];
  for (const [property, tag] of [
    ["title", "h1"],
    ["description", "p"],
    ["createLabel", "button"],
  ]) {
    const prop = properties.find(
      (item) =>
        ts.isPropertyAssignment(item) && item.name.getText(source) === property,
    );
    if (
      !prop ||
      !ts.isPropertyAssignment(prop) ||
      !ts.isStringLiteral(prop.initializer)
    )
      continue;
    const text = prop.initializer.text;
    if (!text || text.length > maxText) continue;
    const elements = visit(renderer, (item) => {
      if (!ts.isJsxElement(item) || !safeElement(item, renderer)) return false;
      if (item.openingElement.tagName.getText(renderer) !== tag) return false;
      const children = item.children.filter(
        (child) => !ts.isJsxText(child) || !!child.text.trim(),
      );
      if (children.length !== 1) return false;
      const child = children[0];
      if (
        !ts.isJsxExpression(child) ||
        !child.expression ||
        !ts.isPropertyAccessExpression(child.expression)
      )
        return false;
      const access = child.expression;
      return (
        ts.isIdentifier(access.expression) &&
        access.expression.text === "config" &&
        access.name.text === property
      );
    }) as ts.JsxElement[];
    if (elements.length !== 1) continue;
    result.push({
      file: "src/" + path,
      renderFile: "src/" + workbenchFile,
      source,
      renderSource: renderer,
      element: elements[0],
      tag,
      text,
      property,
      range: {
        start: prop.initializer.getStart(source),
        end: prop.initializer.end,
        kind: "string",
      },
    });
  }
  return result;
}

/** Runs only in the TypeScript worker. The returned files are disposable preview copies. */
export function analyzeVisualSource(files: IdeFiles): VisualAnalysis {
  const archive = files["original-source.json"];
  const modules =
    archive !== undefined ? parsePluginOriginalSourceFiles(archive) : undefined;
  const candidates: Candidate[] = modules ? workbenchCandidates(modules) : [];
  const sources = modules
    ? Object.entries(modules)
        .filter(
          ([path]) =>
            /\.(tsx|jsx)$/.test(path) &&
            pluginRunnerEditPathSchema.safeParse("src/" + path).success &&
            !/^(packages\/(plugin-ui|plugin-sdk|studio-shared)\/)/.test(path),
        )
        .map(([path, text]) => ["src/" + path, text] as const)
    : [["entry.tsx", files["entry.tsx"]] as const];
  for (const [file, text] of sources) {
    if (candidates.length >= maxTargets) break;
    const source = parse(file, text);
    if (!source) continue;
    const elements = visit(source, ts.isJsxElement) as ts.JsxElement[];
    for (const element of elements) {
      const candidate = literalCandidate(file, source, element);
      if (candidate) candidates.push(candidate);
      if (candidates.length >= maxTargets) break;
    }
  }

  const targets: VisualTarget[] = [];
  const ranges: Record<string, VisualRange> = {};
  const insertions = new Map<string, Insertion[]>();
  for (const candidate of candidates.slice(0, maxTargets)) {
    if (
      candidate.source.getLineAndCharacterOfPosition(candidate.range.start)
        .line >= 100_000
    )
      continue;
    const id = "v" + crypto.randomUUID();
    const {
      source,
      renderSource,
      element,
      file,
      renderFile,
      tag,
      text,
      property,
      range,
    } = candidate;
    targets.push({
      id,
      file,
      line: source.getLineAndCharacterOfPosition(range.start).line + 1,
      tag,
      text,
      ...(property ? { property } : {}),
      renderFile,
      renderLine: line(renderSource, element),
    });
    ranges[id] = range;
    const list = insertions.get(renderFile) ?? [];
    list.push({
      at: element.openingElement.tagName.end,
      value: " " + visualAttribute + '="' + id + '"',
    });
    insertions.set(renderFile, list);
  }
  const instrument = (path: string, text: string) => {
    const list = insertions.get(path) ?? [];
    for (const insertion of list.sort((a, b) => b.at - a.at))
      text =
        text.slice(0, insertion.at) +
        insertion.value +
        text.slice(insertion.at);
    return text;
  };
  const copy = { ...files };
  if (modules) {
    const instrumented = Object.fromEntries(
      Object.entries(modules).map(([path, text]) => [
        path,
        instrument("src/" + path, text),
      ]),
    );
    const archive = JSON.stringify(instrumented);
    if (
      new TextEncoder().encode(archive).byteLength >
      PLUGIN_ORIGINAL_SOURCE_MAX_BYTES
    )
      throw new Error("Visual inspection exceeds the source size limit.");
    copy["original-source.json"] = archive;
  } else {
    copy["entry.tsx"] = instrument("entry.tsx", files["entry.tsx"]);
  }
  return { targets, ranges, files: copy };
}
