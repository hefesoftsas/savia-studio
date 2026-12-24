/**
 * Installed ZIPs bring their own CSS into an isolated document. Keep useful
 * native defaults in that document, including the offline copy. Only the
 * original Savia Workbench has a known table and editor structure.
 */
export const pluginFrameMobileCss = `
@media (max-width: 767px), (pointer: coarse) {
  #root :where(input:not([type]), input:is([type="text"], [type="email"],
    [type="number"], [type="tel"], [type="search"], [type="password"],
    [type="date"], [type="datetime-local"], [type="time"], [type="url"]),
    textarea, select):where(:not([hidden], [aria-hidden="true"], .sr-only, .monaco-editor *, .cm-editor *)) {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    min-height: 44px;
    font-size: max(16px, 1rem);
    scroll-margin-block: 1rem;
  }
  /* A disclosure can determine its own parent's intrinsic width. A
     percentage minimum would collapse compact icon menus below 44px. */
  #root :where(details > summary:not([hidden], .sr-only)) {
    box-sizing: border-box;
    min-height: 44px;
    min-width: 44px;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
    touch-action: manipulation;
  }
  #root :where(button:not([role="switch"], [role="radio"], [role="checkbox"]),
    input[type="submit"], input[type="button"]):where(:not([hidden], .sr-only)) {
    box-sizing: border-box;
    min-height: 44px;
    /* Keep seven-column calendars within their cells on small phones. */
    min-width: min(44px, 100%);
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
    touch-action: manipulation;
  }
  /* The standalone help link in BI panels is a separate action. Keep links
     inside paragraphs and other prose in the normal text flow. */
  #root :where(.bi-root > a[href]:not([hidden], .sr-only)) {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-height: 44px;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  #root select:not([multiple], [size], [hidden], [aria-hidden="true"], .sr-only) {
    height: max(2.75rem, 44px);
    /* WebKit can add the full option width to the frame's scroll area. */
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
/* Newer Workbench releases measure the records pane themselves. Only
   adapt legacy tables with explicit per-field labels in the installed ZIP. */
#root .iw-workbench:not([data-density]) .iw-table-scroll:has(td[data-label]) {
  min-width: 0;
  container: installed-records / inline-size;
}
@container installed-records (width < 64rem) {
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) :is(table, tbody) {
    display: block;
    min-width: 0;
    width: 100%;
    white-space: normal;
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    border-bottom: 1px solid var(--iw-line);
    padding: .875rem;
    gap: .625rem;
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) td {
    display: block;
    overflow-wrap: anywhere;
    border: 0;
  }
  #root .iw-workbench .iw-table-scroll td[data-label] {
    min-width: 0;
    white-space: normal;
    padding: 0;
    font-size: .9375rem;
  }
  #root .iw-workbench .iw-table-scroll td[data-label]:not(:first-child)::before {
    content: attr(data-label);
    display: block;
    color: var(--iw-muted);
    margin-bottom: .2rem;
    font-size: .8125rem;
    font-weight: 500;
  }
  #root .iw-workbench .iw-table-scroll td:first-child {
    grid-column: 1 / -1;
    font-weight: 600;
    font-size: 1rem;
  }
  #root .iw-workbench .iw-table-scroll td:last-child {
    grid-column: 1 / -1;
    padding: 0;
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) td:last-child button {
    width: 100%;
    min-height: 44px;
  }
}
@container installed-records (34rem <= width < 64rem) {
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) tr {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem 1.5rem;
    padding: 1rem;
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) td:last-child button {
    width: auto;
    min-width: 8rem;
  }
}
@container installed-records (width >= 64rem) {
  #root .iw-workbench .iw-table-scroll td[data-label] {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  #root .iw-workbench .iw-table-scroll:has(td[data-label]) td:last-child button {
    min-height: 44px;
    min-width: max-content;
    white-space: nowrap;
  }
}
@media (max-width: 1199px) {
  #root .iw-workbench:not([data-density]) .iw-toolbar > label { min-width: 0; }
  #root .iw-workbench:not([data-density]) :is(button, summary, input:not([type="checkbox"], [type="radio"], [type="hidden"]), select, textarea) {
    min-height: 44px;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
@media (max-width: 767px), (pointer: coarse) and (orientation: landscape) and (max-width: 1023px) and (max-height: 500px) {
  #root {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    font-size: 1rem;
    overflow-wrap: anywhere;
  }
  #root :where(img, video, audio) { max-width: 100%; }
  :where(pre) { max-width: 100%; overflow: auto; }
  :where(fieldset, form, main, section) { min-width: 0; }

  #root .iw-workbench:not(.iw-hosted-workbench) {
    padding: .75rem .25rem;
  }
  #root .iw-drawer {
    width: 100%;
    max-height: 100dvh;
  }
  #root .iw-drawer .iw-editor-footer {
    position: sticky;
    bottom: 0;
    background: var(--iw-bg);
    padding-bottom: max(.75rem, env(safe-area-inset-bottom));
  }
  #root :is(.iw-pagination > div, .iw-editor-footer, .iw-actions-row) {
    flex-wrap: wrap;
    gap: .5rem;
  }
  #root .iw-drawer fieldset {
    grid-template-columns: minmax(0, 1fr);
  }
  #root .iw-embedded-editor .iw-editor-body {
    min-width: 0;
    overscroll-behavior: contain;
    padding-inline: 1rem;
  }
}
`;
