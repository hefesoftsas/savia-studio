/** Shared boot and authentication loading presentation. */
export const SAVIA_LOADING_MESSAGE = "Cargando Savia…";
export const SAVIA_LOADING_LOGO = "/savia-splash-v2.svg";

export const saviaLoadingCss = String.raw`
.savia-loading {
  box-sizing: border-box;
  min-height: 100svh;
  margin: 0;
  display: grid;
  grid-template-rows: 1fr auto 1fr;
  place-items: center;
  padding: 1.5rem;
  background: #fff;
  color: #436068;
  color-scheme: light;
  font: 500 .875rem/1.5 "Avenir Next", "Helvetica Neue", system-ui, sans-serif;
}
.savia-loading[hidden] { display: none; }
html.dark .savia-loading {
  background: #171717;
  color: #b9cecf;
  color-scheme: dark;
}
/* Keep the mark on the native splash's centerline, independent of the caption. */
.savia-loading > * { grid-row: 2; grid-column: 1; }
.savia-loading-mark { display: block; width: 5.5rem; height: auto; aspect-ratio: 1; }
.savia-loading-contained > .savia-loading-mark { width: 4rem; }
@media (display-mode: standalone), (display-mode: minimal-ui) {
  .savia-loading:not(.savia-loading-contained) > .savia-loading-mark {
    width: clamp(5.5rem, 40vmin, 9.5rem);
  }
}
.savia-loading > p {
  grid-row: 3;
  align-self: start;
  margin: 1.5rem 0 0;
  text-align: center;
}
.savia-loading:not(.savia-loading-contained) > p::before {
  content: "";
  display: block;
  width: min(9.5rem, 60vw);
  height: 4px;
  margin: 0 auto .875rem;
  border-radius: 3px;
  background: linear-gradient(90deg, #42c773, #0d9488) center / 38% 100% no-repeat rgb(13 148 136 / .16);
}
.savia-loading > p[aria-valuenow]::before {
  background-position: left center;
  background-size: var(--savia-progress) 100%;
}
.savia-loading > p[aria-valuenow]::after {
  content: attr(aria-valuenow) "%";
  margin-inline-start: .5em;
  font-variant-numeric: tabular-nums;
}
@media (prefers-reduced-motion: no-preference) {
  .savia-loading:not(.savia-loading-contained) > p:not([aria-valuenow])::before {
    animation: savia-loading-sweep 1.2s ease-in-out infinite alternate;
  }
  .savia-loading > p[aria-valuenow]::before {
    transition: background-size .18s ease-out;
  }
  @keyframes savia-loading-sweep {
    from { background-position: left center; }
    to { background-position: right center; }
  }
}
`;

/** Vite inlines this before React starts. OAuth reveals it on submission. */
function loadingHtml(hidden: boolean) {
  return `<div class="savia-loading" role="status" aria-label="${SAVIA_LOADING_MESSAGE}"${hidden ? " data-oauth-loading hidden" : ""}>
  <img class="savia-loading-mark" src="${SAVIA_LOADING_LOGO}" alt="" width="88" height="88"${hidden ? "" : ' fetchpriority="high"'}>
  <p role="progressbar" aria-label="${SAVIA_LOADING_MESSAGE}"${hidden ? "" : " data-savia-startup"}>${SAVIA_LOADING_MESSAGE}</p>
</div>`;
}

export const saviaBootHtml = loadingHtml(false);
export const saviaLoadingHtml = loadingHtml(true);
