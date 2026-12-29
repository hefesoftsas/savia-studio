import { Script } from "node:vm";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureSpaBuild } from "./measure-spa-build.mjs";

const outputDirectory =
  process.argv[2] ??
  (process.env.SAVIA_ADMIN_OUT_DIR ||
    fileURLToPath(new URL("../apps/admin/dist", import.meta.url)));
const report = await measureSpaBuild(outputDirectory);
// Downloadable installers are independently packaged artifacts, not SPA code.
const installerBytes = report.installers.bytes;
const html = await readFile(join(outputDirectory, "index.html"), "utf8");
const parserHints =
  html.match(/<link\b[^>]*\brel="modulepreload"[^>]*>/g) ?? [];
if (
  !parserHints.length ||
  parserHints.some((tag) => !tag.includes('fetchpriority="low"'))
)
  throw new Error("Keep parser-discovered module hints below session priority");
const sessionEntry = report.earlyRefresh?.assets.find(({ name }) =>
  name.startsWith("assets/initial-refresh-"),
);
if (!sessionEntry || !html.includes('import("/' + sessionEntry.name + '")'))
  throw new Error("Missing early refresh import in private startup");
if (
  report.earlyRefresh.assets.some(({ name }) =>
    /^assets\/(?:main|react-vendor|session-hooks|ui-base)-/.test(name),
  )
)
  throw new Error(
    "Early refresh must not evaluate the UI before the document is ready",
  );
// The modulepreload lists must match the static private dependencies.
// Compare against the measured ESM graph, independent of chunk names.
const bootScripts = new Set(report.boot.assets.map(({ name }) => name));
const refreshScripts = new Set(
  report.earlyRefresh.assets.map(({ name }) => name),
);
const inlineScripts = [];
for (let pos = 0; ;) {
  const open = html.indexOf("<script>", pos);
  if (open === -1) break;
  const start = open + "<script>".length;
  const close = html.indexOf("</script>", start);
  if (close === -1) break;
  inlineScripts.push(html.slice(start, close));
  pos = close + "</script>".length;
}
const moduleOffice = report.officeHome?.assets.some(({ name }) =>
  name.startsWith("workspace-modules/custom.personal-office-suite/"),
);
const modulePages = report.pagesHome?.assets.some(({ name }) =>
  name.startsWith("workspace-modules/custom.personal-pages/"),
);
const routeHints = inlineScripts.find((script) =>
  script.includes("savia:startup-identity-response"),
);
if (
  !routeHints ||
  (!moduleOffice && !routeHints.includes("/assets/office-suite-page-")) ||
  (!modulePages && !routeHints.includes("/assets/pages-page-")) ||
  routeHints.includes("/workspace-modules/") ||
  routeHints.includes("import(")
)
  throw new Error("Missing static direct-link hints");
new Script(routeHints);
const shellHints = inlineScripts.find(
  (script) =>
    script.includes('link.fetchPriority = "low"') && script !== routeHints,
);
if (
  !shellHints ||
  !shellHints.includes('location.pathname === "/"') ||
  !shellHints.includes("navigator.onLine !== false")
)
  throw new Error("Missing online private shell hints at low priority");
if (
  !/<meta\b[^>]*charset="utf-8"[^>]*>/i.test(
    Buffer.from(html).subarray(0, 1024).toString(),
  )
)
  throw new Error("Keep the encoding declaration within the first 1024 bytes");
const firstStyle = html.search(/<link\b[^>]*\brel="stylesheet"/);
const refreshImport = html.indexOf('import("/' + sessionEntry.name + '")');
if (
  html.indexOf(shellHints) <= refreshImport ||
  html.indexOf(routeHints) <= refreshImport ||
  html.indexOf(shellHints) >= firstStyle ||
  html.indexOf(routeHints) >= firstStyle
)
  throw new Error(
    "Keep private hints after session startup and before blocking CSS",
  );
