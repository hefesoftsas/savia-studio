import { validateHostingManifest } from "@aws-amplifygen3/deployment-manifest";
import { assertValidRegex } from "@aws-amplifygen3/deployment-manifest/regex";
import { officeDocumentHeaders } from "../admin/src/office-gateway.ts";
import {
  SERVICE_ROUTE_EXACT,
  SERVICE_ROUTE_PREFIX,
} from "../admin/src/service-routes.ts";

const immutable = "public, max-age=31536000, immutable";
const assets = { kind: "static" };
const index = {
  kind: "rewrite",
  targetUri: "/index.html",
  cacheControl: "no-store",
};
const read = ["GET", "HEAD"];

/** First-match routes, shared with the gateway wherever it owns the request. */
export function hostingManifest(compute) {
  const server = { kind: "compute", computeName: "savia" };
  const routes = [
    ...[
      SERVICE_ROUTE_PREFIX.source,
      SERVICE_ROUTE_EXACT.source,
      "^/companion-downloads\\.json$",
    ].map((source) => ({ source, target: server })),
    // These two runtime files exceed or approach Amplify's 100 MB single-file limit.
    // Ship them gzip encoded at the URLs the Office loader already requests.
    ...[
      ["wasm", "application/wasm"],
      ["data", "application/octet-stream"],
    ].map(([extension, type]) => ({
      source: "^/office/runtime/[^/]+/soffice\\." + extension + "$",
      methods: read,
      target: { kind: "static", cacheControl: immutable },
      headers: {
        "Content-Encoding": "gzip",
        "Content-Type": type,
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    })),
    {
      source: "^/(?:office/runtime|assets)/.*\\.wasm$",
      methods: read,
      target: { kind: "static", cacheControl: immutable },
      headers: {
        "Content-Type": "application/wasm",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    },
    {
      source: "^/office/runtime/[^/]+/soffice\\.data\\.js\\.metadata$",
      methods: read,
      target: { kind: "static", cacheControl: immutable },
      headers: {
        "Content-Type": "application/json",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    },
    {
      source: "^/office/runtime/.*$",
      methods: read,
      target: { kind: "static", cacheControl: immutable },
      headers: { "Cross-Origin-Resource-Policy": "same-origin" },
    },
    {
      source: "^/office/.*\\.[^/]+$",
      methods: read,
      target: assets,
      headers: officeDocumentHeaders,
    },
    {
      source: "^/office(?:/.*)?$",
      methods: read,
      target: assets,
      fallback: { ...index, targetUri: "/office/index.html" },
      headers: officeDocumentHeaders,
    },
    {
      source: "^/(?:register|public/(?:bookings|forms|pages|quotes))(?:/.*)?$",
      methods: read,
      target: index,
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
    {
      source: "^/assets/.*-[A-Za-z0-9_-]{6,}\\.(?:js|css|woff2?|ttf|eot)$",
      methods: read,
      target: { kind: "static", cacheControl: immutable },
    },
    {
      source: "^/site\\.webmanifest$",
      methods: read,
      target: { kind: "static", cacheControl: "no-store" },
      headers: { "Content-Type": "application/manifest+json" },
    },
    {
      source: "^/downloads/[^/]+\\.vsix$",
      methods: read,
      target: { kind: "static", cacheControl: "no-store" },
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff",
      },
    },
    {
      source: "^/(?:sw\\.js|index\\.html|plugin-editor\\.html)$",
      methods: read,
      target: { kind: "static", cacheControl: "no-store" },
    },
    // Missing chunks and disabled child apps must never become HTML with status 200.
    {
      source:
        "^/(?:api|v1|s|\\.well-known)$|^/(?:assets|downloads|flows-ui|workspace-modules)(?:/.*)?$|^/.*\\.[^/]+$",
      methods: read,
      target: assets,
    },
    {
      source: "^/.*$",
      methods: read,
      target: { kind: "static", cacheControl: "no-store" },
      fallback: index,
    },
  ];
  for (const route of routes) assertValidRegex(route.source);
  return validateHostingManifest({
    version: 1,
    compute,
    routes,
    staticAssets: "static",
  });
}
