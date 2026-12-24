import ts from "typescript";
import {
  parsePluginOriginalSourceFiles,
  PLUGIN_ORIGINAL_SOURCE_MAX_BYTES,
} from "@savia/studio-shared/plugin-projects";
import { pluginRunnerEditPathSchema } from "@savia/studio-shared/plugin-authoring";
import type { IdeFiles } from "./plugin-ide-project";
import type {
  VisualAnalysis,
  VisualLocation,
  VisualRange,
  VisualStyle,
  VisualTarget,
} from "./plugin-visual-source-types";

const maxTargets = 80;
const maxText = 500;
const maxModuleLength = 256 * 1024;
const workbenchFile = "packages/plugin-ui/src/workbench.tsx";
const visualAttribute = "data-savia-visual";
const copyAttribute = "data-savia-visual-copy";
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
  "div",
  "section",
  "header",
  "main",
  "article",
  "nav",
  "footer",
  "aside",
  "table",
  "ul",
  "ol",
  "li",
  "strong",
  "small",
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
  range?: VisualRange;
  line?: number;
  binding?: { start: number; end: number };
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

function inLoop(node: ts.Node) {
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
      ["map", "flatMap", "reduce", "reduceRight", "filter", "forEach"].includes(
        parent.expression.name.text,
      )
    )
      return true;
  }
  return false;
}

// A component used in multiple JSX positions, or inside a loop, cannot be
// treated as a single editable instance. Names are deliberately conservative.
const repeatedComponents = new WeakMap<ts.SourceFile, Set<string>>();
function inRepeatedExpression(node: ts.Node) {
  if (inLoop(node)) return true;
  const source = node.getSourceFile();
  let repeated = repeatedComponents.get(source);
  if (!repeated) {
    repeated = new Set<string>();
    const usages = new Map<string, number>();
    for (const item of visit(
      source,
      (item) =>
        ts.isJsxOpeningElement(item) || ts.isJsxSelfClosingElement(item),
    ) as (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[]) {
      const name = item.tagName.getText(source);
      const count = (usages.get(name) ?? 0) + 1;
      usages.set(name, count);
      if (count > 1 || inLoop(item)) repeated.add(name);
    }
    repeatedComponents.set(source, repeated);
  }
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      ts.isFunctionDeclaration(parent) &&
      parent.name &&
      repeated.has(parent.name.text)
    )
      return true;
    if (
      (ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) &&
      ts.isVariableDeclaration(parent.parent) &&
      ts.isIdentifier(parent.parent.name) &&
      repeated.has(parent.parent.name.text)
    )
      return true;
  }
  return false;
}

const styleKeys = new Set([
  "color",
  "backgroundColor",
  "fontSize",
  "margin",
  "padding",
  "borderRadius",
  "width",
  "height",
]);

function attributeName(attribute: ts.JsxAttribute, source: ts.SourceFile) {
  return attribute.name.getText(source);
}

function styleLocation(
  element: ts.JsxElement,
  source: ts.SourceFile,
):
  | { location: NonNullable<VisualLocation["style"]>; style: VisualStyle }
  | undefined {
  const opening = element.openingElement;
  const attrs = opening.attributes.properties;
  if (attrs.some(ts.isJsxSpreadAttribute)) return;
  const styles = attrs.filter(
    (attr): attr is ts.JsxAttribute =>
      ts.isJsxAttribute(attr) && attributeName(attr, source) === "style",
  );
  if (styles.length > 1) return;
  if (!styles.length)
    return {
      location: {
        kind: "insert",
        start: opening.tagName.end,
        end: opening.tagName.end,
      },
      style: {},
    };
  const init = styles[0].initializer;
  if (
    !init ||
    !ts.isJsxExpression(init) ||
    !init.expression ||
    !ts.isObjectLiteralExpression(init.expression)
  )
    return;
  const object = init.expression;
  const properties: Record<string, { start: number; end: number }> = {};
  const style: VisualStyle = {};
  let wrap = false;
  const seen = new Set<string>();
  for (const prop of object.properties) {
    if (ts.isSpreadAssignment(prop)) {
      wrap = true;
      for (const key of Object.keys(style))
        delete (style as Record<string, unknown>)[key];
      continue;
    }
    if (
      !ts.isPropertyAssignment(prop) ||
      !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
    ) {
      wrap = true;
      for (const key of Object.keys(style))
        delete (style as Record<string, unknown>)[key];
      continue;
    }
    const name = prop.name.text;
    if (seen.has(name)) wrap = true;
    seen.add(name);
    if (!styleKeys.has(name)) continue;
    delete (style as Record<string, unknown>)[name];
    properties[name] = {
      start: prop.initializer.getStart(source),
      end: prop.initializer.end,
    };
    const value = prop.initializer;
    if (
      (name === "color" || name === "backgroundColor") &&
      ts.isStringLiteral(value) &&
      /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value.text)
    )
      (style as Record<string, string>)[name] = value.text;
    else if (
      name !== "color" &&
      name !== "backgroundColor" &&
      ts.isNumericLiteral(value)
    )
      (style as Record<string, number>)[name] = Number(value.text);
  }
  return {
    location: {
      kind: "object",
      start: object.getStart(source),
      end: object.end,
      properties,
      wrap,
      appendAt: object.properties.length
        ? object.properties[object.properties.length - 1].end
        : object.getStart(source) + 1,
    },
    style,
  };
}