const privateScripts = new Set(
  report.privateShell.assets
    .map(({ name }) => name)
    .filter(
      (name) =>
        name.endsWith(".js") &&
        !bootScripts.has(name) &&
        name !== sessionEntry.name,
    ),
);
for (const name of privateScripts) {
  const source = refreshScripts.has(name) ? html : shellHints;
  if (!source.includes(JSON.stringify("/" + name)))
    throw new Error("Missing private startup preload for " + name);
}
const expectedStyles = new Set(
  report.privateShell.assets
    .map(({ name }) => name)
    .filter((name) => name.endsWith(".css") && !bootScripts.has(name)),
);
const hintedStyles = [...shellHints.matchAll(/"\/(assets\/[^"]+\.css)"/g)].map(
  (match) => match[1],
);
if (
  hintedStyles.length !== expectedStyles.size ||
  hintedStyles.some((name) => !expectedStyles.delete(name)) ||
  (hintedStyles.length &&
    (!shellHints.includes('link.rel = "preload"') ||
      !shellHints.includes('link.as = "style"')))
)
  throw new Error(
    "Preload only the additional private shell styles, once each",
  );
if (!report.officeHome) throw new Error("Missing Office home entry");
if (!report.pagesHome) throw new Error("Missing Pages home entry");
const shellAssets = new Set(report.privateShell.assets.map(({ name }) => name));
// Compare the generated hints with the emitted ESM graph. A static import
// from another route or a repeated shell dependency must not sneak in.
const paths = [
  ...(moduleOffice ? [] : [["#/office-suite", report.officeHome]]),
  ...(modulePages ? [] : [["#/pages", report.pagesHome]]),
  ["#/studio", report.studioPage, 5],
  ["#/savia-flows", report.flowsHost, 2],
  ["#/savia-request", report.requestHome, 13],
];
const routes = JSON.parse(
  routeHints.match(/const routes = (\{.*\});/)?.[1] ?? "{}",
);
if (Object.keys(routes).length !== paths.length)
  throw new Error("Unexpected direct-link hint routes");
for (const [path, graph, maxHints] of paths) {
  const files = routes[path];
  if (!Array.isArray(files) || !graph)
    throw new Error("Missing workspace graph for " + path);
  if (maxHints !== undefined && files.length > maxHints)
    throw new Error("Too many early route hints for " + path);
  const expected = new Set(
    graph.assets
      .filter(({ name }) => !shellAssets.has(name))
      .map(({ name }) => "/" + name),
  );
  if (
    files.length !== Math.min(expected.size, maxHints ?? expected.size) ||
    files.some((file) => !expected.delete(file))
  )
    throw new Error("Unexpected startup hints for " + path);
}
// A direct records visit can additionally fetch Dexie, never the rest
// of the workspace runtime. The ordinary Studio page budget stays intact.
const storageHint = routeHints.match(
  /const storage = "(\/assets\/import-wrapper-prod-[\w-]{8}\.js)";/,
)?.[1];
if (
  !storageHint ||
  !report.studioRecords.assets.some(({ name }) => "/" + name === storageHint) ||
  shellAssets.has(storageHint.slice(1)) ||
  routeHints.includes("/assets/workspace-runtime-")
)
  throw new Error("Unexpected Studio storage hint");
