/** Sign-in and the Admin callback share the same account layout, even if Auth is unreachable. */
export const oauthPaletteCss = String.raw`
  --background: #f7f9fb;
  --foreground: #102a43;
  --muted: #61758a;
  --border: #d9e2ec;
  --ring: #167d9a;
  --primary: #077580;
  --primary-foreground: #ffffff;
  --aside: #102a43;
  --aside-muted: #c7d9e8;
  --error: #b42318;
`;

export const oauthLayoutCss = String.raw`
.oauth-screen { display: grid; min-height: 100svh; grid-template-columns: minmax(0, 1fr) minmax(390px, 44%); }
.oauth-workspace { display: flex; min-height: 100%; flex-direction: column; padding: 2rem clamp(1.5rem, 6vw, 6rem) 1.5rem; }
.savia-brand { align-items: center; color: var(--foreground); display: inline-flex; font-size: 1.05rem; font-weight: 720; gap: .7rem; letter-spacing: -.02em; text-decoration: none; width: max-content; }
.savia-brand-logo { display: block; height: 2.2rem; object-fit: contain; width: auto; }
.oauth-form-column { margin: auto; max-width: 27rem; padding: 3.5rem 0; width: 100%; }
.oauth-heading { margin-bottom: 2rem; }
.oauth-heading h1, .oauth-heading h2 { color: var(--foreground); font-size: clamp(1.8rem, 2.8vw, 2.35rem); letter-spacing: -.04em; line-height: 1.07; margin: .5rem 0 .75rem; text-wrap: balance; }
.oauth-heading h2 { font-size: 1.55rem; }
.oauth-heading p { color: var(--muted); font-size: .96rem; line-height: 1.55; margin: 0; text-wrap: pretty; }
.oauth-kicker, .oauth-aside-eyebrow { color: var(--primary) !important; font-size: .76rem !important; font-weight: 750; letter-spacing: .09em; text-transform: uppercase; }
.oauth-submit { width: 100%; }
.oauth-action-link { align-items: center; background: var(--primary); border-radius: .55rem; color: var(--primary-foreground); display: inline-flex; font-weight: 700; justify-content: center; min-height: 2.85rem; padding: .7rem 1rem; text-decoration: none; }
.oauth-action-link:hover { background: color-mix(in srgb, var(--primary) 90%, var(--primary-foreground)); }
.oauth-action-link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
`;

export const oauthResponsiveCss = String.raw`
@media (max-width: 900px) {
  .oauth-screen { grid-template-columns: minmax(0, 1fr); }
  .oauth-aside { display: none; }
  .oauth-workspace {
    justify-self: center;
    min-height: auto;
    width: min(100%, 31rem);
    padding: clamp(1.25rem, 7svh, 4rem) clamp(1.25rem, 6.25vw, 2rem) max(1rem, env(safe-area-inset-bottom));
  }
  .savia-brand { max-width: 100%; }
  .savia-brand-logo { max-width: 100%; }
  .oauth-form-column { margin: 0 auto; padding: clamp(1.5rem, 5svh, 3rem) 0 0; }
  .oauth-heading { margin-bottom: 1.5rem; overflow-wrap: anywhere; }
  .oauth-heading p { line-height: 1.45; }
}
@media (max-width: 600px), (max-height: 500px) and (pointer: coarse) {
  .oauth-screen { grid-template-columns: minmax(0, 1fr); min-height: 100svh; }
  .oauth-screen .oauth-aside { display: none; }
  .oauth-workspace {
    min-width: 0;
    padding: max(1.25rem, env(safe-area-inset-top, 0px))
      max(1.25rem, env(safe-area-inset-right, 0px))
      max(1.5rem, env(safe-area-inset-bottom, 0px))
      max(1.25rem, env(safe-area-inset-left, 0px));
  }
  .savia-brand { max-width: 100%; min-height: 44px; }
  .savia-brand-logo, .oauth-screen[data-tenant-branding] .savia-brand-logo {
    height: auto;
    max-height: 2.75rem;
    max-width: min(100%, 18rem);
  }
  .oauth-form-column {
    min-width: 0;
  }
  .oauth-heading h1 { font-size: clamp(1.8rem, 8vw, 2.25rem); line-height: 1.15; }
  .oauth-heading h2 { line-height: 1.25; }
  .oauth-heading p { font-size: 1rem; line-height: 1.5; }
  .oauth-kicker { font-size: .8rem !important; letter-spacing: .06em; }
}
@media (max-width: 1199px), (pointer: coarse) {
  .oauth-action-link { min-height: 48px; white-space: normal; text-align: center; }
}
@media (max-width: 900px) and (max-height: 600px) {
  .oauth-workspace { padding-block-start: max(1rem, env(safe-area-inset-top)); }
  .savia-brand-logo { max-height: 2rem; }
  .oauth-form-column { padding-top: 1rem; }
  .oauth-heading { margin-bottom: 1rem; }
  .oauth-heading :is(h1, h2) { margin-block: .35rem .5rem; }
}
@media (max-width: 900px) and (max-height: 440px) {
  .oauth-workspace { padding-block: max(.75rem, env(safe-area-inset-top)) max(.75rem, env(safe-area-inset-bottom)); }
  .oauth-form-column { padding-top: .75rem; }
  .oauth-form-column > .oauth-heading h1 { font-size: 1.35rem; margin: 0; }
  .oauth-heading { margin-bottom: .75rem; }
}
`;