function simpleText(
  element: ts.JsxElement,
  source: ts.SourceFile,
): { text: string; range: VisualRange } | undefined {
  const children = element.children;
  if (children.length !== 1) return;
  const child = children[0];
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
  if (text.length > maxText) return;
  return { text, range: { start, end, kind: "jsx" } };
}

function passiveAttributes(element: ts.JsxElement, source: ts.SourceFile) {
  // A duplicate must never carry an identity, a test selector or an event handler.
  return element.openingElement.attributes.properties.every((attr) => {
    if (!ts.isJsxAttribute(attr)) return false;
    const name = attributeName(attr, source);
    if (name === "style") {
      if (
        !styleLocation(element, source) ||
        !attr.initializer ||
        !ts.isJsxExpression(attr.initializer) ||
        !attr.initializer.expression ||
        !ts.isObjectLiteralExpression(attr.initializer.expression)
      )
        return false;
      return attr.initializer.expression.properties.every(
        (prop) =>
          ts.isPropertyAssignment(prop) &&
          (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) &&
          (ts.isStringLiteral(prop.initializer) ||
            ts.isNumericLiteral(prop.initializer)),
      );
    }
    return (
      (name === "className" || name === copyAttribute) &&
      !!attr.initializer &&
      ts.isStringLiteral(attr.initializer)
    );
  });
}

// A direct child can be removed or duplicated without turning a return
// expression or conditional branch into adjacent, invalid JSX roots.
function structuralElement({
  element,
  renderSource: source,
  binding,
  range,
  tag,
}: Candidate) {
  const parent = element.parent;
  if (!(
    ts.isJsxFragment(parent) ||
    (ts.isJsxElement(parent) &&
      tags.has(parent.openingElement.tagName.getText(source)))
  ))
    return false;
  if (inRepeatedExpression(element) || !passiveAttributes(element, source))
    return false;
  if (binding || range) return true;
  if (
    ![
      "article",
      "div",
      "section",
      "header",
      "footer",
      "aside",
      "ul",
      "ol",
      "li",
    ].includes(tag)
  )
    return false;
  // Entire static blocks are movable too. Stay conservative around live
  // data, custom components, dynamic props, controls and expression branches.
  const passive = (child: ts.JsxChild): boolean => {
    if (ts.isJsxText(child)) return true;
    if (ts.isJsxExpression(child))
      return (
        !!child.expression &&
        (ts.isStringLiteral(child.expression) ||
          ts.isNumericLiteral(child.expression))
      );
    if (
      !ts.isJsxElement(child) ||
      !safeElement(child, source) ||
      !passiveAttributes(child, source)
    )
      return false;
    if (
      ["table", "button", "label"].includes(
        child.openingElement.tagName.getText(source),
      )
    )
      return false;
    return child.children.every(passive);
  };
  return element.children.length > 0 && element.children.every(passive);
}

