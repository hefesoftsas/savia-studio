// This opt-in check starts an installed client in a disposable home. It uses
// the native OAuth implementation, loopback listener and tool transport.
// It never submits a model turn or uses the developer's account or settings.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const protectedName = "savia_protected";
const publicName = "savia_public";

export async function withNativeMcpClient(
  { member, origin, endpoint, publicPath, write = false },
  check,
) {
  const executable = process.env.SAVIA_E2E_CODEX_BIN;
  if (!executable) return;
  assert(
    isAbsolute(executable),
    "Provide the absolute path of the installed client.",
  );
  assert(/^savia-mcp-e2e-[a-z0-9]+$/.test(process.env.SAVIA_E2E_PROJECT ?? ""));
  assert(/^http:\/\/localhost:\d+$/.test(origin));
  for (const path of [endpoint, publicPath])
    assert(/^\/mcp\/[a-z0-9-]+\/[a-f0-9-]+$/.test(path));
  const home = mkdtempSync(join(tmpdir(), "savia-native-client-"));
  try {
    writeFileSync(
      join(home, "config.toml"),
      [
        'mcp_oauth_credentials_store = "file"',
        'cli_auth_credentials_store = "file"',
        "check_for_update_on_startup = false",
        "[analytics]",
        "enabled = false",
        "[mcp_servers." + protectedName + "]",
        "url = " + JSON.stringify(origin + endpoint),
        "[mcp_servers." + publicName + "]",
        "url = " + JSON.stringify(origin + publicPath),
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const client = spawn(executable, ["app-server"], {
      cwd: home,
      env: {
        HOME: home,
        CODEX_HOME: home,
        TMPDIR: home,
        PATH: process.env.PATH,
        LANG: "en_US.UTF-8",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: client.stdout });
    const pending = new Map();
    let sequence = 0;
    let complete;
    const authorized = new Promise((resolve) => (complete = resolve));
    const stopped = new Promise((resolve) => {
      const finish = () => {
        complete(false);
        for (const respond of pending.values()) respond();
        pending.clear();
        resolve();
      };
      client.once("close", finish);
      client.once("error", finish);
      client.stdin.on("error", finish);
    });
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (
        message.method === "mcpServer/oauthLogin/completed" &&
        message.params?.name === protectedName
      )
        complete(message.params.success === true);
      if (!message.method) {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      }
    });
    function send(payload) {
      client.stdin.write(JSON.stringify(payload) + "\n");
    }
    function call(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error("Native client timed out during " + method));
        }, 30_000);
        pending.set(id, (response) => {
          clearTimeout(timeout);
          // A response may contain a credential or an authorization URL.
          if (!response || response.error)
            reject(new Error("Native client failed during " + method));
          else resolve(response.result);
        });
        send({ jsonrpc: "2.0", id, method, params });
      });
    }
    async function status(serverName, threadId) {
      const { data } = await call("mcpServerStatus/list", {
        serverName,
        threadId,
      });
      return data.find((server) => server.name === serverName);
    }
    try {
      await call("initialize", {
        clientInfo: { name: "savia-local-check", version: "1.0.0" },
        capabilities: { experimentalApi: true },
      });
      send({ method: "initialized" });
      const anonymous = await status(publicName);
      assert(Object.keys(anonymous?.tools ?? {}).length > 0);
      const before = await status(protectedName);
      assert(
        before?.authStatus === "notLoggedIn" &&
          !Object.keys(before.tools ?? {}).length,
      );
      const login = await call("mcpServer/oauth/login", {
        name: protectedName,
        timeoutSecs: 60,
      });
      const authorize = new URL(login.authorizationUrl);
      const q = authorize.searchParams;
      assert(
        authorize.origin === origin &&
          authorize.pathname === "/api/auth/oauth2/authorize",
      );
      assert(q.get("resource") === origin + endpoint);
      assert(
        q.get("state") &&
          q.get("code_challenge") &&
          q.get("code_challenge_method") === "S256",
      );
      const redirect = new URL(q.get("redirect_uri"));
      assert(
        /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(redirect.origin),
      );
      const scopes = ["savia.api.read", "offline_access"];
      if (write) scopes.push("savia.api.write");
      assert.deepEqual(q.get("scope")?.split(" ").sort(), scopes.sort());
      const consentContext = await member
        .context()
        .browser()
        .newContext({
          storageState: await member.context().storageState(),
        });
      const consent = await consentContext.newPage();
      try {
        consent.setDefaultTimeout(15_000);
        await consent.goto(authorize.href, { waitUntil: "domcontentloaded" });
        assert(new URL(consent.url()).pathname === "/api/auth/consent");
        await consent.getByRole("button", { name: "Autorizar acceso" }).click();
        assert(
          await Promise.race([
            authorized,
            delay(20_000, false, { ref: false }),
          ]),
        );
      } catch {
        throw new Error(
          "Native client did not complete the local consent and callback.",
        );
      } finally {
        await consentContext.close();
      }
      assert((await status(protectedName))?.authStatus === "oAuth");
      const openThread = async () =>
        (
          await call("thread/start", {
            ephemeral: true,
            cwd: home,
            approvalPolicy: "never",
            sandbox: "read-only",
          })
        ).thread.id;
      let threadId = await openThread();
      const connected = await status(protectedName, threadId);
      assert(connected?.authStatus === "oAuth");
      const invoke = (server) => (tool, args) =>
        call("mcpServer/tool/call", {
          threadId,
          server,
          tool,
          arguments: args,
        });
      await check({
        publicTools: Object.keys(anonymous.tools),
        privateTools: Object.keys(connected.tools),
        guest: invoke(publicName),
        authenticated: invoke(protectedName),
        reconnect: async () => {
          // A missing endpoint closes this client's stream. Start a new
          // connection with the same stored grant, without signing in again.
          threadId = await openThread();
          assert(
            (await status(protectedName, threadId))?.authStatus === "oAuth",
          );
        },
      });
    } finally {
      lines.close();
      client.stdin.end();
      client.kill("SIGTERM");
      await Promise.race([stopped, delay(2500, null, { ref: false })]);
      if (
        client.exitCode === null &&
        client.signalCode === null &&
        client.pid
      ) {
        client.kill("SIGKILL");
        await stopped;
      }
    }
  } finally {
    // A native helper may still be removing its last temporary files after
    // the app server exits. Retry transient directory races, then fail loudly.
    rmSync(home, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
}

export async function verifyNativeMcp(options) {
  const { member, origin, endpoint, path, task, visitor, recordId } = options;
  await withNativeMcpClient(
    options,
    async ({ publicTools, privateTools, guest, authenticated, reconnect }) => {
      assert.deepEqual(publicTools, [visitor.name]);
      assert.deepEqual(privateTools, [task.name]);
      const read = () => authenticated(task.name, { recordId });
      const result = await read();
      assert(
        !result.isError && result.content[0].text.includes("Only this team"),
      );
      const update = async (enabled) => {
        const catalog = await member.request.get(path);
        assert(catalog.ok());
        const current = (await catalog.json()).data.servers.find(
          (s) => s.url === origin + endpoint,
        );
        assert(
          current?.access === "oauth" &&
            current.enabled !== enabled &&
            current.operations.length === 1,
        );
        const { id, url, ...config } = current;
        const response = await member.request.put(path + "/" + id, {
          data: { ...config, enabled },
          headers: { origin },
        });
        assert.equal(
          response.status(),
          200,
          "Update publication " +
            enabled +
            " returned HTTP " +
            response.status(),
        );
        const discovery = await member.request.get(
          "/.well-known/oauth-protected-resource" + endpoint,
        );
        assert.equal(discovery.status(), enabled ? 200 : 404);
      };
      try {
        await update(false);
        const denied = await read().catch((error) => {
          assert.equal(
            error.message,
            "Native client failed during mcpServer/tool/call",
          );
          return { isError: true };
        });
        assert(
          denied.isError === true &&
            !JSON.stringify(denied).includes("Only this team"),
        );
        const preview = await guest(visitor.name, { priority: "normal" });
        assert(
          !preview.isError &&
            JSON.parse(preview.content[0].text).saved === false,
        );
      } finally {
        await update(true);
      }
      await reconnect();
      const restored = await read();
      assert(
        !restored.isError &&
          restored.content[0].text.includes("Only this team"),
      );
      console.log(
        "Native client passed OAuth, PKCE, scoped read, suspension, anonymous preview and reactivation.",
      );
    },
  );
}
