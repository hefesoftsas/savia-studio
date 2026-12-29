import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { constants, rmSync } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import type { ServerOptions } from "node:https";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { createServer, type InlineConfig } from "vite";
import { adminServiceProxy } from "./service-proxy.ts";

const adminRoot = fileURLToPath(new URL("../", import.meta.url));
const usage = "Usage: bun run dev:preview --url <https://preview-gateway>";
const branchHost = /^savia-preview-[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/;
const tenantHost = /^[a-z0-9-]+\.savia-preview\.hefesoft\.com$/;
const run = promisify(execFile);

export function previewOrigin(input: string): URL {
  const url = URL.canParse(input) ? new URL(input) : undefined;
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (!branchHost.test(url.hostname) && !tenantHost.test(url.hostname))
  ) {
    throw new Error(
      "Use the HTTPS origin of a Savia branch or tenant Preview gateway.",
    );
  }
  return url;
}

export function previewServerConfig(
  url: URL,
  { target = url.origin, tls }: { target?: string; tls?: ServerOptions } = {},
): InlineConfig {
  const proxy = adminServiceProxy(target);
  for (const options of Object.values(proxy)) {
    if (options.ws) {
      // Vite upgrades sockets outside its HTTP middleware chain.
      options.bypass = (request, response) => {
        if (response) return;
        const { host, origin } = request.headers;
        if (host !== url.host || (origin && origin !== url.origin))
          return false;
      };
    }
  }

  return {
    root: adminRoot,
    envDir: false,
    cacheDir: "node_modules/.vite-preview",
    define: { "import.meta.env.VITE_SAVIA_API_URL": "undefined" },
    plugins: [
      {
        name: "savia-preview-host",
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            const host = request.headers[":authority"] ?? request.headers.host;
            if (host === url.host) {
              next();
              return;
            }
            response
              .writeHead(403)
              .end("Open Admin from the Preview browser window.");
          });
        },
      },
    ],
    server: {
      host: "127.0.0.1",
      port: 0,
      allowedHosts: [url.hostname],
      https: tls,
      ws: { clientPort: 443 },
      proxy,
    },
  };
}

async function findChrome(): Promise<string> {
  const configured = process.env.SAVIA_PREVIEW_CHROME;
  const systemPaths = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ...[
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA,
    ].flatMap((directory) =>
      directory
        ? [join(directory, "Google", "Chrome", "Application", "chrome.exe")]
        : [],
    ),
  ];
  const candidates = configured
    ? [resolve(configured)]
    : [
        ...systemPaths,
        ...(process.env.PATH ?? "")
          .split(delimiter)
          .filter(Boolean)
          .flatMap((directory) =>
            ["google-chrome", "chromium", "chromium-browser", "chrome.exe"].map(
              (name) => join(directory, name),
            ),
          ),
      ];
  for (const candidate of candidates) {
    if (
      await access(candidate, constants.X_OK).then(
        () => true,
        () => false,
      )
    )
      return candidate;
  }
  throw new Error(
    "Install Chrome or Chromium, or set SAVIA_PREVIEW_CHROME to its executable.",
  );
}

export async function createCertificate(directory: string, hostname: string) {
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  try {
    await run("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=Savia Admin Preview",
      "-addext",
      `subjectAltName=DNS:${hostname}`,
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ]);
  } catch (error) {
    throw new Error(
      "Could not create the temporary HTTPS certificate. Check that OpenSSL is on PATH.",
      { cause: error },
    );
  }
  const [key, cert] = await Promise.all([
    readFile(keyPath),
    readFile(certPath),
  ]);
  const publicKey = new X509Certificate(cert).publicKey.export({
    type: "spki",
    format: "der",
  });
  const fingerprint = createHash("sha256").update(publicKey).digest("base64");
  return { key, cert, fingerprint };
}

function waitForBrowser(browser: ChildProcess): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    browser.once("error", reject);
    browser.once("exit", (code) => {
      if (code) reject(new Error(`Chrome exited with code ${code}.`));
      else resolve();
    });
  });
}

async function main() {
  const { values } = parseArgs({
    options: { url: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.url) throw new Error(usage);
  const url = previewOrigin(values.url);
  const chrome = await findChrome();
  const directory = await mkdtemp(join(tmpdir(), "savia-admin-preview-"));
  let browser: ChildProcess | undefined;
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    browser?.kill();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  // Vite can exit the process directly on SIGTERM or when stdin closes.
  const cleanupOnExit = () => {
    browser?.kill();
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  };
  process.once("exit", cleanupOnExit);
  try {
    const { key, cert, fingerprint } = await createCertificate(
      directory,
      url.hostname,
    );
    const server = await createServer(
      previewServerConfig(url, { tls: { key, cert } }),
    );
    try {
      await server.listen();
      if (stopping) return;
      const address = server.httpServer?.address();
      if (!address || typeof address === "string")
        throw new Error("Could not start the Admin HTTPS listener.");
      // Only this browser process resolves the Preview hostname to Vite.
      // Node still reaches Cloudflare and validates its real certificate.
      browser = spawn(
        chrome,
        [
          "--no-first-run",
          "--no-default-browser-check",
          "--no-proxy-server",
          "--disable-quic",
          `--user-data-dir=${join(directory, "chrome")}`,
          `--host-resolver-rules=MAP ${url.hostname}:443 127.0.0.1:${address.port}`,
          `--ignore-certificate-errors-spki-list=${fingerprint}`,
          url.href,
        ],
        { stdio: "ignore" },
      );
      console.log(
        `Admin is running locally at ${url.origin} in the Preview browser window.`,
      );
      await waitForBrowser(browser);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    process.removeListener("exit", cleanupOnExit);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