function literalCandidate(
  file: string,
  source: ts.SourceFile,
  element: ts.JsxElement,
): Candidate | undefined {
  if (!safeElement(element, source) || inRepeatedExpression(element)) return;
  const literal = simpleText(element, source);
  return {
    file,
    renderFile: file,
    source,
    renderSource: source,
    element,
    tag: element.openingElement.tagName.getText(source),
    text:
      literal?.text ??
      "<" + element.openingElement.tagName.getText(source) + ">",
    ...(literal ? { range: literal.range } : {}),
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
    if (text.length > maxText) continue;
    const elements = visit(renderer, (item) => {
      if (
        !ts.isJsxElement(item) ||
        !safeElement(item, renderer) ||
        inRepeatedExpression(item)
      )
        return false;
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
      binding: (() => {
        const child = elements[0].children.find((item) =>
          ts.isJsxExpression(item),
        )!;
        return { start: child.getStart(renderer), end: child.end };
      })(),
      range: {
        start: prop.initializer.getStart(source),
        end: prop.initializer.end,
        kind: "string",
      },
    });
  }
  // A duplicate is a private literal, marked so it remains discoverable even
  // after the original bound label is removed. Never inspect arbitrary shared UI.
  const copies = visit(
    renderer,
    (item) =>
      ts.isJsxElement(item) &&
      safeElement(item, renderer) &&
      !inRepeatedExpression(item) &&
      item.openingElement.attributes.properties.some(
        (attr) =>
          ts.isJsxAttribute(attr) &&
          attributeName(attr, renderer) === copyAttribute &&
          !!attr.initializer &&
          ts.isStringLiteral(attr.initializer) &&
          attr.initializer.text === "true",
      ),
  ) as ts.JsxElement[];
  for (const element of copies) {
    const literal = simpleText(element, renderer);
    if (!literal) continue;
    result.push({
      file: "src/" + workbenchFile,
      renderFile: "src/" + workbenchFile,
      source: renderer,
      renderSource: renderer,
      element,
      tag: element.openingElement.tagName.getText(renderer),
      text: literal.text,
      range: literal.range,
    });
  }

  // The table is rendered by Workbench, but its columns and filters belong
  // to the plugin config. Focus Runner on that config rather than shared UI.
  const tables = visit(
    renderer,
    (item) =>
      ts.isJsxElement(item) &&
      safeElement(item, renderer) &&
      item.openingElement.tagName.getText(renderer) === "table" &&
      !inRepeatedExpression(item),
  ) as ts.JsxElement[];
  if (tables.length === 1) {
    const columns = properties.find(
      (item) =>
        ts.isPropertyAssignment(item) &&
        item.name.getText(source) === "columns",
    );
    result.push({
      file: "src/" + path,
      renderFile: "src/" + workbenchFile,
      source,
      renderSource: renderer,
      element: tables[0],
      tag: "table",
      text: "Records table",
      line: line(source, columns ?? declaration),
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
  const ranges: Record<string, VisualLocation> = {};
  const insertions = new Map<string, Insertion[]>();
  const selected = candidates
    .slice(0, maxTargets)
    .filter(
      (candidate) =>
        (candidate.line ??
          (candidate.range
            ? candidate.source.getLineAndCharacterOfPosition(
                candidate.range.start,
              ).line + 1
            : line(candidate.source, candidate.element))) < 100_000,
    );

  // Group by JSX parent first. Children inside a static card must not
  // interrupt an otherwise contiguous sequence of sibling cards.
  const structural = new Set(selected.filter(structuralElement));
  const byParent = new Map<ts.Node, Candidate[]>();
  for (const candidate of structural) {
    const parent = candidate.element.parent;
    const list = byParent.get(parent) ?? [];
    list.push(candidate);
    byParent.set(parent, list);
  }
  const groups = new Map<Candidate, string>();
  for (const list of byParent.values()) {
    list.sort(
      (a, b) =>
        a.element.getStart(a.renderSource) - b.element.getStart(b.renderSource),
    );
    let group: string | undefined;
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1],
        candidate = list[i];
      const source = candidate.renderSource;
      if (
        source.text
          .slice(previous.element.end, candidate.element.getStart(source))
          .trim()
      ) {
        group = undefined;
        continue;
      }
      group ??= "g" + crypto.randomUUID();
      groups.set(previous, group);
      groups.set(candidate, group);
    }
  }
  const ids = new Map(
    selected.map((candidate) => [candidate.element, "v" + crypto.randomUUID()]),
  );
  for (const candidate of selected) {
    const id = ids.get(candidate.element)!;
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
    const styling = styleLocation(element, renderSource);
    const canStructure = structural.has(candidate);
    const parentId = ts.isJsxElement(element.parent)
      ? ids.get(element.parent)
      : undefined;
    const group = groups.get(candidate);
    const targetLine =
      candidate.line ??
      (range
        ? source.getLineAndCharacterOfPosition(range.start).line + 1
        : line(source, element));
    targets.push({
      id,
      file,
      line: targetLine,
      tag,
      text,
      ...(property ? { property } : {}),
      renderFile,
      renderLine: line(renderSource, element),
      ...(range ? {} : { textEditable: false }),
      ...(parentId ? { parentId } : {}),
      ...(styling ? { style: styling.style } : {}),
      ...(canStructure ? { canDuplicate: true, canDelete: true } : {}),
      ...(group ? { group } : {}),
    });
    ranges[id] = {
      file,
      renderFile,
      ...(range ? { text: range } : {}),
      ...(styling ? { style: styling.location } : {}),
      ...(canStructure
        ? {
            structure: {
              file: renderFile,
              start: element.getStart(renderSource),
              end: element.end,
              ...(group ? { group } : {}),
              ...(candidate.binding
                ? {
                    binding: candidate.binding,
                    cloneAt: element.openingElement.tagName.end,
                  }
                : {}),
            },
          }
        : {}),
    };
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
