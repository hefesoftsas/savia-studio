# Personal workspace visual captures

The visual capture harness renders the real Admin React routes with local,
synthetic API fixtures. It captures desktop and mobile views for My Day, My
Pages, Office, Recordings (audio files and sessions), Bookings management, and an
individual public booking link with a selected appointment date and time. The
public booking capture stops on availability. It does not submit a reservation.
It does not write to Savia APIs or contact external services. Requests outside
the selected localhost Admin origin are blocked in the browser.

The standard run produces 14 captures across seven scenarios. Certification
adds a dark tablet to each scenario for 21 captures. The Spanish Office
screen includes the new document controls and two synthetic saved files.
It checks the workspace before opening an editor. No document is created.
An isolated production build supplies exactly one release manifest per
module to the offline harness. Development runs use the local catalog.

## Run

Serve the Admin app on loopback in one terminal. This can be Vite dev or a
locally served production build.

```sh
pnpm --filter @savia/admin dev --host 127.0.0.1
```

In a second terminal, capture the routes.

```sh
node scripts/personal-visual/capture.mjs
```

The default Admin origin is `http://127.0.0.1:5173`. Set
`PERSONAL_VISUAL_BASE_URL` to another localhost Admin port when needed. The
harness rejects non-local hosts. Set `PERSONAL_VISUAL_OUTPUT_DIR` to choose
where screenshots and `manifest.json` are written; the default is
`artifacts/personal-visual/`.

For example, a mounted NAS destination can be supplied by the caller without
changing the harness:

```sh
PERSONAL_VISUAL_OUTPUT_DIR=/mounted/reports/savia/personal-visual \
  node scripts/personal-visual/capture.mjs
```

The harness does not mount, discover, or access a NAS. A scheduled NAS runner
can mount its approved output directory and call the same command.

## Fixture and output model

Each isolated context starts with only essential cookies enabled and the
install banner already dismissed. The test waits for fonts and audio
metadata before capture.

The script fulfills authentication and screen API reads in Playwright with
synthetic data, then captures the running Admin SPA. It blocks and reports
external HTTP requests and intercepts websocket requests before they reach a
server. It fails if expected fixture content is missing, a page has horizontal
overflow, a request returns an error, or an uncaught app error appears. Fixtures
include a pair of calendar events, saved pages, recording files and a session,
and a booking reservation. The browser clock is fixed at 2026-12-10 15:00 UTC.
The isolated page reports itself online so the app uses live-read UI paths in
offline Docker runners. API traffic remains intercepted and unmatched API
paths fail the capture. Fixtures, including a playable silent WAV file, are
defined in `scripts/personal-visual/capture.mjs` and are not persisted. Every
screenshot is full-page. The manifest records route,
viewport, page headings, horizontal overflow, console errors, output path, and
capture time.

Review the generated images before adopting a baseline. They
can vary when fonts, browser versions, or the fixture clock change. Keep
reported output directories outside source control unless the team chooses a
specific review artifact to check in.

## Limits

- A local Admin server must already be running and use the same origin as the
  selected base URL.
- Playwright and a compatible Chromium browser must be available in the
  checkout. The harness uses the workspace Playwright package when installed.
- Synthetic responses cover the initial read states and do not certify live
  provider authentication, audio decoding, calendar authorization, or writes.
- Bookings uses the platform tenant picker route with tenant `42`; it does not
  publish or contact a real booking page.
- Individual bookings are represented by the public appointment date/time
  selection flow. There is no separate Admin route named “1:1” in the workspace
  module catalog; the capture covers the public individual booking experience.
