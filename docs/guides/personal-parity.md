# Personal screen parity

The original routes are in `apps/admin/src/app.tsx` at `bc98d59c^`. The release
descriptors and entry points are in `apps/admin/workspace-modules`. Compare
`git show bc98d59c^:apps/admin/src/app.tsx` with each module's `entry.ts` and
`module.json`. The authenticated host still applies workspace and resource
checks before loading a release. The guest appointment route remains public.

| Original capability                                 | Current module and export                                                      | Isolated browser check                                                                   | Additional evidence                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| My Day at `/my-day`                                 | `custom.personal-my-day` exposes `MyDayPage`                                   | Read two agenda events and open Add to my day with Enter                                 | Widget tests and a changed layout restored from backup                            |
| Pages at `/pages/:pageId?` and `/save-link`         | `custom.personal-pages` exposes `PagesPage`, `SaveLinkPage` and `PagesSidebar` | Read folder contents and open the page menu                                              | Module export tests, page editor tests and restoration of file metadata and bytes |
| Recordings at `/companion-recordings`               | `custom.personal-companion-recordings` exposes `CompanionRecordingsPage`       | Load WAV metadata and notes, open a transcript and switch tabs both ways                 | Object metadata, ownership and audio bytes survive reinstall and restore          |
| My Bookings at `/bookings`                          | `custom.personal-bookings` exposes `BookingRoute`                              | Read a tenant reservation and open Availability                                          | Confirmed and cancelled reservations survive reinstall and restore                |
| Individual appointment at `/public/bookings/:token` | Existing public booking route associated with Bookings                         | Select an available time and advance to customer details without loading private modules | Create, reschedule, cancel and race two submissions through the in-process API    |

The browser uses a synthetic authenticated session with one screen enabled at a
time. It checks the production host's requests for the matching release, and
checks that the guest route loads no private screen assets. Separate tests
exercise writes and isolated storage. Browser screenshots alone cannot verify
live calendar providers, external notifications, physical microphone capture
or sharing with a second real user.

## Recovery coverage

If the Office API helper fails to import, the host tries one alternate URL
for the same helper. If Office still fails to open, Retry reloads the current
route to clear the browser's failed module imports and repeat access checks.
Workspace availability failures keep their separate options retry.

`apps/api/test/personal-plugin-lifecycle.test.ts` seeds migrated test storage.
A database trigger rejects each attempted upgrade. The previous enabled
release and all saved data must remain intact. The test then upgrades,
disables, uninstalls, uploads and reinstalls each plugin. A separate destructive
step on those synthetic fixtures restores database rows and object contents
from an in-memory snapshot. This exercises data recovery within the fixture.
It does not change an installed instance or validate an external backup service.

`apps/admin/test/public-booking-live-flow.test.tsx` applies migrations and routes
public browser requests to an in-process API. It checks distinct business and
display time zones and requires one success and one conflict for a contested
appointment. The API booking suite covers private agenda conflicts and reuse
after cancellation.

## Dependency boundaries

Pages and My Day share catalog loaders and metadata in `features/workspace-catalog`.
The calendar day helper lives in `lib/calendar-date.ts`. Loading skeletons use
a small translation catalog, and canonical JSON sorting has a dedicated entry
point. This keeps unrelated schema validators and icon registries out of the
screen bundles. Existing imports of the public utilities remain supported.
The [local certification](personal-certification.md) checks both the source
graph of each package and actual requests made by the browser.
