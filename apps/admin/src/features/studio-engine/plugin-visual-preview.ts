import type { VisualTarget } from "./plugin-visual-source";

// This bridge lives exclusively in the temporary inspection document. Its only
// outbound data is a list or selection of opaque IDs. Paths and source come from Studio.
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
  #root [data-savia-picked]:not(button) {
    background-color: color-mix(in srgb, var(--primary) 10%, var(--background)) !important;
  }
</style>
<script>
(() => {
  const session = JSON.parse(document.getElementById("preview-payload").textContent).session;
  const root = document.getElementById("root");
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
    return Array.from(nodes).filter(([,node]) => visible(node) &&
      node.childNodes.length === 1 && node.firstChild.nodeType === Node.TEXT_NODE);
  }
  let last = "";
  function update(force) {
    const available = inventory().slice(0,80);
    const ids = available.map(([id]) => id);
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
  addEventListener("resize",() => update(false));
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
      if (data.editId === id && typeof data.text === "string" && data.text.length <= 500) {
        // Keep the text node mounted during edits. An entirely empty inline
        // element would disappear from the inventory while typing.
        node.firstChild.data = data.text.trim() ? data.text : "\u00a0";
      }
    }
  });
})();
</script>
`;

export function withVisualInspector(document: string) {
  return document.replace("</body>", () => inspector + "</body>");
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
