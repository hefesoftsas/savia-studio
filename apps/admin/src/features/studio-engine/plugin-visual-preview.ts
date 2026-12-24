import type { VisualTarget, VisualStructureEdit } from "./plugin-visual-source";

// This bridge lives exclusively in the temporary inspection document. Its only
// outbound data is a selection, list or pair of opaque IDs. Studio resolves the source.
const inspector = String.raw`
<style>
  #root [data-savia-editable] {
    cursor: crosshair !important;
    outline: 1px dashed var(--primary) !important;
    outline-offset: 3px;
  }
  #root [data-savia-editable]:hover, #root [data-savia-picked] {
    outline: 2px solid var(--primary) !important;
    outline-offset: 3px;
  }
  #root [data-savia-editable][draggable=true] { cursor: grab !important; }
  #root [data-savia-drop=before] { box-shadow: inset 0 3px var(--primary); }
  #root [data-savia-drop=after] { box-shadow: inset 0 -3px var(--primary); }
</style>
<script>
(() => {
  const session = JSON.parse(document.getElementById("preview-payload").textContent).session;
  const root = document.getElementById("root");
  const capabilities = new Map(JSON.parse(document.getElementById("visual-elements").textContent));
  const literal = node => node.childNodes.length === 1 && node.firstChild.nodeType === Node.TEXT_NODE;
  const group = node => capabilities.get(node?.getAttribute("data-savia-visual"))?.group;
  const original = new WeakMap();
  const drafts = new Map();
  const limits = { fontSize: 256, margin: 256, padding: 256, borderRadius: 256, width: 4096, height: 4096 };
  function paint(node, style) {
    if (!original.has(node)) original.set(node, new Map());
    const baseline = original.get(node);
    for (const key of ["color","backgroundColor", ...Object.keys(limits)]) {
      const value = style[key];
      if (value === undefined && !baseline.has(key)) continue;
      if (!baseline.has(key)) baseline.set(key, node.style[key]);
      const valid = key in limits
        ? Number.isFinite(value) && value >= (key === "fontSize" ? 1 : 0) && value <= limits[key]
        : typeof value === "string" && /^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value);
      const next = valid ? value + (key in limits ? "px" : "") : baseline.get(key);
      if (node.style[key] !== next) node.style[key] = next;
      if (!valid) baseline.delete(key);
    }
  }
  function visible(node) {
    if (!node || node.closest("[hidden],[inert],[aria-hidden=true]") ||
        !Array.from(node.getClientRects()).some(rect => rect.width && rect.height)) return false;
    for (let element = node; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.visibility !== "visible" || style.opacity === "0") return false;
    }
    return true;
  }
  function inventory() {
    const nodes = new Map();
    for (const node of root.querySelectorAll("[data-savia-visual]")) {
      const id = node.getAttribute("data-savia-visual");
      if (!id || id.length > 64) continue;
      nodes.set(id, nodes.has(id) ? null : node);
    }
    return Array.from(nodes).filter(([id,node]) =>
      (!capabilities.size || capabilities.has(id)) && visible(node) &&
      (capabilities.get(id)?.container || literal(node)));
  }
  let last = "";
  function update(force) {
    const available = inventory().slice(0,80);
    const ids = available.map(([id]) => id);
    for (const [id,node] of available) {
      if (group(node)) node.draggable = true;
      const edit = drafts.get(id);
      if (edit && original.get(node) === undefined) paint(node, edit);
    }
    const active = new Set(available.map(([,node]) => node));
    for (const node of root.querySelectorAll("[data-savia-visual]")) {
      node.toggleAttribute("data-savia-editable", active.has(node));
      if (!active.has(node)) node.removeAttribute("data-savia-picked");
    }
    const current = JSON.stringify(ids);
    if (force || current !== last) parent.postMessage({ type: "savia-visual-targets", session, ids }, "*");
    last = current;
  }
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; update(false); });
  }).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:["hidden","aria-hidden","inert","class","style","data-savia-visual"]});
  addEventListener("resize",() => {
    update(false);
    root.querySelector("[data-savia-picked]")?.scrollIntoView({block:"nearest",inline:"nearest"});
  });
  let dragged = null;
  const locate = event => event.target instanceof Element ? event.target.closest("[data-savia-editable]") : null;
  function clearDrop() {
    for (const node of root.querySelectorAll("[data-savia-drop]")) node.removeAttribute("data-savia-drop");
  }
  addEventListener("dragstart", event => {
    const node = locate(event);
    if (!event.isTrusted || !group(node) || !event.dataTransfer) return;
    dragged = node;
    event.dataTransfer.setData("text/plain", node.getAttribute("data-savia-visual"));
    event.dataTransfer.effectAllowed = "move";
  }, true);
  function destination(event) {
    const node = locate(event);
    if (!event.isTrusted || !dragged || !node || node === dragged ||
        !group(dragged) || group(dragged) !== group(node) || dragged.parentElement !== node.parentElement) return;
    const position = dragged.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
    return {node,position};
  }
  addEventListener("dragover", event => {
    clearDrop();
    const target = destination(event);
    if (!target) return;
    event.preventDefault();
    target.node.setAttribute("data-savia-drop",target.position);
  },true);
  addEventListener("drop", event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    clearDrop();
    const target = destination(event);
    if (target) parent.postMessage({
      type:"savia-visual-move",session,
      id:dragged.getAttribute("data-savia-visual"),to:target.node.getAttribute("data-savia-visual"),
      position:target.position
    },"*");
    dragged = null;
  }, true);
  addEventListener("dragend", () => { dragged = null; clearDrop(); },true);
  addEventListener("click", event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const node = event.target instanceof Element ? event.target.closest("[data-savia-visual]") : null;
    const id = inventory().find(([,element]) => element === node)?.[0] ?? null;
    parent.postMessage({ type: "savia-visual-pick", session, id }, "*");
  }, true);
  addEventListener("submit", event => event.preventDefault(), true);
  addEventListener("message", event => {
    const data = event.data;
    if (event.source !== parent || data?.session !== session || data.type !== "savia-visual-highlight") return;
    if (data.list) update(true);
    for (const [id,node] of inventory()) {
      node.toggleAttribute("data-savia-picked", data.id === id);
      if (data.scroll && data.id === id) node.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (data.editId === id && data.style && typeof data.style === "object" && capabilities.get(id)?.style) {
        drafts.set(id, data.style);
        paint(node, data.style);
      }
      if (data.editId === id && !capabilities.get(id)?.container && literal(node) && typeof data.text === "string" && data.text.length <= 500) {
        // Keep the text node mounted during edits. An entirely empty inline
        // element would disappear from the inventory while typing.
        node.firstChild.data = data.text.trim() ? data.text : "\u00a0";
      }
    }
  });
})();
</script>
`;