// Studio inherits Admin's global theme. Count only additional stylesheets
// so another Tailwind build cannot hide behind unrelated JS savings.
const studioStyles = report.studioRecords.assets.filter(
  ({ name }) => name.endsWith(".css") && !shellAssets.has(name),
);
const checks = [
  [
    "Additional Studio styles (gzip)",
    studioStyles.reduce((total, asset) => total + asset.gzipBytes, 0),
    16_000,
  ],
  [
    "Office home dependency payload (gzip)",
    report.officeHome.gzipBytes,
    360_000,
  ],
  ["Pages home dependency payload (gzip)", report.pagesHome.gzipBytes, 320_000],
  [
    "Early session dependency payload (gzip)",
    report.earlyRefresh.gzipBytes,
    20000,
  ],
  ["SPA originals", report.originals.bytes - installerBytes, 85_000_000],
  [
    "My Day dependency payload (gzip)",
    report.authenticatedMyDay.gzipBytes,
    2_000_000,
  ],
  ["Boot dependency payload (gzip)", report.boot.gzipBytes, 170_000],
  // Importing the Admin barrel brings optional forms and tables into
  // every authenticated route even when the number of files stays small.
  [
    "Private shell dependency payload (gzip)",
    report.privateShell.gzipBytes,
    301_000,
  ],
  [
    "Studio records dependency payload (gzip)",
    report.studioRecords.gzipBytes,
    496_000,
  ],
  ["Unused compression sidecars", report.sidecars.bytes, 0],
];
const dashboardHint = routeHints.match(
  /const dashboard = "(\/flows-ui\/assets\/index-[\w-]{8}\.js)";/,
)?.[1];
if (!report.flowsDashboard && dashboardHint)
  throw new Error("Disabled Flows must not preload an embedded script");
if (report.flowsDashboard) {
  if (
    !dashboardHint ||
    !report.flowsDashboard.assets.some(
      ({ name }) => "/" + name === dashboardHint,
    )
  )
    throw new Error("Missing fingerprinted Flows dashboard hint");
  if (
    !report.flowsHost ||
    report.flowsHost.assets.some(({ name }) =>
      /^assets\/automation-[\w-]{8}\.js$/.test(name),
    )
  )
    throw new Error("Keep the full automation catalog outside the Flows host");
  checks.push([
    "Additional Flows host dependencies (gzip)",
    report.flowsHost.gzipBytes - report.privateShell.gzipBytes,
    12_000,
  ]);
  checks.push([
    "Flows dashboard dependencies (gzip)",
    report.flowsDashboard.gzipBytes,
    190_000,
  ]);
  const flowsAssets = await readdir(join(outputDirectory, "flows-ui/assets"));
  if (!report.flowsDashboard.assets.some(({ name }) => name.endsWith(".js")))
    throw new Error("Flows dashboard script missing");
  if (
    flowsAssets.some((file) =>
      /^(admin-layout|admin-dashboard-page)-[\w-]{8}\.js$/.test(file),
    )
  )
    throw new Error("Do not ship standalone Flows administration routes");
  for (const page of [
    "editor-page",
    "native-workflow-editor-page",
    "execution-service",
    "workflows-page",
    "templates-page",
  ]) {
    const entry = flowsAssets.find((file) =>
      new RegExp("^" + page + "-[\\w-]{8}\\.js$").test(file),
    );
    if (
      !entry ||
      report.flowsDashboard.assets.some(
        ({ name }) => name === "flows-ui/assets/" + entry,
      )
    )
      throw new Error("Expected a deferred Flows module for " + page);
  }
}
for (const [name, actual, maximum] of checks) {
  console.log(`${name}: ${actual} bytes (maximum ${maximum})`);
  if (actual > maximum) throw new Error(`${name} exceeds the build budget`);
}
if (
  report.authenticatedMyDay.assets.some((x) =>
    /plugin-editor-vendor.*\.js$|flows-ui\//.test(x.name),
  )
) {
  throw new Error("Optional editor/Flows code leaked into My Day startup");
}

// The shell count includes JS and CSS. A single shared vendor file can
// reduce this count while leaking private modules into public visitors' boot.
if (new Set(report.publicEntries.map((name) => name.slice(0, -12))).size !== 6)
  throw new Error("Expected six public route entries for the startup check");
const publicAssets = [...report.boot.assets, ...report.publicRoutes.assets];
// The pagination group imports Lucide. If it captures the shared icon
// factory, even a public cold start can pull in private list controls.
if (
  [...publicAssets, ...report.privateShell.assets].some(({ name }) =>
    /^assets\/(display-controls|list-icons|record-helpers)-[\w-]{8}\.js$/.test(
      name,
    ),
  )
)
  throw new Error(
    "Keep list controls and helpers outside public and shell startup",
  );
