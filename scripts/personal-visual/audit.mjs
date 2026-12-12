// Inspect Chromium's computed accessible names, including aria-labelledby.
export async function auditScreen(page) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  const roles = new Set([
    "button",
    "link",
    "textbox",
    "combobox",
    "checkbox",
    "switch",
    "radio",
    "tab",
    "searchbox",
  ]);
  const controls = nodes.filter((n) => !n.ignored && roles.has(n.role.value));
  const unnamed = [];
  for (const node of controls.filter((n) => !n.name?.value?.trim())) {
    const { node: element } = await session.send("DOM.describeNode", {
      backendNodeId: node.backendDOMNodeId,
    });
    unnamed.push({
      role: node.role.value,
      tag: element.localName,
      attributes: element.attributes?.filter((_, i) => i % 2 === 0),
    });
  }
  await session.detach();
  const focus = [];
  // Exercise native traversal from the beginning, without activating writes.
  await page.evaluate(() => {
    document.activeElement?.blur();
    document.getSelection()?.removeAllRanges();
  });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const item = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        label: (
          el.getAttribute("aria-label") ||
          el.innerText ||
          el.title ||
          el.id ||
          el.getAttribute("name") ||
          ""
        )
          .trim()
          .slice(0, 60),
        visible:
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(el).visibility !== "hidden" &&
          !el.closest("[inert],[aria-hidden=true]"),
        inside: Boolean(el.closest("main,[role=main]")),
      };
    });
    if (item) focus.push(item);
  }
  await page.keyboard.press("Shift+Tab");
  return {
    controls: controls.length,
    unnamed,
    focus,
    dark: await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    ),
  };
}

// Each probe stops before any write, upload, booking or notification.
export async function keyboardAction(page, scenario) {
  const [name, selector] = {
    "my-day": ["Add widget", '[role="dialog"]'],
    "my-pages": ["Pages options", '[role="menu"]'],
    recordings: ["Recording sessions", 'nav button[aria-pressed="true"]'],
    "recording-sessions": ["Audio files", 'nav button[aria-pressed="true"]'],
    bookings: ["Availability", 'nav button[aria-current="page"]'],
    "booking-public-one-to-one": ["Continue", 'input[autocomplete="name"]'],
  }[scenario];
  const target = page.getByRole("button", { name, exact: true }).first();
  await target.focus({ timeout: 4000 });
  await page.keyboard.press("Enter");
  const result = page.locator(selector);
  await (selector.startsWith("nav") ? result.filter({ hasText: name }) : result)
    .first()
    .waitFor({ state: "visible", timeout: 5000 });
  await page.keyboard.press("Escape");
  return name;
}
