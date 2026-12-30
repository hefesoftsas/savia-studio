# Store de plugins por tenant

## Finding plugins by category

In **My plugins → Filters → Categories**, select one or more categories.
The list shows a plugin once if it belongs to any selected category and
matches both the search and the status filter. Counts reflect the current
search and status, using the latest available version of each visible plugin.
Use the **×** beside a selected category to remove just that filter.
**Clear filters** keeps the search text. **Clear search and filters** in
the empty state resets both.

Search accepts category names and IDs as well as plugin names, descriptions,
IDs, and versions. It ignores case and accents. The URL stores one
`category` parameter per selection, so a link such as
`/plugins?tenantId=12&category=laborapp&category=licitaciones` can reopen the
same category selection. The existing `category=bi` link from Connections
still opens analytics plugins.

The latest manifest's [categories](guides/plugin-development.md#catalog-categories)
take precedence. Older ZIPs remain usable. The Store recognizes the existing
LaborApp, insurance (**Aseguradoras**), procurement (**Licitaciones**),
analytics and personal plugins. For insurance and other plugins without a
dedicated category, it also uses the localized navigation sections declared
in `store.json`. Plugins with no category information appear under
**Uncategorized**. The filters do not change installation or activation.

## Updating an application dependency

In the target workspace, choose **My plugins → Updates**. An active plugin
included in an application appears here only when a newer ZIP is available.
Review both versions and choose **Update**. The server checks the selected
version and package digest against the workspace inventory and rejects the
update if the plugin is no longer enabled. Application dependencies stay
outside bulk selection, deactivation and deletion.