export function withVisualInspector(
  document: string,
  targets: readonly VisualTarget[] = [],
) {
  const metadata = targets.map(({ id, textEditable, group, style }) => [
    id,
    { container: textEditable === false, group, style: !!style },
  ]);
  const payload = JSON.stringify(metadata).replace(/</g, "\\u003c");
  return document.replace(
    "</body>",
    () =>
      '<script type="application/json" id="visual-elements">' +
      payload +
      "</script>" +
      inspector +
      "</body>",
  );
}

// The frame cannot edit files. A valid drop is an intent that the author
// confirms in Studio, where only compiler-proven siblings are eligible.
export function readVisualMove(
  event: MessageEvent,
  source: Window | null | undefined,
  session: string,
  targets: readonly VisualTarget[],
): Extract<VisualStructureEdit, { kind: "move" }> | undefined {
  if (
    !source ||
    event.source !== source ||
    event.origin !== "null" ||
    event.data?.type !== "savia-visual-move" ||
    event.data.session !== session
  )
    return;
  const { id, to, position } = event.data;
  const item = targets.find((target) => target.id === id);
  if (
    !item?.group ||
    id === to ||
    !targets.some(
      (target) => target.id === to && target.group === item.group,
    ) ||
    (position !== "before" && position !== "after")
  )
    return;
  return { kind: "move", id, to, position };
}

export function readVisualSelection(
  event: MessageEvent,
  source: Window | null | undefined,
  session: string,
  targets: readonly VisualTarget[],
): VisualTarget | null | undefined {
  if (
    !source ||
    event.source !== source ||
    event.origin !== "null" ||
    event.data?.type !== "savia-visual-pick" ||
    event.data.session !== session
  )
    return;
  const id = event.data.id;
  if (id === null) return null;
  if (typeof id === "string") return targets.find((item) => item.id === id);
}
