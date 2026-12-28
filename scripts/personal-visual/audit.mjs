export const officeRequiredContent = [
  "Suite de ofimática",
  "Nuevo documento",
  "Documento",
  "Hoja de cálculo",
  "Presentación",
  "Guardar documento en",
  "Nombre del documento",
  "Crear y guardar",
  "Documentos guardados",
  "Plan comercial.docx",
  "Presupuesto anual.xlsx",
];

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
    // A transcript or booking may have been selected while preparing the
    // screen. Blurring alone keeps Tab anchored to the last clicked control.
    const tabIndex = document.body.getAttribute("tabindex");
    document.body.tabIndex = -1;
    document.body.focus({ preventScroll: true });
    if (tabIndex === null) document.body.removeAttribute("tabindex");
    else document.body.setAttribute("tabindex", tabIndex);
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
    if (i === 0 && (await page.locator("[data-skip-to-content]").count())) {
      if (!(await page.locator("[data-skip-to-content]:focus").count()))
        throw Error("Skip to content must be the first tab stop");
      await page.keyboard.press("Enter");
      if (!(await page.locator("[data-tour-content]:focus").count()))
        throw Error("Skip to content did not focus the current screen");
    }
  }
  await page.keyboard.press("Shift+Tab");
  return {
    controls: controls.length,
    sidebarVisible: await page
      .locator('[data-slot="sidebar-container"]')
      .first()
      .isVisible(),
    unnamed,
    focus,
    dark: await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    ),
  };
}