for (const group of ["session-hooks", "query-vendor", "app"]) {
  const pattern = new RegExp(`^assets/${group}-[\\w-]{8}\\.js$`);
  const matches = ({ name }) => pattern.test(name);
  // Different splitting rules can emit distinct hashes with the same label.
  if (
    report.privateShell.assets.filter(matches).length !== 1 ||
    publicAssets.some(matches)
  )
    throw new Error(`Expected one private-only ${group} script`);
}
if (
  report.privateShell.assets.some(({ name }) =>
    /^assets\/(administration-providers|tenant-data-provider|account-menu|page-create-options|dropdown-menu|positioned-labels)-[\w-]{8}\.js$/.test(
      name,
    ),
  )
)
  throw new Error(
    "Keep administration providers, menus and positioned labels outside private startup",
  );
if (report.privateShell.requests > 20) {
  throw new Error(
    `Private shell needs ${report.privateShell.requests} assets (maximum 20)`,
  );
}
// Count the full cold path so moving requests into the shell cannot
// conceal a regression. Tiny scripts still cost HTTP/1 connection slots.
if (report.authenticatedMyDay.requests > 51) {
  throw new Error(
    `My Day needs ${report.authenticatedMyDay.requests} assets (maximum 51)`,
  );
}
if (report.officeHome.requests > 30) {
  throw new Error(
    `Office home needs ${report.officeHome.requests} assets (maximum 30)`,
  );
}
if (report.pagesHome.requests > 25) {
  throw new Error(
    `Pages home needs ${report.pagesHome.requests} assets (maximum 25)`,
  );
}
if (report.studioRecords.requests > 43) {
  throw new Error(
    `Studio records needs ${report.studioRecords.requests} assets (maximum 43)`,
  );
}

// My Day uses sortable widgets. Other private routes need no drag sensors
// until the user chooses to organize the sidebar.
if (
  report.privateShell.assets.some(({ name }) =>
    /^assets\/(sortable\.esm|dnd-vendor)-[\w-]+\.js$/.test(name),
  )
)
  throw new Error("Drag dependencies leaked into the private shell");