After updating a plugin with versioned MCP operations, review the tenant's
server selection and aliases. Reconnect clients when adding write access.
See [private auto quotes in chat](remote-mcp.md#private-auto-quotes-in-chat).

## Personal screen plugins

Under **Manage screens → Packages and extensions → Mis plugins**, each commercial
workspace can independently enable, disable, or remove its personal plugins.
**View** opens the existing personal screen in the current user session.
On narrow screens, installed plugins without pending updates or settings show
the power button (enable or disable) and, when active, the eye button (view)
beside the plugin name. Tap the name to expand the details.

| Plugin       | Installation ID                        | Preserved routes                     |
| ------------ | -------------------------------------- | ------------------------------------ |
| Recordings   | `custom.personal-companion-recordings` | `/companion-recordings`              |
| My pages     | `custom.personal-pages`                | `/pages/:pageId?`, `/save-link`      |
| My day       | `custom.personal-my-day`               | `/my-day`, the default landing page  |
| My bookings  | `custom.personal-bookings`             | `/bookings` and the workspace picker |
| Office suite | `custom.personal-office-suite`         | `/office-suite`                      |

Apply migrations 0123 and 0124 in order. Commercial workspaces receive the
defaults once. Migration 0124 upgrades matching first-party 1.0.0 snapshots
without enabling disabled installations or restoring deleted ones. Removing
a plugin preserves its personal data and preferences. Disabled My day links
open Account. Migration 0127 adds the optional Office suite, disabled by
default. To test its phone layout, use a workspace with that module enabled
and Office available.

Each directory under `apps/admin/workspace-modules/` declares its navigation,
routes, entry points and version. The host registers these descriptors and
provides shared React, authentication, permission and API services. Each ZIP
contains the separately built UI and feature logic under `workspace/`.
The initial Studio build includes the default releases. A new compatible
version can be published independently without rebuilding Studio. Changes to
the host contract or registered route set require a compatible host release.

The production host can load one export directly from its own signed-off
build for Pages, My Day, Bookings and Office. This path requires an exact match
of the released descriptor, including asset digests and imports. It
still fetches the versioned manifest and checks access. Independent ZIPs
retain their original entry points and shared dependency contract. A
different release, a new asset digest or an entry with initialization
logic uses the standalone package. Keep those files available.

1. Bump the module version and run `bun store:pack:personal pages` (omit
   `pages` to build all five). Review and approve the exact immutable ZIP
   in `dist/plugin-store/` through the private release process.
2. As a trusted operator, run
   `node scripts/install-workspace-module.mjs <zip> <approved-sha256> <web-root>`.
   Serve `/workspace-modules/<id>/<version>/` on Studio's origin with correct
   JavaScript and CSS MIME types. Retain all versions in use.
3. Upload that ZIP in **Mis plugins** and install or update it in one workspace.
   Enable it as needed. Reinstall a removed release with the same ZIP.

The Store cannot write executable assets to the web root. Never treat a digest
supplied by a tenant as approval. A matching `personalScreen`, installation
and workspace permissions determine the available version. The loader checks
the manifest identity, allowed imports and script and stylesheet integrity.
Ordinary uploaded plugins retain their sandbox.

On shared hosts, the booking picker can switch between organizations with
different installed versions. Only authorized organizations appear in the
version map. Dedicated hosts always use their scoped installation, even if
a link includes a different tenant ID.

## Phone layouts and existing installations

The Store host includes shared phone and tablet styles in newly served online and
offline frames. Studio uses the same styles in plugin previews. They improve
native form controls, media sizing and labeled rows in earlier Savia Workbench
bundles. Long options in single-line selectors stay within the control on
touch screens. Opening the native picker shows the available choices.
On phones and touch screens, disclosure controls have a minimum target size
of 44 by 44 CSS pixels. Standalone help links in BI panels have a minimum
height of 44 CSS pixels. Inline links in prose keep their text layout.
Button widths respect narrow grid cells so adjacent dates have separate tap
areas even when seven 44-pixel columns would exceed the available space.
Older Workbench tables with field labels use one column below 34 rem,
two columns from 34 to below 64 rem and a table from 64 rem. These sizes refer
to the record area. The host leaves tables without field labels alone.
This leaves the ZIP, permissions, sandbox and data unchanged.
Cached offline frames keep the previously downloaded layout until refreshed
online. A custom interface with fixed dimensions, a canvas or its own embedded
frame still needs a review in that plugin.

Rebuild and release a plugin with the current `@savia/plugin-ui` to get the new
phone list, filter controls, editor and chat behavior. The Workbench switches
to cards in frames up to 767 CSS pixels wide, including a narrow panel on a
larger device. It also keeps cards in a touch-primary landscape frame up to
1023 pixels wide and 500 high. On a larger screen the available panel width
and number of fields determine whether the table fits. Opening the editor
or resizing a panel can switch the list to cards without a reload.
Keep the existing installation ID and publish a new immutable version through the
normal review process. Personal modules follow the separate packaging steps
above. [Workspace layout](guides/workspace-layout.md) covers touch navigation
and local verification.

## External links

Plugin links with `target="_blank"` are routed through the host after a real user
click. The host requires an active browser user gesture and an absolute HTTPS
URL without embedded credentials before opening a new tab with `noopener` and
`noreferrer`. It rejects script-generated clicks, other protocols, malformed
requests and messages from other or revoked frames. Navigation is handled in the
browser and never forwarded to the business API. Download links retain their
existing behavior. A refused request shows an accessible message beside the link.

The iframe keeps its opaque origin and existing sandbox permissions; external
links do not enable popups or same-origin access inside the plugin. Both the API
bootstrap and admin host must be deployed before existing plugins can use this
behavior. Their ZIPs do not need to be republished.

## Loading performance

Plugin shells preload their entry module while the sandbox bootstrap downloads.
Signed entry URLs remain stable within a one-minute window; grants still expire
within two minutes and are validated on every request. JavaScript responses use
an artifact checksum ETag and `private, no-cache`: the browser may retain static
code, but must revalidate before reusing it. A matching conditional request checks
the active installation and version, returns `304`, and avoids transferring the
module body from D1. Disabled installations and invalid or expired grants return
`404` with `no-store`. The shell itself remains `no-store` and sends
`no-transform`, which the authenticated Studio proxy preserves. This prevents
Cloudflare from injecting analytics scripts into the sandbox HTML; its existing
`script-src 'self'` policy remains strict.

This caches executable artifacts only, not application records, credentials, or
permission decisions. The iframe remains sandboxed with an opaque origin, and
all business requests still pass through the authenticated host transport.
The host centers the loading indicator in a stable screen frame until that
iframe announces readiness. Content height updates take effect once it is ready.
Startup errors or a missing readiness message after 30 seconds offer a retry
inside Studio. Retrying or returning to a previous screen requires the new
iframe to announce readiness, and pending replies from the previous frame are
discarded.

The host can load tenant settings while a screen starts. For a named screen,
it waits for the catalog to confirm that the owning plugin declares settings.
An explicit `savia.settings.get()` can still run immediately. It reuses the
pending request once if available. Later reads and reads after a settings
write go to the API again. Identity changes discard pending results. A cleared
session does not initiate a new request. Widgets skip this prefetch.

After deploying, compare full reloads and return navigation separately. Record
time until the plugin form and required settings are visible, and confirm entry
revalidation in the browser network panel. Local tests verify request counts,
conditional delivery, and isolation; they do not predict Cloudflare latency.

## Selecting a workspace in Screens

Screens has a visible **Tenant** selector and direct **Screens** and **Plugins**
buttons. Select the tenant first, then open Screens to create or manage its
screens, or Plugins to install, enable or disable its packages. When opening
Screens without a workspace in the URL, a single authorized tenant is selected
automatically; multiple tenants require a choice.

The platform and independent domains are available under **Advanced
administration**, together with domain creation. They never appear in the Tenant
selector. An active independent domain is explicitly labeled, and existing domain
links remain supported. Creating an independent domain does not create a tenant.

The workspace selector reloads its authorized catalog from the API when opened;
new tenants are not hidden behind the persistent metadata cache.

Switching workspaces preserves the screen administration or packages tab, but
discards the previous workspace's object, record, filters and editing context.
Object-specific administration returns to the destination's administration list.
Screens, plugin installations and their settings use the selected workspace API;
they are not shared merely because the same user administers both tenants.
Successful extension and plugin-store mutations invalidate the selected
workspace's cached extension catalog before refreshing the menu, so immediate
refreshes cannot reuse the previous activation state while invalidation runs.

Release-managed ZIP plugins still follow the automatic deployment policy below:
the next deployment activates them in every workspace, including installations
that a tenant disabled. This policy is separate from interactive tenant changes.

Los administradores de cada espacio pueden **subir plugins como ZIP**,
**instalarlos y activarlos solo para su espacio**, sin modificar el
release de Savia. El store por tenant es la fuente de plugins; el release
no publica extensiones sectoriales compiladas. Véase
`docs/onboarding/08-plugins.md`.

## Formato del ZIP (v1)

```
mi-plugin.zip
├── savia-extension.json   # manifiesto savia.extension v1 (`custom.*` para terceros)
├── store.json             # opcional: acciones simuladas + defaults (savia.store v1)
└── dist/plugin.js         # ESM autocontenido (un solo archivo)
```

- `savia-extension.json`: mismo contrato que `extension-package.ts`
  (`format`, `formatVersion: 1`, `id`, semver, `label`, `description`,
  `requires`, `apiVersion: 1`). Los plugins de terceros usan `custom.`;
  each plugin keeps its manifest ID.
- `dist/plugin.js`: **ya compilado** (p. ej. con esbuild en modo
  `bundle --format=esm`), máximo **2 MB**, ZIP máximo 6 MB. Debe
  exportar `render(element, savia)`. Ver ejemplo funcional en
  `docs/examples/plugin-store-hola/` y port real en
  `store-ports/quotes-ui/`.
- `store.json` (opcional): configuración declarativa `savia.store` v1
  con `actions`, `connectors` y `settings.defaults`. Tres clases de acciones:
  - `simulation`: el host responde con la plantilla `output` rellena
    desde el `input` (`{{input.a.b}}`, `{{uuid}}`, `{{now}}`), sin red
    ni secretos. Ideal para UI y demos.
  - `delegate`: el host reescribe el contexto a una acción del host
    (`{ id, kind: "delegate", extension, action }`). Exige que la
    extensión destino esté disponible en el tenant (si no, 409). El
    catálogo actual no publica acciones compiladas; los ports de
    cotización usan `savia-request` directamente.
  - `savia-request`: ejecución nativa en el host
    (`{ id, kind: "savia-request", flows: [...], normalize:
"provider-quote" }`). Valida modo/flow/input, propaga
    `x-savia-tenant` y `x-savia-actor`, y normaliza la respuesta con
    la lógica pura compartida. Solo flows declarados; sin servicio
    inyectado responde 502. Nunca es de lectura: excluida del
    asistente.
  - `http`: el host ejecuta una petición declarada con la conexión del
    tenant (ver § Conectores declarativos).

El objeto `savia` expone el subconjunto sandbox del host:

```js
const colecciones = await savia.collections.list();
const clientes = savia.collections.collection("clientes");
const page = await clientes.list({ page: 1, perPage: 25 });
await clientes.create({ name: "ACME" });
await clientes.update(id, changes, { version });
await clientes.remove(id, { version });
const esquema = await clientes.describe();

// Ajustes del tenant (defaults de store.json) y acciones simuladas:
const settings = await savia.settings.get();
await savia.settings.replace(next, version);
const quote = await savia.actions.execute("quote", { input: {...} });
```

The shell forwards `fetch()` calls to relative `/api/*` paths to the host.
Other `fetch` targets are rejected during upload. The parent sends these
requests to the selected workspace API with the current user's session.
The API enforces permissions for each route. The iframe cannot read cookies
or send requests directly to other origins.
The host includes the active light or dark theme in the shell URL so the iframe
uses the matching background on its first paint. Subsequent theme changes still
arrive through the existing `postMessage` theme bridge. The host keeps the
iframe hidden behind that background until the shell has loaded, avoiding a
white blank frame while the browser fetches it.

## Límites del sandbox (no negociables en v1)

El JS se ejecuta en un `iframe sandbox="allow-scripts allow-downloads"` con origen
opaco: sin acceso al DOM padre, `localStorage`, cookies ni red
directa. Cada llamada `savia.*` viaja por `postMessage` y el host la
reenvía a la API con la sesión y permisos del usuario actual.
The download permission lets an installed plugin export generated files such as
quote PDFs; the frame remains on an opaque origin.
Saved quote details render independently of the recent action-run refresh;
an unavailable run list must not keep the quote history behind a loading state.
An unfinished saved quote can be retried from its history entry. The wizard
prefills the saved vehicle fields, requests the missing applicant and contact
data again, and reuses the original quote reference and detail records. Only
unfinished products are sent to providers again; existing offers remain visible.

La subida valida el código estáticamente y **rechaza (422)**:

- `eval()`, `Function()` como constructor o llamada, `require()`,
  imports desnudos o remotos (todo debe venir empaquetado),
  `fetch` salvo rutas relativas al host (`/api/...`, que el shell
  redirige), `WebSocket`/`XMLHttpRequest`, `localStorage`/`indexedDB`/
  cookies, acceso a bindings (`D1Database`, `R2Bucket`, …),
  `process.*` o APIs `Deno.*`/`Bun.*`.
- Manifiestos sin prefijo `custom.`, sin `dist/plugin.js`, `store.json`
  inválido, o ZIPs corruptos/con rutas fuera del archivo (zip-slip).

Sin backend propio: si el plugin necesita lógica de servidor, debe
usar las colecciones del host o una extensión del release. Los
artefactos con código de terceros que requieran aislamiento de
servidor quedan fuera de esta versión.

## Flujo por tenant

1. **Administrar pantallas → Paquetes y extensiones → Mis plugins**.
2. **Subir plugin** (`.zip`). El artefacto queda guardado solo en ese
   espacio (tabla `plugin_store_artifacts`, clave por
   `tenant_id + id + version`); otros espacios no lo ven.
3. **Instalar** y **Activar/Desactivar** con los mismos endpoints de
   extensiones (`POST /api/extensions/:id/install`,
   `PATCH /api/extensions/:id { enabled }`); el catálogo
   `GET /api/extensions` incluye los plugins del store con
   `store: true`.
4. **Ver** renderiza el plugin en su iframe aislado.
5. **Eliminar** exige desactivar primero; nunca borra registros.

Self-hosted PostgreSQL uses the same semantic version ordering for Store
uploads as D1. When a package includes its original source files, PostgreSQL
stores them with the corresponding artifact in a single write.

Plugin screens report their natural content height through the sandbox bridge.
Admin resizes the iframe when content or viewport width changes, so the page
has one vertical scroll area in the host. Widgets and frames with an explicit
height retain their configured size. The host only accepts finite positive
heights from the current iframe, capped at 100,000 px to keep pathological
content bounded; navigating or retrying resets its height.

The catalog loads artifact metadata and configuration with a constant number of
database reads, without loading JavaScript bundles. It shows the manifest from
the latest semantic version. For an installed plugin, screens and widgets come
from the installed version even when disabled; if that version is missing or
its configuration is invalid, they are empty rather than falling back to the
latest configuration.

When two enabled plugins share a collection, a Store screen can declare
`"fallback": true` alongside `object` and `view`. Studio prefers a regular
binding for the same collection and view, regardless of installation order.
With only the fallback installed, existing collection links open its own
editor. The records owner also supplies the menu placement and icon.
Named screens keep their own routes. This setting grants no additional
access to the collection or the other plugin.

For a visible collection with an installed records editor, Studio waits
for the extension metadata before requesting records. If it cannot resolve
the editor, **Retry** reloads both the screen list and the installed plugins.
Ordinary collection pages remain available independently.

Re-subir la misma versión con distinto contenido se rechaza (409):
publica una versión semver nueva. La instalación conserva datos y
respeta dependencias `requires` (solo built-ins del host o extensiones
activas del mismo espacio).

## Empaquetar

```bash
# Ejemplo mínimo (sin build):
mkdir -p /tmp/store-hola/dist
cp docs/examples/plugin-store-hola/src-plugin.js /tmp/store-hola/dist/plugin.js
cp docs/examples/plugin-store-hola/savia-extension.json /tmp/store-hola/
(cd /tmp/store-hola && zip -q -X hola-plugin.zip savia-extension.json dist/plugin.js)
```

Para código con JSX/TS o dependencias, usa el empaquetador (compila a
un solo ESM autocontenido, incorpora el CSS importado en `dist/plugin.js`,
valida y comprime). El shell recibe los colores del tema del host:

```bash
bun store:pack store-ports/quotes-ui
# dist/plugin-store/custom.quotes-ui-1.0.0.store.zip + SHA-256
```

Si el plugin usa JSX/TS o dependencias y lo empaquetas a mano,
compílalo antes a un solo ESM autocontenido, por ejemplo:

```bash
npx esbuild src/plugin.tsx --bundle --format=esm --outfile=dist/plugin.js
```

## Publicar en ambientes

`bun store:publish` empaqueta y sube todos los ports (o una lista)
a un ambiente, con la sesión de un administrador del espacio:

```bash
export SAVIA_API_URL=https://api.tudominio.com
export SAVIA_SESSION_COOKIE="$(...)"  # header Cookie completo del navegador

# Solo empaquetar, sin red:
bun store:publish --tenant agency:101 --dry-run
# Subir todo:
bun store:publish --tenant agency:101
# Subir e instalar, solo algunos:
bun store:publish --tenant agency:101 --install --ports quotes-ui,collections
# Por dominio en lugar de tenant:
bun store:publish --domain platform --install
```

Repite por ambiente (dev, staging, producción) cambiando
`SAVIA_API_URL`. Para un preview efímero, resuelve la URL desde la
rama sin escribirla a mano:

```bash
bun store:publish --preview-branch chibchombiano26/mi-rama --tenant agency:101 --install
# apiUrl = https://savia-agencies-preview-<slug>.workers.dev
```

La cookie viaja tal cual a la API, que la valida
contra el servicio de auth y exige administración del espacio.
El tenant debe existir en ese ambiente (el preview trae DB aislada).

## Conectores declarativos (`http`)

Un `store.json` puede declarar conectores con esquema JSON propio,
campos secretos y allowlist de hosts:

```json
{
  "connectors": [
    {
      "id": "example-lookup",
      "label": "Example Provider",
      "secretFields": ["apiKey"],
      "configSchema": {
        "type": "object",
        "required": ["baseUrl", "apiKey"],
        "properties": {
          "baseUrl": { "type": "string" },
          "apiKey": { "type": "string" }
        }
      },
      "allowedHosts": ["api.provider.test", "*.provider.test"]
    }
  ],
  "actions": [
    {
      "id": "cotizar",
      "kind": "http",
      "connector": "example-lookup",
      "request": {
        "method": "POST",
        "url": "https://{{connection.baseUrl}}/cotizar",
        "headers": { "Authorization": "Bearer {{connection.apiKey}}" },
        "body": { "placa": "{{input.placa}}" }
      }
    }
  ]
}
```

El administrador configura la conexión en **Mis plugins → Conexiones**
(los secretos viajan cifrados con AES-GCM por tenant y nunca se
exponen en lecturas). Al ejecutar, el host revela los valores en
memoria, interpola URL/cabeceras/cuerpo y devuelve
`{ status, data }` con secretos redactados (por nombre de clave y por
valor exacto). Sin conexión configurada responde 422, salvo acciones
con `connectionOptional: true`.

**Salvaguardas**: solo `https`, sin credenciales en la URL, sin
literales IP ni `localhost`/`.local`/`.internal`/metadatos cloud, sin
puertos no-443, host obligado en `allowedHosts`, sin redirects
(`manual`), timeout de 20 s y respuesta máxima de 1 MB. Riesgo
residual documentado: el reenlace DNS hacia IPs privadas no se puede
resolver dentro del Worker. Los secretos están prohibidos en la query
de la URL (`{{connection.<secreto>}}` en `request.url` se rechaza en la
subida) porque viajan en claro en el `fetch` saliente.

## Cuotas

Por tenant: máximo 10 versiones por plugin y 64 MiB agregados en el
store. Al superarlos la subida responde 409/413: elimina versiones
viejas antes de publicar.

## Colecciones declaradas

`store.json` acepta `collections[]` con el objeto (contrato del
diseñador) y sus campos requeridos:

```json
{
  "collections": [
    {
      "object": {
        "name": "tareas",
        "label": "Tareas",
        "description": "",
        "config": {
          "version": 2,
          "fields": {
            "name": { "type": "Textbox", "label": "Nombre", "required": true }
          },
          "fieldOrder": ["name"]
        }
      },
      "requiredFields": { "name": { "types": ["Textbox"], "required": true } }
    }
  ]
}
```

Al instalar, el host crea la colección mínima si falta, conserva la
compatible (incluidos campos y registros extra) y rechaza la
instalación sin activarla si existe una incompatible. Reinstalar repara
la colección faltante. No hay migraciones ni borrados: desactivar
conserva datos.

When an upgrade introduces a field that is optional on records but needed by the
plugin, Studio checks the proposed schema with that field included. Existing
fields retain their types and labels. Missing mandatory fields, incompatible
types and malformed definitions still block installation. The runtime checks
the installed schema before granting access.

## Migración fuera del release

Los plugins sectoriales salen del release sin cambiar su id: el
manifiesto del store acepta cualquier id válido (`custom.*` queda como
convención para terceros). El catálogo muestra los ZIP subidos al
espacio.

The public workspace includes `store-ports/http-echo`. Run
`bun store:pack store-ports/http-echo` to build a sample ZIP. Upload the ZIP
to a tenant, install it to provision its requirements, then activate it.

Hosted first-party ports and their packaging fixtures are maintained in the
private Savia plugins repository. See the
[hosted release procedure](runbooks/public-repository-operations.md).

## Widgets de Mi Día

`store.json` acepta `widgets[]` (`id`, `collection`, `title`) y la
entrada expone `widgets[id](element, savia, widget)` (con `render`
como respaldo). Mi Día los ofrece al crear widgets y los renderiza en
iframe (320 px) cuando el plugin está activo; desactivarlo restaura el
aviso habitual.

## Asistente

`store.json` puede marcar acciones de lectura con `mcp: { label,
summary }` (solo `simulation` y `http` GET; las escrituras no se
exponen). El worker MCP publica dos herramientas estáticas y de solo
lectura: `savia_store_catalog` (plugins activos y acciones con
etiquetas saneadas y prefijo de origen) y `savia_store_execute`
(verifica la acción contra el catálogo antes de ejecutar con la sesión
delegada). El texto del autor se valida en la subida (sin
instrucciones, sin enlaces, con topes) y se vuelve a sanear al servir.
Ver ADR 0004.

## Referencias

- Contrato + `store.json` + plantillas: `packages/studio-shared/src/plugin-store.ts`.
- API y sandbox: `packages/studio-server/src/plugin-store.ts`.
- Acciones simuladas y settings del store:
  `packages/studio-server/src/extension-actions.ts`.
- Estado por tenant: `packages/studio-server/src/extensions.ts`,
  migraciones `0068_plugin_store.sql` / `0022_plugin_store.sql` y
  `0069_plugin_store_config.sql` / `0023_plugin_store_config.sql`.
- Empaquetador: `scripts/pack-store-plugin.mjs` (`bun store:pack`).
- Example port: `store-ports/http-echo/`.
- UI: `apps/admin/src/features/studio-engine/plugin-store.tsx`,
  `custom-plugin-frame.tsx` y `store-connections.tsx`.
- Widgets: `apps/admin/src/features/my-day-widgets/plugin-widget.tsx`.
- MCP: `apps/mcp/src/extensions/store.ts` and the trusted release registry in
  `apps/mcp/src/extensions/registry.ts`.

## Fuera de alcance (futuro)

- **R2 para entradas grandes** si D1 rechaza filas de ~1 MB en
  producción.

## Automatic deployment of release plugin ZIPs

Preview and production workflows discover every `.zip` file directly inside
`deployment/plugins/`. Required plugins are installed/updated **and
activated** in every existing tenant and data domain, including the implicit
platform domain. Plugins listed under `optional` in
`deployment/plugins/sources.json` are uploaded to every workspace catalog but
never auto-installed: they show up as installable in **Mis plugins** and each
workspace enables them on demand. This folder is the explicit release policy:
placing a ZIP there opts that plugin into deployment across all workspaces,
including workspaces where it was previously disabled or absent. Tenant settings,
connections, secrets, and records are preserved by the existing installation API.
Plugins outside this folder are not managed by this deployment step.

`deployment/plugins/sources.json` optionally lists repository ports to package into
the same folder before deployment. `ports` are required (upload + install and
activate everywhere); `optional` ports are packaged and uploaded only, so workspaces
can install them on demand without receiving them by default. The hosted plugin
revision supplies these ports and their release policy. Add other ready-made ZIPs directly to the folder
(hand-placed ZIPs are always auto-installed), or add port directory names to
`ports` or `optional`. Keep one ZIP per plugin id. Dependencies included
in the folder are installed first; missing dependencies still follow normal
installation validation and fail the deployment when unavailable in a workspace.

The runner uses the existing Cloudflare deployment credentials and environment
D1 database id. It starts an authenticated, temporary Wrangler remote session,
uses the normal ZIP upload and extension installation handlers, and terminates
the session afterward. No workspace account, copied cookie, per-tenant target list,
or public deployment endpoint is required. The session accepts a random one-run
secret and can only upload/install against workspaces discovered in that database.

Version numbers remain immutable: bump the manifest version when changing code
or `store.json`. Repeated deployment of identical content is safe. When comparing
stored configuration, upload applies the current schema defaults to both versions:
an older artifact without a newly introduced optional field (for example
`monitors: []`) remains identical to the same configuration with that default.
Explicit non-default configuration and JavaScript changes still require a new
version. Upload rejects
changed JavaScript or configuration under an existing version, even if its
manifest is unchanged. Release upload errors identify the plugin id, version,
and tenant; publish changed content as a new version. ZIP metadata/timestamps do
not count as content changes.
Newer tenant versions are retained and activated instead of being downgraded.

A failure in any workspace fails the release workflow. Workspaces are updated
sequentially, so the process is not globally atomic; rerun after resolving the
error. Existing store quotas and object compatibility checks apply. Removing a
ZIP from the folder does not uninstall it or delete data. Tenants created after a
deployment receive these plugins at the next deployment.

Plugin installation provisions every declared collection. For existing collections,
new optional fields are added with a versioned schema update; existing fields,
labels, layouts and customizations are preserved. Required and conditionally
required fields are not added automatically because existing records may not
satisfy them. Invalid collection declarations are rejected during ZIP upload.

## Shared private registry

An optional [shared private plugin registry](guides/plugin-registry.md) stores immutable ZIP releases in a dedicated R2 bucket outside environment databases. Tenant administrators can import a pinned release from **Shared catalog** into their local store. Execution, installation state, data and credentials remain local. Exact tenant mappings and server-only read credentials control access; existing uploads are not automatically published.

### Host-managed editor panels

Screen shells negotiate the optional `savia.ui` capability with their parent
before rendering. An older host falls back after two seconds; plugins must keep
an inline editor when `savia.ui` is absent. Use
`await savia.ui.openPanel({ view: "record-editor", title, params: { recordId } })`
from the list, omitting `recordId` to create a record. A saved result refreshes
the list; cancellation preserves its filters, page and scroll.

The host derives a second shell from the owning plugin and selected screen, when
available. The store viewer can open panels without a selected screen. It
passes `savia.ui.panel` through a source-checked, nonce-correlated handshake; the
plugin renders only its editor in that frame. Arbitrary URLs, tenant overrides,
unknown views and nested panels are rejected. Both frames retain the existing
sandbox and authenticated API bridge. Session changes dispose the panel.

Editors report `{ dirty, busy }` with `setPanelState`, use `requestClose` for
Cancel, and call `completePanel({ status: "saved" })` only after a successful
mutation. The host owns discard confirmation, full-viewport framing and focus
transfer; the plugin owns fields, validation and a fixed action footer. The
default drawer is at most 640 px wide on desktop and fills narrow screens.
Set `presentation: "fullscreen"` on the panel request to use the entire viewport.
If an editor fails to load, Tab moves between **Close** and **Retry** in the
drawer. Retrying returns focus to **Close** while the editor reloads.
Configured fields accept input immediately while relationship options load;
saving stays disabled until relationship validation is ready. Closing still
checks for unsaved changes. Relationship collections load concurrently, with
one shared request chain per collection within each editor load. Failed
saves keep the draft in memory. No draft is persisted in browser storage.

The eleven Workbench ports share this editor implementation. Release their ZIPs
alongside the host and shell. Catalog upload alone does not replace an installed
version: update existing installations explicitly, preserving optional plugins
that are uninstalled or disabled. Verify the installed version in each target
workspace before considering the rollout complete.

Shared Workbench styles also enter other ports through package exports. Version
every rebuilt deployment artifact whose bytes change: the tenant catalog rejects
replacing an existing plugin ID and version with different contents. Keep the
release set in `deployment/plugins/sources.json` consistent when shared code or
styles change.

### Prepared editor lifecycle

Ports can additionally export `renderPanel(element, savia)`, synchronously returning
an unmount function. With that export, `savia.ui.preparePanel?.()` prepares one
hidden, inert iframe after the list is ready. It imports code without rendering
the list or running record effects. Each opening receives a fresh `ui.panel`
activation and SDK; closing invokes cleanup and revokes that SDK. Do not use
ambient `fetch` in reusable editors: use the activation-bound `savia` API.

The iframe remains in the same mounted drawer container between openings. Loading
can be cancelled; writes and dirty drafts retain busy/discard protection. Host
messages and responses are checked against the source, session and activation.
Old ports continue using a new frame per opening. Identity changes, navigation
and workspace authorization revocation discard prepared frames. This optimization
does not persist executable code or make an unprepared app start offline.

### Opt-in local records

`localRecords.collection<T>(name)` exposes `list`, `get`, `describe`, `create`,
`update` and `remove`. Reads have the normal collection shapes. Writes return
`{ data, persistence: "local" | "server", mutationId? }`. A local receipt follows
an atomic record/outbox transaction; it is **not** confirmation from the backend.
The existing workspace sync panel reports pending operations, conflicts and errors.

Only record CRUD and object metadata can request this transport. Eligibility,
hydration, schema and authorization belong to the selected workspace, not the
plugin. Remote collections use the network. Legacy `collections` semantics stay
network-confirmed, including business actions and payment writes. A payment reads
a fresh backend version before computing its update. Files, settings, integrations
and bulk operations do not gain offline persistence.

`localRecords.subscribe?.(listener)` reports scoped replica changes so a list can
refresh without remounting the editor or resetting its filters. Call its returned
unsubscribe function when unmounting. See [local-first collections](local-first-collections.md)
for preparation, authorization and conflict behavior.

## Tenant-configured field lookups

Store screens can opt compatible text fields into tenant customization with
`lookupFields: ["customer", "owner"]` in their `store.json` screen declaration.
The installed, enabled version controls which fields are offered in **Screens →
Configure → Connected fields**. Workbench fields opt in with `lookup: true`.
Custom renderers can read the same metadata through `collection.describe()`;
declaring a field does not automatically change a custom renderer.

A tenant administrator chooses a readable/listable collection, display field,
one to five search fields, and an optional equality filter. The configuration
lives in the source object's existing versioned schema as
`fields.<field>.config.pluginLookup`. Saving uses the schema authorization,
validation, version-conflict and audit path. It does not store provider
credentials in the plugin. Connected collections use their normal adapter and
its capabilities; unsupported searches remain explicit errors.

The lookup records a label snapshot in the original text field and the selected
record ID in a separate optional text field. This is a logical reference, not a
database foreign key or an automatic synchronization of customer names. Writes do
not enforce target existence; consumers must resolve stored IDs through the normal
target collection API and its ACL, never treat an ID as authorization. Legacy
text is preserved and never matched automatically. Changing the source collection
allocates a new ID field, retaining previous references without interpreting them
against a different collection. Disabling a lookup retains the fields and data.

The picker searches in bounded pages rather than loading the entire collection.
It uses the normal ACL-filtered collection API, including field and row access,
and the existing local transport when supported. Connected sources still need
their server connection. The plugin never acquires permissions beyond the signed-in
user. A missing/inaccessible selection keeps its existing text snapshot; users
can explicitly replace or clear it. Editing search text alone does not overwrite
a saved selection. Selecting a result saves its ID and text together in the
normal record mutation (and local outbox when supported).

Plugin screens, hosted forms, and the plugin catalog reuse Savia’s branded loading
indicator within their content area. Failed frame startup retains its retry action.

For scaffolding, shared SDK/UI packages, automated local rebuilds, and test doubles,
see [Plugin development](guides/plugin-development.md).

## Read-only MCP actions

A plugin may declare an MCP action that reuses an OAuth-enabled source from
**Sources and collections**, without receiving its tokens:

```json
{
  "id": "search",
  "kind": "mcp",
  "sourceId": "inventory",
  "tool": "list_records",
  "mapping": {
    "arguments": {},
    "itemsPointer": "/data",
    "idField": ":id",
    "pagination": { "limitArgument": "limit", "offsetArgument": "offset" }
  },
  "inputArguments": ["q", "status", "category"]
}
```

The source and tool are fixed by the installed declaration. Runtime input accepts
only the declared scalar arguments or flat arrays of up to 20 scalar values,
plus bounded `page` and `perPage`. Each string is limited to 1,000 characters;
objects, nested arrays and undeclared arguments are rejected. The host
resolves the source for the authenticated principal in the current tenant and
uses the source's encrypted OAuth grant and read-tool policy. Another user's
source cannot be borrowed, even within the same tenant. A missing or expired
connection requires authorization through the source manager. An unavailable MCP
host returns an explicit error instead of simulated results.

MCP action runs retain argument names and a result count for operational history,
not full search-result datasets. The API response still returns the requested
records to the plugin. This action kind does not expose arbitrary MCP calls,
remote mutations, endpoints, credentials, or automatic assistant tools.

## Declarative record monitors

An installed plugin may declare at most ten `monitors` in `store.json`. Each
monitor refers to a declared collection and a fixed read-only MCP action, plus
the record fields used for lookup, source matching, updates, display and optional
pausing. The host validates those references against sanitized collection
metadata before accepting the package. Its bounded scheduler owns claims,
retries, record updates and notifications; the plugin package contains no
executable scheduled code.

Set both `deadlineChangedTitle` and `deadlineChangedBody` to notify when a
known deadline changes to another valid date. The templates can use
`{previous}` and `{current}` for the two dates. A change starts a new reminder
cycle and can notify even when the new date is outside the reminder window.

The interval defaults to 60 minutes and can be set from 15 to 1440 minutes.
Reminder thresholds default to 168, 72 and 24 hours, and templates accept only
the literal placeholders `{name}`, `{previous}`, `{current}`, `{deadline}` and
`{hours}`. A monitor's MCP source is resolved for the immutable creator of the
record, so a tenant member's OAuth grant cannot be reused for another creator.
The monitor integration tests use an independent fixture package to exercise this
contract.

## PDF analysis from installed plugins

Installed Store plugins can submit a user-selected PDF or import a public PDF from a declared HTTPS source for analysis in their
current Studio workspace. This capability accepts only a collection declared by
the enabled plugin and preserves the actor's normal record and attachment access
checks. The file is stored as a record attachment before analysis; an existing
attachment can be retried without uploading another copy. Requests and decoded
files are bounded, and the host validates the PDF signature.

Analysis uses the workspace's configured AI key and summary/chat model entirely
on the server. The model receives the PDF through the provider's default native
PDF or OCR processing (which may have per-page charges), with instructions to treat document content as untrusted data and to avoid
invented page references or conclusions from an unreadable file. The caller saves
the returned report using its declared backend collection. Provider errors return
a safe code and the owned stored file ID for retry; no credentials or upstream
response bodies cross the sandbox bridge. Analysis requests have a 90-second bridge
time budget; the provider call has a 60-second deadline. The iframe's sandbox and
network restrictions remain unchanged.

Stored attachment links preserve the actual public origin. HTTP is accepted only
for the same loopback development origin; external navigation otherwise requires
HTTPS. This keeps local Vite downloads working without changing production rules.

Remote PDF imports require `documentDownloads.allowedHosts` in the installed
`store.json`, for example `{ "documentDownloads": { "allowedHosts": ["documents.example.com"] } }`.
The server reads this policy from the installed package, never from the request.
Every initial URL and redirect must match a declared host and resolve to public
addresses; HTTPS, response size, PDF signature, and a total download deadline
remain enforced. Plugins must declare trusted document providers, not arbitrary
user-controlled hosts. No credentials or browser cookies are sent to document
sources. Undeclared hosts fail closed. This capability is generic; industry-specific
source selection belongs to the optional plugin. Downloading additionally checks
record read access before network calls; attachment write access is checked before
saving or invoking AI. CAPTCHA/access challenges return a distinct error without
saving the response or calling AI.

OpenRouter [documents its native/OCR default and the deprecated `pdf-text` alias](https://openrouter.ai/docs/guides/overview/multimodal/pdfs). The host leaves engine selection to that default instead of forcing the legacy text-only path.

## Named screens

A plugin can give several views of one collection distinct URLs. In `store.json`,
declare a unique ID and relative path for each view.

```json
{
  "format": "savia.store",
  "formatVersion": 1,
  "screens": [
    {
      "id": "overview",
      "path": "overview",
      "label": "Overview",
      "object": "invoices"
    },
    {
      "id": "overdue",
      "path": "reports/overdue",
      "label": "Overdue",
      "object": "invoices"
    }
  ]
}
```

Open the second view at `/studio/plugins/custom.billing/reports/overdue?tenantId=14`
for plugin `custom.billing`. The shell resolves the path against the enabled
version and passes the declared ID, path and optional object to the renderer.
If sign-in is required, Studio preserves the named screen path and tenant ID
through the callback. It drops unrelated query parameters and checks access
when the screen opens.

Use the ID in navigation sections. Sidebar preferences namespace it as
`page:14:plugin:custom.billing:overdue`. Existing object and view links still work.

Hiding a collection's default page leaves its authorized named screens available.
Set `hidden: true` on a named screen to omit its menu entry. Hiding an entry
does not revoke access. Policy-scoped sessions need read grants for both the
collection and its page. Screens without an object are excluded from those
sessions. Shared-only navigation omits plugin routes.

A named screen with `nativeView: "calendar"` uses Savia's calendar. Its
`object` supplies workspace events. Each record needs a JSON string in
`payload` with valid `start` and `end` timestamps. Optional `title` and
`timeZone` fields describe the event. The plugin's panel renderer handles
`calendar-event` (with a record ID for edits) and `calendar-connection`.
The host refreshes events after a successful save.

## Sidebar sections and submenus (`navigation`)

An installed plugin can optionally declare `navigation.sections` in `store.json` to group its screens into collapsible sidebar sections and nested submenus:

```json
{
  "navigation": {
    "sections": [
      {
        "id": "billing",
        "label": "Facturación",
        "labels": { "en": "Billing", "pt": "Faturamento" },
        "order": 20,
        "screens": ["billing_invoices"],
        "submenus": [
          {
            "id": "reconciliation",
            "label": "Conciliaciones",
            "labels": { "en": "Reconciliation" },
            "screens": ["billing_payments", "billing_reconciliation_reports"]
          }
        ]
      }
    ]
  }
}
```

- **Contract limits:** Section IDs match `^[a-z0-9_-]{1,32}$`, section labels (and `labels.{es,en,pt}`) are up to 40 characters, submenu IDs match `^[a-z0-9_-]{1,48}$`, submenu labels are up to 60 characters, and each section must declare at least one screen or submenu. Sections sharing an `id` across enabled plugins merge their submenus in `order` sequence.
- **Permission filtering:** `GET /api/objects` filters all declared screens, submenus, and sections strictly to the current user's visible authorized screens, omitting empty submenus and empty sections.
- **Older installations:** The collection catalog remains available in D1 and PostgreSQL when the database schema does not yet have the Store tables or the configuration column used for plugin navigation.
- **Automatic multi-collection fallback:** If an enabled plugin omits `navigation` (or leaves two or more visible screens unassigned) and exposes at least two visible collections/screens, the server automatically groups those remaining screens into a collapsible submenu under **Work** using the plugin's localized manifest label. The generated submenu ID uses the full manifest ID so it stays distinct and stable as plugins are enabled or disabled.

## Bulk deactivation and tenant removal

Workspace administrators can select multiple plugins—or use **Select all** / **Delete all**—in **Manage screens → Packages and extensions → Mis plugins**:

- **Disable selected (`POST /api/plugin-store/bulk` with `action: "disable"`):** Deactivates active selections in dependency order (dependents before their dependencies). Disabled Store plugins hide their owned collections from `/api/objects`, `pluginNavigation`, and the sidebar (pruning any now-empty sections and submenus) while preserving tenant data if re-enabled later.
- **Delete from workspace (`POST /api/plugin-store/bulk` with `action: "delete"`):** Automatically deactivates selected plugins if needed, removes all workspace versions and installations in dependency order, deletes collections owned exclusively by the deleted plugins from `studio_objects`, and removes their screens, submenus, and empty preset sections from the sidebar. Collections also claimed by another remaining plugin or active solution are preserved.
- **Shared R2 catalog preservation:** Bulk tenant deletion leaves packages in the shared R2 registry intact by default so workspaces can cleanly re-import them later; deleting from R2 requires explicit opt-in in the confirmation dialog (`deleteFromRegistry: true`). Single-plugin `DELETE /api/plugin-store/:id` also removes exclusively owned collections when the last workspace version is deleted.

Single and bulk deletion commit workspace artifacts, installations, and collection cleanup in one database transaction. If collection cleanup fails, workspace versions and data are preserved for a retry. Shared registry deletion is a separate operation.

A collection provisioned by a plugin survives as long as another workspace version or solution still claims it. Deleting the last plugin that claims it can remove the collection even if the original plugin was deleted earlier. User-created collections remain in the workspace. If another deletion changes the inventory during cleanup, reload and retry.

If you recreate a collection with the same name while a plugin deletion is in progress, the deletion stops before changing the workspace. You can retry to remove the plugin and keep the new collection.

Deletion also checks for relationships from surviving collections at commit time. If a new relationship blocks removal, remove that relationship or include its source plugin in the same operation when appropriate.

Bulk disable and delete also recheck enabled extensions and solutions before committing. An extension without a workspace Store artifact stays installed during bulk deletion, so it can still block deletion of a required plugin.

If someone uploads an additional release during an all-versions deletion or replaces a selected release while deletion is pending, Savia keeps the current workspace artifacts. Reload the plugin list to review the current versions before retrying.

Bulk actions accept up to 200 plugins. In larger workspaces, filter the inventory or select up to 200 plugins manually. **Delete all** appears only at the end of the unfiltered inventory with no selection. Select all and delete all are available when their full selection fits in one request.

Choose **Updates** to see installed plugins with a newer package. **Update**
installs the latest version of an active plugin. **Update and enable** makes
the activation of an inactive plugin explicit. When the final update completes,
choose **View all plugins** to return to the inventory.

## Tenant MCP server presets

The [tenant server editor](remote-mcp.md) groups operations by the installed
plugin ID. Enabling a plugin makes its authorized tools available for explicit
selection. It never publishes a URL or grants tools to existing clients.
Personal workspace plugins use host-defined OAuth tools. For other plugins,
visible screens bound to published collections contribute versioned record
operations alongside declared tools. The generated preset selects reads.
Writes require individual selection and a matching caller grant.

When a plugin has no callable operations, managers can inspect its installed
version and visible named screen paths. A valid package without `store.json`
returns its version with an empty screen list. This read exposes no configuration or
credentials. To run custom business logic from a chat, declare supported
actions and an MCP preset. Hidden screens and unpublished collections do
not create record tools. Changing the installed version invalidates previous
version-specific selections.

The [signed-in agent catalog](guides/agent-control.md) also uses these
declarations on the general MCP endpoint and in Chrome WebMCP. An enabled
record-read action can appear directly on its authorized collection screen.
For a visible screen with an `object`, a signed-in agent can also filter by
plugin ID to find the host's authorized collection operations. This includes
named screens bound to an object and works without a custom MCP declaration.
The current installation, version, collection permissions, field restrictions
and page access are checked again when the agent runs the operation.
A hidden screen or an unbound page contributes no collection operations.
Custom plugin logic still needs an explicit tool declaration. Test with the
installed version and the intended user's role. Publishing a curated server
remains a separate, explicit choice.

A plugin can declare named server presets in `store.json` through
`mcpServers`. Each tool refers to a local action and declares its input schema
and whether it writes. Give each tool an optional `title` for the editor and
MCP clients. Use a short action phrase that identifies the resource, up to
63 characters on one line. Plain text is required. Savia checks the title
with the same assistant text rules used for descriptions. If omitted, a
valid action-level `mcp.label` can supply the display name. The technical
`name` remains the dispatch identifier within the preset. Changing the title
does not grant access to an operation or change the plugin version checks.

An example for an existing `tasks` collection follows.

```json
{
  "format": "savia.store",
  "formatVersion": 1,
  "screens": [{ "object": "tasks" }],
  "actions": [{
    "id": "task-status",
    "kind": "record-read",
    "object": "tasks",
    "fields": ["status"],
    "mcp": { "label": "Task status", "summary": "Read a task status." }
  }],
  "mcpServers": [{
    "id": "operations",
    "label": "Task operations",
    "description": "Read task information.",
    "tools": [{
      "name": "task_status",
      "title": "Check a task’s status",
      "actionId": "task-status",
      "description": "Read a task by its ID.",
      "write": false,
      "inputSchema": {
        "type": "object",
        "properties": { "recordId": { "type": "string" } },
        "required": ["recordId"]
      }
    }]
  }]
}
```

Presets support `record-read`, `simulation`, `mcp`, `savia-request` and `http` actions. A record
read accepts only a required string `recordId` and is filtered by the caller's
collection and field permissions. HTTP tools require an action with
`connectionOptional: true` and no `connectionId`. Connection credentials
cannot be selected through an MCP preset. HTTP methods other than GET and HEAD
and Savia Request actions require `write: true`. Savia Request actions must
allow execution without a connection ID. MCP source actions use only the
caller's authorized source and declared search fields, plus pagination.
Other supported actions require `write: false`. Normal Savia authorization
applies to execution.

Tool input schemas support object properties of type `string`, `number`,
`integer`, `boolean`, and arrays of those scalar types. Scalar properties
may declare an `enum`. Extra properties are rejected. Strings are limited to
1,000 characters and arrays to 100 items during execution. The supported
TypeScript definitions are exported by `@savia/plugin-sdk`.

Existing actions marked with `mcp` remain available as a separate read-only
preset when executable without a connection. Server presets are loaded from
the tenant's enabled, installed plugin version. Updating the installed version
requires the server's authorization to be reviewed again.

### Optional public template

For a visitor-facing tool, declare a `simulation` action with fixed output or
template placeholders, then add `public: true` and `write: false` to its entry
in `mcpServers[].tools`. The host validates the arguments and renders the
template in memory. This path cannot call a connector, read tenant records
or create an action receipt. A second, authenticated operation can use
`record-read` for a field projection. The package cannot choose its tenant,
server URL, credentials or audience.

[Example Tasks](../packages/plugin-example-tasks/store.json) contains both
presets. Build it with `bun store:pack packages/plugin-example-tasks`, upload
and install the ZIP in a commercial tenant, then select each preset on its
own [tenant server](remote-mcp.md#tenant-servers). Public templates and
authenticated calls have separate operation IDs. A server using OAuth may
include a visitor tool while still requiring sign-in for every call.
An anonymous server rejects all authenticated operation IDs, even if a
caller tries to submit those IDs directly.
