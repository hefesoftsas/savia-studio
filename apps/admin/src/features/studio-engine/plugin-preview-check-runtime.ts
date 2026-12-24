// Trusted preview harness. Checks can address only unique, visible test IDs in
// the plugin root. The source is embedded in the opaque preview document.
export const pluginPreviewCheckRuntime = String.raw`
// Some browsers block even the submit event in an opaque sandbox. Reproduce
// validation and the local event in both previews without granting allow-forms.
function previewBindForms(root) {
  window.addEventListener("click", (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const button = event.target.closest("button,input");
    if (!button || !root.contains(button) || button.type !== "submit" || button.matches(":disabled")) return;
    const form = button.form;
    if (!(form instanceof HTMLFormElement) || !root.contains(form)) return;
    event.preventDefault();
    if (!button.formNoValidate && !form.noValidate && !HTMLFormElement.prototype.reportValidity.call(form)) return;
    form.dispatchEvent(new SubmitEvent("submit", { submitter: button, bubbles: true, cancelable: true }));
  });
  window.addEventListener("submit", (event) => {
    if (root.contains(event.target)) event.preventDefault();
  });
}
function previewElementVisible(element) {
  if (!element || !element.isConnected) return false;
  for (let node = element; node instanceof Element; node = node.parentElement) {
    if (node.hidden || node.hasAttribute("inert") || node.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || (style.opacity !== "" && Number(style.opacity) === 0)) return false;
  }
  return Array.from(element.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0);
}
function previewVisibleText(element) {
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return previewElementVisible(node.parentElement) ? node.textContent || "" : "";
    }
    if (!(node instanceof Element) || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(node.tagName)) return "";
    if (node.hidden || node.hasAttribute("inert") || node.getAttribute("aria-hidden") === "true") return "";
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || (style.opacity !== "" && Number(style.opacity) === 0)) return "";
    return Array.from(node.childNodes, visit).join("");
  }
  return visit(element).replace(/\s+/g, " ").trim();
}
async function previewWaitFor(test, healthy, timeout) {
  const deadline = Date.now() + timeout;
  do {
    if (!healthy()) throw new Error("Preview runtime failed.");
    const result = test();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 35));
  } while (Date.now() < deadline);
  throw new Error("Preview check timed out.");
}
async function previewAfterPaint() {
  await new Promise((resolve) => {
    let finished = false;
    let frame;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(fallback);
      if (frame !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      resolve();
    };
    // Browsers may suspend animation frames in hidden or background frames.
    const fallback = setTimeout(finish, typeof requestAnimationFrame === "function" ? 150 : 0);
    if (typeof requestAnimationFrame === "function")
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
  });
}
function previewFindTarget(root, testId) {
  const matches = Array.from(root.querySelectorAll("[data-testid]"))
    .filter((node) => node.getAttribute("data-testid") === testId && previewElementVisible(node));
  return matches.length === 1 ? matches[0] : null;
}
async function previewRenderSmoke(root, healthy) {
  return previewWaitFor(() => {
    if (previewVisibleText(root)) return true;
    return Array.from(root.querySelectorAll("canvas,svg,img,video,input,textarea,select,button"))
      .some(previewElementVisible);
  }, healthy, 2500);
}
async function previewRunChecks(root, checks, healthy, report) {
  const deadline = Date.now() + 12000;
  for (let index = 0; index < checks.length; index++) {
    const check = checks[index];
    let stepNumber = 0;
    try {
      for (const step of check.steps) {
        stepNumber++;
        const target = await previewWaitFor(() => {
          const node = previewFindTarget(root, step.testId);
          if (!node) return null;
          if (step.action === "expectText") {
            const expected = step.text.replace(/\s+/g, " ").trim();
            return previewVisibleText(node) === expected ? node : null;
          }
          if (step.action === "expectRowCount") {
            if (!(node instanceof HTMLTableElement)) return null;
            // The table's rows collection excludes nested tables. Count only
            // visible rows with data cells in the table or one of its bodies.
            const rows = Array.from(node.rows).filter((row) =>
              (row.parentElement === node || (row.parentElement?.tagName === "TBODY" && row.parentElement.parentElement === node)) &&
              Array.from(row.cells).some((cell) => cell.tagName === "TD") && previewElementVisible(row));
            return rows.length === step.count ? node : null;
          }
          if (node.matches(":disabled") || node.closest('[aria-disabled="true"]')) return null;
          if (step.action === "click") {
            return (node instanceof HTMLButtonElement || (node instanceof HTMLInputElement && ["button", "submit", "checkbox", "radio"].includes(node.type))) ? node : null;
          }
          if (step.action === "fill") {
            return (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && ["text", "search", "email", "tel", "url", "number"].includes(node.type))) && !node.readOnly && node.getAttribute("aria-readonly") !== "true" ? node : null;
          }
          return null;
        }, healthy, Math.max(0, Math.min(1500, deadline - Date.now())));
        if (Date.now() >= deadline) throw new Error("Preview checks timed out.");
        if (step.action === "click") {
          target.click();
        } else if (step.action === "fill") {
          const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype, "value").set.call(target, step.value);
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (step.action === "click" || step.action === "fill") {
          await previewAfterPaint();
          if (!healthy()) throw new Error("Preview runtime failed.");
        }
      }
      if (!healthy()) throw new Error("Preview runtime failed.");
      report(index + 1, true);
    } catch {
      report(index + 1, false, stepNumber || undefined);
      return false;
    }
  }
  return true;
}
`;