// A static import can merge optional screens into app.js entirely. Check
// each separate entry exists as well as checking the startup dependency list.
const worker = await readFile(join(outputDirectory, "sw.js"), "utf8");
for (const { name } of studioStyles) {
  if (!worker.includes(name))
    throw new Error("Studio stylesheet missing from offline shell: " + name);
}
const assets = await readdir(join(outputDirectory, "assets"));
function requireDeferredPanel(panel, initialAssets) {
  const pattern = new RegExp(`^${panel}-[\\w-]{8}\\.js$`);
  if (
    !assets.some((file) => pattern.test(file)) ||
    initialAssets.some(({ name }) =>
      pattern.test(name.replace(/^assets\//, "")),
    )
  )
    throw new Error(`Keep ${panel} available outside initial route loads`);
}

// Only a validated public quote definition needs either interactive renderer.
for (const flow of ["public-quote-trial", "public-quote-wizard"])
  requireDeferredPanel(flow, publicAssets);
for (const panel of [
  "integration-panel",
  "history-panel",
  "collection-runner",
  "secrets-screen",
  "versions-panel",
])
  requireDeferredPanel(panel, report.requestHome.assets);
// A late base display utility must never hide a responsive shell control.
// Both sheets must preserve the order that Tailwind gives these variants.
for (const prefix of ["main-", "feature-utilities-"]) {
  const name = assets.find(
    (file) => file.startsWith(prefix) && file.endsWith(".css"),
  );
  if (!name) throw new Error("Missing utility stylesheet for " + prefix);
  const css = await readFile(join(outputDirectory, "assets", name), "utf8");
  const hidden = css.indexOf(".hidden{");
  if (
    hidden < 0 ||
    css.indexOf(".md\\:flex{") < hidden ||
    css.indexOf(".md\\:block{") < hidden
  )
    throw new Error("Responsive sidebar styles are incomplete in " + name);
}
// Vite removes JS stubs that contain only extracted CSS. A single stale
// precache URL prevents the entire service worker from installing.
const offlineAssets = [...worker.matchAll(/\burl:"assets\/([^"]+)"/g)];
if (!offlineAssets.length)
  throw new Error("Missing offline application assets");
for (const [, file] of offlineAssets) {
  if (!assets.includes(file)) throw new Error("Missing offline asset: " + file);
}
const grantValidator = /^membership-grant-receipt-[\w-]{8}\.js$/;
if (
  !assets.some((file) => grantValidator.test(file)) ||
  report.privateShell.assets.some(({ name }) =>
    grantValidator.test(name.replace(/^assets\//, "")),
  )
)
  throw new Error(
    "Keep membership grant validation separate from private startup",
  );

for (const root of [
  "positioned-labels",
  "page-archive",
  "document-pane",
  "editor",
  "history-workspace",
  "metadata",
  "schemas",
]) {
  const pattern = new RegExp("^" + root + "-[\\w-]{8}\\.js$");
  if (
    root !== "metadata" &&
    root !== "schemas" &&
    !assets.some((file) => pattern.test(file))
  )
    throw new Error("Missing lazy Pages entry " + root);
  if (
    report.pagesHome.assets.some(({ name }) =>
      pattern.test(name.slice("assets/".length)),
    )
  )
    throw new Error("Pages home eagerly loads " + root);
}
for (const page of [
  "administration",
  "document-pane",
  "page-archive",
  "password-reset-page",
  "booking-workspace-picker",
  "cookie-preferences-dialog",
  "pwa-install-steps",
]) {
  const file = assets.find((name) =>
    new RegExp("^" + page + "-[\\w-]{8}\\.js$").test(name),
  );
  if (
    !file ||
    shellAssets.has("assets/" + file) ||
    (page === "administration" &&
      publicAssets.some(({ name }) => name === "assets/" + file)) ||
    !worker.includes("assets/" + file)
  )
    throw new Error("Keep " + page + " on demand and available offline");
}
const studioAssets = report.studioRecords.assets.map(({ name }) => name);
const csvEncoder = assets.find((file) =>
  /^csv-encoder-[\w-]{8}\.js$/.test(file),
);
if (
  !csvEncoder ||
  studioAssets.includes("assets/" + csvEncoder) ||
  !worker.includes("assets/" + csvEncoder)
)
  throw new Error("Keep the CSV encoder on demand and available offline");
if (
  studioAssets.some((name) =>
    /^assets\/(schemas|query-filters|ui|microsoft-excel)-[\w-]{8}\.js$/.test(
      name,
    ),
  )
)
  throw new Error(
    "Keep full schemas, filter parsing, spreadsheet branding and the UI catalog outside Studio startup",
  );
const validator = assets.find((file) =>
  /^record-validation-[\w-]{8}\.js$/.test(file),
);
if (
  !validator ||
  studioAssets.includes("assets/" + validator) ||
  !worker.includes("assets/" + validator)
)
  throw new Error("Keep record validation on demand and available offline");
const filterParser = assets.find((file) =>
  /^query-filters-[\w-]{8}\.js$/.test(file),
);
if (!filterParser || !worker.includes("assets/" + filterParser))
  throw new Error("Keep local query filters available offline");
const historyForm = assets.find((file) =>
  /^record-history-settings-form-[\w-]{8}\.js$/.test(file),
);
if (
  !historyForm ||
  studioAssets.includes("assets/" + historyForm) ||
  !worker.includes("assets/" + historyForm)
)
  throw new Error("Keep history settings on demand and available offline");
const crmLogo = assets.find((file) =>
  /^crm-provider-logo-[\w-]{8}\.js$/.test(file),
);
if (
  !crmLogo ||
  studioAssets.includes("assets/" + crmLogo) ||
  !worker.includes("assets/" + crmLogo)
)
  throw new Error("Keep CRM logos on demand and available offline");
const drawer = assets.find((file) => /^drawer-[\w-]{8}\.js$/.test(file));
if (
  !drawer ||
  studioAssets.includes("assets/" + drawer) ||
  !worker.includes("assets/" + drawer)
)
  throw new Error("Keep the Studio drawer on demand and available offline");
const windowedRows = assets.find((file) =>
  /^windowed-rows-[\w-]{8}\.js$/.test(file),
);
if (
  !windowedRows ||
  studioAssets.includes("assets/" + windowedRows) ||
  !worker.includes("assets/" + windowedRows)
)
  throw new Error(
    "Keep large-table virtualization outside Studio startup and available offline",
  );
const recordsChunks = assets.filter((file) =>
  /^records-[\w-]{8}\.js$/.test(file),
);
if (
  !studioAssets.some((name) =>
    /^assets\/record-list-[\w-]{8}\.js$/.test(name),
  ) ||
  !recordsChunks.some((file) => !studioAssets.includes("assets/" + file)) ||
  recordsChunks.some((file) => !worker.includes("assets/" + file))
)
  throw new Error(
    "Separate the full records catalog from startup and keep it available offline",
  );
if (studioAssets.some((name) => /^assets\/metadata-[\w-]{8}\.js$/.test(name)))
  throw new Error("Keep designer metadata outside Studio records startup");
// Regrouping imports can move shared code into chunks with no route facade.
// Verify the emitted paths, independent of the order or names of the groups.
for (const name of studioAssets) {
  if (!worker.includes(name))
    throw new Error(name + " missing from the offline Studio shell");
}
for (const root of ["studio-page", "workspace-runtime", "records", "app"]) {
  const entries = studioAssets.filter((name) =>
    new RegExp("^assets/" + root + "-[\\w-]{8}\\.js$").test(name),
  );
  if (entries.length < (root === "app" ? 2 : 1))
    throw new Error("Missing Studio startup entry for " + root);
}
if (
  !assets.some((file) => /^automation-[\w-]{8}\.js$/.test(file)) ||
  studioAssets.some((name) => /^assets\/automation-[\w-]{8}\.js$/.test(name))
)
  throw new Error(
    "Keep the full automation catalog outside Studio records startup",
  );

if (
  !assets.some((file) => /^public-forms-[\w-]{8}\.js$/.test(file)) ||
  report.privateShell.assets.some(({ name }) =>
    /^assets\/public-forms-[\w-]{8}\.js$/.test(name),
  )
)
  throw new Error("Keep public form translations outside the private shell");

for (const [label, pattern] of [
  ["Studio Markdown", /^rich-text-markdown-[\w-]+\.js$/],
  ["Studio audit", /^audit-panel-[\w-]+\.js$/],
  ["Studio plugin frame", /^custom-plugin-frame-[\w-]+\.js$/],
  ["Shared tenant provider", /^tenant-data-provider-[\w-]+\.js$/],
  ["Administration providers", /^administration-providers-[\w-]+\.js$/],
  ["Tenant administration", /^tenant-pages-[\w-]+\.js$/],
  ["Assistant panel", /^assistant-panel-[\w-]+\.js$/],
  ["Plugin assistant validation", /^plugin-assistant-[\w-]{8}\.js$/],
  ["Page creation menu", /^page-create-options-[\w-]+\.js$/],
  ["Account menu", /^account-menu-[\w-]+\.js$/],
  ["Sidebar organizer", /^sidebar-drag-[\w-]+\.js$/],
]) {
  const matches = assets.filter((file) => pattern.test(file));
  if (matches.length !== 1) throw new Error(label + " needs a separate entry");
  const entry = "assets/" + matches[0];
  if (studioAssets.includes(entry))
    throw new Error(label + " leaked into Studio records startup");
  if (report.authenticatedMyDay.assets.some(({ name }) => name === entry))
    throw new Error(label + " leaked into My Day startup");
  if (!worker.includes(entry))
    throw new Error(label + " missing from the offline shell");
}
