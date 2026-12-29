# Workspace layout

## Using Savia on a phone

The workspace keeps four labeled actions at the bottom of the screen. The
content scrolls above them. Consent and installation prompts have their own
space so they leave both navigation and the end of the form reachable.

| Action        | What it does                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Menu**      | Opens the workspace menu. Search for a screen, expand a section, or open your account. The menu closes after you choose a destination. |
| **My day**    | Returns to your agenda and tasks. If the workspace has disabled My day, this position opens **Account**.                               |
| **Alerts**    | Opens the full inbox. The badge counts unread notifications. Use **Unread** or **Pending** to find items that need attention.          |
| **Assistant** | Opens the current conversation. On a touch phone, Enter starts a new line. Tap the send button to submit.                              |

The top bar shows the current location or workspace identity, available history
controls and the screen guide. Use the back arrow to return to the previous
screen. The arrows follow browser history within the app, skipping consecutive
identical URLs. When a plugin replaces its current tab in history, Back skips
the replaced tab and Forward restores the latest one. Opening a new screen
after going back clears the forward path.

In a long navigation path, choose **Previous pages** for the list of parent pages.
Opening the menu on a phone leaves the saved desktop sidebar preference intact.
While searching the menu, tap **Clear** to see all sections and keep typing.
When the keyboard leaves little room, scroll past the search results to reach
your account. The close button stays at the top.

Look for **Workspace history** in the menu to review activity if you have
access. If you open a link for the wrong workspace, **Open my workspace**
shows the address it will open. When no address is available, use the link
provided by your organization.

The platform console keeps its administrative navigation. Flows has its own
menu and a link back to Savia. A plugin can hide the general assistant launcher
when its screen provides a dedicated assistant.

## Tablets and desktop windows

Windows from 768 through 1199 CSS pixels wide use a narrow strip of labeled
shortcuts. Touch-primary devices keep it through 1366 pixels, including in
landscape. A short phone in landscape keeps the phone controls. Resizing a
desktop window changes the layout without reloading the screen.

Use **Menu** for the full list or search. The shortcuts follow the order of
your personal screens in that list and respect your permissions and hidden
items. **Account** stays at the bottom. The platform console uses its own
menu. In a wider desktop window the sidebar returns with its previous width
and open or collapsed state. Opening a drawer leaves those settings intact.

On tablets and desktops, **Notifications** and **Assistant** are in the top
bar. They leave the bottom of forms and lists clear. Press **Tab** at the
start of a page, then **Enter** on **Skip to content** to bypass the menu.
**Ctrl+B** or **Cmd+B** toggles navigation. **Escape** closes the drawer
and returns focus to the control that opened it.

Pages also respond to the space inside the workspace. Studio shows records
as a list on phones and in panels up to 640 pixels wide. Larger panels use a
table. The toolbar keeps text labels through 1088 pixels of panel width.
Narrowing a panel or opening a sidebar preserves the view and sort order.
In the table, the header checkbox selects the current page and shows a dash
when only some rows are selected. Selections on other pages stay intact.

Reservations group labeled fields into one to four columns according to the
available space. The full table appears when its panel reaches 72 rem.
The user directory groups the name, status, email, access and verification
for each person when the list is narrower than 64 rem. The available actions
stay beside that person's details.

## Common tasks

- In **My day**, choose **Agenda** or **Tasks**. In the agenda, switch between
  day, week and month or tap a date to open that day. The default agenda and
  quick task can share a row. Week and month take the full width. **Refresh**
  updates the dashboard, calendar and mail. **Connect a calendar** opens
  personal connections if you need a calendar to create a task.
  **Add to my day** opens the item picker. Choose **Personal → Mail inbox**
  for connected mail, or **Collection** for a summary of workspace records.
  Existing items stay in place.
- In **Manage calendars**, tap the name to show or hide a calendar. To remove
  an imported copy or subscription from My day, choose **Remove**, check the
  calendar name, then confirm with **Remove calendar**. This leaves the
  original calendar unchanged.
- In **Pages**, use the labeled actions to create a page or folder, save a
  link or open the additional options. Use the workspace menu to find a page.
  Embedded collections show a card for each record, with the saved field
  names and order. Tap a record title to open it in Studio or **Record page**
  to open its linked page. Pipeline groups appear one below the other.
  In a public document, each subpage link occupies its own row and long
  titles wrap to fit the screen.