// Each probe stops before any write, upload, booking or notification.
export async function keyboardAction(page, scenario) {
  if (scenario === "office-suite") {
    // Older compositions expose an inline form; newer ones may open a dialog.
    const create = page
      .getByRole("button", { name: /^(Crear|Crear documento)$/ })
      .first();
    const dialog = page.getByRole("dialog");
    if (await create.isVisible()) {
      await create.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      return { mode: "dialog", opened: true, escaped: true };
    }
    const presentation = page
      .getByRole("button", { name: /Presentación/ })
      .first();
    const document = page.getByRole("button", { name: /Documento/ }).first();
    await presentation.focus();
    await page.keyboard.press("Enter");
    if ((await presentation.getAttribute("aria-pressed")) !== "true")
      throw new Error("Presentation selection did not change");
    await document.focus();
    await page.keyboard.press("Space");
    if ((await document.getAttribute("aria-pressed")) !== "true")
      throw new Error("Document selection did not change");
    return { mode: "inline", selected: true, restored: true };
  }
  const [name, selector] = {
    "my-day": ["Add to my day", '[role="dialog"]'],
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
  if (scenario === "bookings") await checkBookingCityPicker(page);
  return name;
}

async function checkBookingCityPicker(page) {
  await page
    .getByRole("button", { name: "Booking settings", exact: true })
    .click();
  const zone = page.getByRole("combobox", { name: "Time zone", exact: true });
  const original = await zone.inputValue();
  await zone.selectOption({ label: "Search for another city…" });
  const dialog = page.getByRole("dialog", { name: "Time zone" });
  await dialog.getByRole("combobox").fill("sao paulo");
  await dialog
    .getByRole("option", { name: "São Paulo", exact: true })
    .waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(
    () => document.activeElement?.id === "booking-setup-zone",
    null,
    { timeout: 5000 },
  );
  if ((await zone.inputValue()) !== original)
    throw Error("Canceling city search changed the booking time zone");
}

// Exercise the phone shell with touch. The fixture has no write endpoints.
export async function checkPhoneNavigation(page) {
  const navigation = page.getByRole("navigation", {
    name: "Workspace navigation",
  });
  const menu = navigation.getByRole("button", { name: "Menu", exact: true });
  const home = navigation.getByRole("link", { name: "My day", exact: true });
  const alerts = navigation.getByRole("link", { name: "Alerts" });
  const assistant = navigation.getByRole("button", { name: "Open assistant" });
  const actions = [menu, home, alerts, assistant];
  for (const action of actions) {
    if (!(await action.isVisible()))
      throw Error("Missing phone action " + action);
    const box = await action.boundingBox({ timeout: 5000 });
    if (
      !box ||
      box.width < 44 ||
      box.height < 44 ||
      box.x < 0 ||
      box.x + box.width > page.viewportSize().width
    ) {
      throw Error("A phone navigation action is clipped or smaller than 44 px");
    }
  }
  const panel = page.locator('[data-mobile="true"][data-sidebar="sidebar"]');
  const viewport = page.viewportSize();
  await menu.tap();
  await panel.waitFor({ state: "visible", timeout: 5000 });
  try {
    const search = panel.getByRole("searchbox");
    await search.fill("record");
    await page.setViewportSize({ width: viewport.width, height: 250 });
    await panel.getByRole("button", { name: "Clear search" }).tap();
    if (await search.inputValue()) throw Error("Menu search did not clear");
    const account = panel.locator('[data-sidebar="footer"]');
    await account.scrollIntoViewIfNeeded();
    const box = await account.boundingBox();
    if (!box || box.y < 0 || box.y + box.height > 251)
      throw Error("The account menu cannot scroll above the keyboard");
    await panel.locator('[data-slot="sheet-dismiss"]').tap();
  } finally {
    await page.setViewportSize(viewport);
  }
  await panel.waitFor({ state: "hidden", timeout: 5000 });

  await assistant.tap();
  const chat = page.locator('[data-slot="sheet-content"]');
  const input = chat.getByRole("textbox", {
    name: "Message for the assistant",
  });
  await input.waitFor({ state: "visible", timeout: 8000 });
  // Simulate a browser that resizes its content when the software keyboard opens.
  try {
    await page.setViewportSize({ width: viewport.width, height: 340 });
    await input.fill("Review the pending items for this week. ".repeat(4));
    const send = chat.getByRole("button", {
      name: "Send message",
      exact: true,
    });
    for (const control of [input, send]) {
      const box = await control.boundingBox();
      if (!box || box.y < 0 || box.y + box.height > 341)
        throw Error("Assistant input or send button is behind the keyboard");
    }
  } finally {
    await input.fill("");
    await page.setViewportSize(viewport);
  }
  await chat.locator('[data-slot="sheet-dismiss"]').tap();
  await chat.waitFor({ state: "hidden", timeout: 5000 });
  await alerts.tap();
  await page
    .getByRole("heading", { name: "Notifications", exact: true })
    .waitFor({ timeout: 5000 });
  await home.tap();
  await page
    .getByText("Product planning", { exact: true })
    .first()
    .waitFor({ timeout: 5000 });
}

// A desktop window can be just as narrow as a touch tablet. Exercise both
// inputs without changing the user's desktop navigation preference.
export async function checkTabletNavigation(page, touch) {
  const viewport = page.viewportSize();
  const storedWidth = () =>
    page.evaluate(() => localStorage.getItem("sidebar_width"));
  const before = await storedWidth();
  const rail = page.locator(".workspace-tablet-rail");
  const menu = rail.getByRole("button", { name: "Menu", exact: true });
  const panel = page.locator('[data-mobile="true"][data-sidebar="sidebar"]');
  try {
    if (!touch) await page.setViewportSize({ width: 1024, height: 768 });
    await menu.waitFor({ state: "visible", timeout: 5000 });
    await rail
      .getByRole("link", { name: "My day", exact: true })
      .waitFor({ timeout: 5000 });
    const area = await page.locator("[data-workspace]").boundingBox();
    if (!area || area.width < page.viewportSize().width * 0.8) {
      throw Error("Tablet navigation leaves too little room for the page");
    }
    for (const action of await rail.locator("button, a").all()) {
      const box = await action.boundingBox();
      if (
        !box ||
        box.height < 44 ||
        box.width < 44 ||
        box.x + box.width > area.x + 1
      ) {
        throw Error("A tablet shortcut is clipped or smaller than 44 px");
      }
    }
    const launcher = page.locator("[data-assistant-launcher]");
    const bar = await page.locator(".workspace-chrome").boundingBox();
    const button = await launcher.boundingBox();
    if (!bar || !button || button.y + button.height > bar.y + bar.height + 1)
      throw Error("The assistant overlaps workspace content");

    if (touch) await menu.tap();
    else await menu.click();
    await panel.waitFor({ state: "visible", timeout: 5000 });
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden", timeout: 5000 });
    await page.waitForFunction(
      () =>
        document.activeElement?.matches(
          ".workspace-tablet-rail [data-slot=sidebar-trigger]",
        ),
      null,
      { timeout: 5000 },
    );
    await page.keyboard.press("Enter");
    await panel.waitFor({ state: "visible", timeout: 5000 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .locator('[data-slot="sidebar-container"]')
      .waitFor({ state: "visible", timeout: 5000 });
    await panel.waitFor({ state: "hidden", timeout: 5000 });
    if ((await storedWidth()) !== before)
      throw Error("Opening tablet navigation changed the saved sidebar width");
  } finally {
    await page.setViewportSize(viewport);
  }
  if (touch) await menu.waitFor({ state: "visible", timeout: 5000 });
  if (await panel.isVisible())
    throw Error("The drawer reopened after a resize");
}
