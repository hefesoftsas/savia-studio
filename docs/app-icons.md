# Application icons

Savia's four-leaf mark lives in `assets/brand/savia-mark.svg`. Run
`pnpm favicons:generate` to render the icons and splash artwork with Sharp.
The web manifest is maintained separately.

## Android installation and launch

Open `/install` on the intended Savia origin to install before signing in.
The page uses the workspace's existing browser install prompt and falls back
to platform instructions. It does not load private services or change an
existing offline worker. Launching the installed app opens the usual home URL
and requires the same authentication as opening Savia in the browser.

Android draws the first screen from `apps/admin/public/site.webmanifest`
before Savia can render HTML. Both the 192 px and 512 px install icons have
an opaque white background matching the manifest's `background_color`.
Transparent padding can become a black tile when Android masks the splash
icon. Keep the same native launch background in both color schemes.

- The `maskable` variants keep all four leaf tips within the central circle
  whose diameter is 80% of the image width. The launcher supplies the shape.
- The `any` variants give the leaves more room to fill the canvas on platforms
  that display the icon without a mask.
- The browser favicon, Apple touch icon, shortcut and in-app artwork retain
  their independent transparent assets.

Vite inlines the shared loading styles and markup into the Admin HTML.
The web splash uses a transparent vector mark, centered independently of the
caption. It uses lighter lower leaves when the page switches to its dark theme.
The loading bar respects reduced motion. See [authentication loading](guides/authentication-loading.md).

## Updating the artwork

Give changed artwork new versioned URLs. The gateway can cache those files
for a year. Keep earlier files in `public/` for installed versions. Preserve
the manifest URL, `id`, start URL, scope and shortcuts.

Run `pnpm --filter @savia/admin exec vitest run build/pwa-launch.test.ts` to
verify opacity, safe areas and first paint. For device QA, install the Preview
URL from Chrome on Android, close the app and launch it from the home screen.
Check that the leaves appear directly on white and stay centered when the
loading caption appears. An existing WebAPK can keep its old icon until
[Chrome refreshes the manifest](https://web.dev/articles/manifest-updates).
Use a fresh Preview installation for immediate comparison and preserve any
pending offline work on the existing installation.