- Public forms use the phone's picker for choices. After you choose an
  answer, the full label wraps so you can review it before submitting.
  While the quote form looks up a license plate, you can keep editing the
  other fields. The lookup preserves your edits. Choose a suggested city to
  see the city name and department alongside the code sent with the form.
  A shared quote shows the price beside the status of each proposal.
- In **Recordings**, choose an audio file or a recorded session before working
  with its transcript.
- In **Office suite**, tap **New document** to choose a file type and storage
  location. Closing this section preserves the draft while you search
  saved documents. Tap a file name to open it or **Share document** to
  change who can view or edit it.
- In **Assistant**, table results repeat the field names for each row.
  Each bar shows the full label and its value. A list below each line
  chart shows the exact values in order. If you have more than one workspace,
  choose **Active workspace** before starting a conversation. In a short
  panel the assistant keeps the message and send button together and hides
  the idle sync status. Pending changes and sync errors remain visible.
- In **Account**, use **Profile** to change a photo, **Security** to change
  your password and **Verification** to check two-step verification.
- In **Integrations** and **Keys and services**, use the section selector
  to change services. The URL keeps the selected section and workspace,
  including when opened from a shared link.
- In **Studio**, tap a record title to open it. Cards use a visible text
  field or the record number as their title. Relationships, choices, rich
  text and other formatted fields keep their table values and labels, even
  in the first column. Expand **More fields** for the remaining values and
  **Actions** for permitted operations. Use the
  **Sort records** control to change the field or direction. Selecting a
  record keeps the available actions within reach as you scroll. Choose a
  saved view from **My views** or tap **All records** to reset your search.
  In **Configure view**, tap the arrows to move a field up or down and the
  switch to show or hide it. Clear the column search before reordering.
  Screen administration keeps the visibility switch beside an actions menu.
- **Users**, effective permissions, booking reservations and assistant
  configuration show labeled fields on small screens. Use the arrows below a
  list to move between pages.
  In lists with a known page count, enter a valid page number to jump directly.
  The Users, Studio and plugin Workbench lists return to the first result on
  the new page.
  When creating a user, **Initial access** shows the assigned workspace or
  lets platform administrators choose one. Use **Primary role** for the
  person's standard access. Add other roles only if they need more permissions.
  Platform administrators can select **Assigned workspace** on a profile to
  change the workspace or role. Select **Transfer user** to apply that choice.
  If other profile edits are pending, **Save profile changes** saves them
  separately.
- **Flows** uses its own collapsible menu below 1200 pixels and on
  touch-primary devices up to 1366 pixels wide. Lists switch to labeled
  records below 960 pixels. The editor can open settings over the canvas
  when space is limited. Search and workflow actions precede the list.
  Open the catalog or execution filters when needed. Execution details appear in
  labeled cards. If you can switch organizations, use the selector above
  the editor. The workflow editor retains its canvas gestures.

## Layout and accessibility

The phone layout applies below 768 CSS pixels. A short, touch-primary landscape
viewport up to 1023 pixels wide and 500 high also keeps the compact navigation.
The interface respects safe areas, the dynamic viewport and reduced motion.
Shared controls use 44-pixel minimum touch targets and readable text fields.
Optional select fields have a separate **Clear selection** button. Clearing
the value returns focus to the field. Required and read-only choices keep
their value. On browsers where the software keyboard overlays the page,
dialogs and side panels follow the visible area while preserving pinch zoom.
Keep visible text for actions that need explanation. For compact calendar
grids, use the entire day cell as one target with an accessible date.

Use the shared button, form and dialog components to inherit these behaviors.
Keep an accessible name on icon controls, reserve room for dismissal, and let
long translated labels wrap. A phone dialog can scroll independently of the
workspace. Check a long name, a long email address, an error and a busy state
before releasing a new screen.

## Packaging and verification

Personal screens load independently versioned bundles. Installed Store plugins
also run in isolated frames. See [plugin delivery](../plugin-store.md) for
the difference between host styles and changes that require a new package.

Run `node scripts/certify-personal.mjs <new-output-directory>` to build and
exercise the personal screens locally with synthetic data. The browser probes
check keyboard and touch interactions, computed accessible names, horizontal
overflow, dark mode and module isolation. They also check tablet shortcuts,
drawer focus and returning to a wider window. Run `bun run test:visual:requests`
for the Requests toolbar and menus in Chromium and WebKit. For the Studio
cards, use the synthetic fixture at
`/src/features/studio-engine/test/fixtures/mobile-studio-preview.html` on the
admin development server.

Before a mobile release, also use physical iOS and Android devices to check
the on-screen keyboard, safe areas, rotation, camera and file pickers, and
installed app mode.
