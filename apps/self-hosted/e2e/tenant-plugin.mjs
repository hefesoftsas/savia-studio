import {
  verifyDelegatedOperations,
  verifyDelegatedWrite,
  verifyWebMcp,
} from "./agent-tools.mjs";
import { verifyNativeMcp, withNativeMcpClient } from "./native-mcp-client.mjs";
import { openMemberSession } from "./chrome-devtools.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function packExample() {
  const dir = mkdtempSync(join(tmpdir(), "savia-mcp-example-"));
  try {
    const archive = join(dir, "tasks.zip");
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    execFileSync(
      process.execPath,
      [
        join(root, "scripts/pack-store-plugin.mjs"),
        "packages/plugin-example-tasks",
        "--output",
        archive,
      ],
      { cwd: root },
    );
    return readFileSync(archive);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Local fixture only. Exercise a tenant-created Store package without any
// private release module, pre-seeded server, provider credential or runner.
export async function verifyTenantPlugin({
  callGeneral,
  page,
  request,
  origin,
  discovery,
  callback,
  clientId,
  rpc,
  rpcBody,
  totp,
}) {
  const email = "mcp-team@example.test";
  const password = randomBytes(36).toString("base64url") + "aA1!";
  const headers = { origin };
  const created = await page.request.post("/v1/tenants", {
    headers,
    data: {
      name: "Task team",
      idSlug: "task-team",
      initialUser: {
        email,
        firstName: "Example",
        lastName: "Manager",
        role: "tenant_admin",
        temporaryPassword: password,
        emailVerified: true,
      },
    },
  });
  expect(created.status()).toBe(201);
  const tenant = (await created.json()).data.id;
  const api = "/v1/studio/" + tenant + "/api";
  const path = "/v1/tenants/" + tenant + "/mcp-servers";
  const upload = await page.request.post(api + "/plugin-store/upload", {
    headers,
    multipart: {
      file: {
        name: "tasks.zip",
        mimeType: "application/zip",
        buffer: packExample(),
      },
    },
  });
  expect(upload.status(), "Upload the example Store package").toBe(200);
  const installed = await page.request.post(
    api + "/extensions/custom.example-tasks/install",
    { headers },
  );
  expect(installed.status(), "Install the example Store package").toBe(200);
  const record = await page.request.post(api + "/records/example_tasks", {
    headers,
    data: { name: "Only this team" },
  });
  expect(record.status()).toBe(201);
  const recordId = String((await record.json()).data.id);
  const { data } = await (await page.request.get(path)).json();
  const task = data.operations.find((op) =>
    op.id.startsWith("plugin:custom.example-tasks/team:"),
  );
  const visitor = data.operations.find((op) =>
    op.id.startsWith("template:custom.example-tasks/visitor:"),
  );
  expect(task.public).toBe(false);
  expect(visitor.public).toBe(true);
  await verifyDelegatedOperations({
    page,
    origin,
    tenant,
    task,
    recordId,
    call: callGeneral,
  });
  const publish = async (access, tool) => {
    const handle = "tasks-" + access;
    const server = await page.request.post(path, {
      headers,
      data: {
        name: handle,
        handle,
        access,
        enabled: true,
        operations: [tool.id],
      },
    });
    expect(server.status()).toBe(200);
    return "/mcp/" + handle + "/" + (await server.json()).data.id;
  };
  const endpoint = await publish("oauth", task);
  const publicPath = await publish("public", visitor);
  const list = await rpcBody(
    await rpc(request, undefined, "tools/list", {}, publicPath),
  );
  expect(list.tools.map((tool) => tool.name)).toEqual([visitor.name]);
  const preview = await rpcBody(
    await rpc(
      request,
      undefined,
      "tools/call",
      { name: visitor.name, arguments: { priority: "urgent" } },
      publicPath,
    ),
  );
  expect(JSON.parse(preview.content[0].text)).toMatchObject({
    priority: "urgent",
    saved: false,
  });
  const denied = await rpcBody(
    await rpc(
      request,
      undefined,
      "tools/call",
      { name: task.name, arguments: { recordId } },
      publicPath,
    ),
  );
  expect(denied.isError).toBe(true);
  const browser = page.context().browser();
  const session = await openMemberSession(browser, origin);
  const member = session.page;
  try {
    // Request a fresh, audience-bound grant for each client. Consent stays
    // in the browser, including when reusing the authenticated session.
    const authorize = async (
      clientId,
      resource,
      scope,
      signIn,
      flow = member,
      approve = "Autorizar acceso",
    ) => {
      const verifier = randomBytes(48).toString("base64url");
      const state = randomBytes(24).toString("hex");
      const query = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: callback,
        ...(scope ? { scope } : {}),
        resource,
        state,
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
      });
      await flow.goto(discovery.authorization_endpoint + "?" + query);
      if (signIn) await signIn();
      const permissions = flow.locator("[data-oauth-scopes]");
      await expect(permissions).toContainText(
        scope?.includes("savia.api.write")
          ? "savia.api.write"
          : "savia.api.read",
      );
      if (!scope) {
        await expect(permissions.locator("li")).toHaveCount(2);
        await expect(permissions).toContainText("offline_access");
      }
      await flow.getByRole("button", { name: approve, exact: true }).click();
      await flow.waitForURL(
        (url) => url.pathname === "/docs" && url.searchParams.has("code"),
      );
      const redirect = new URL(flow.url());
      expect(redirect.searchParams.get("state")).toBe(state);
      const exchange = await request.post(discovery.token_endpoint, {
        form: {
          grant_type: "authorization_code",
          client_id: clientId,
          code: redirect.searchParams.get("code"),
          redirect_uri: callback,
          code_verifier: verifier,
          resource,
        },
      });
      expect(exchange.status()).toBe(200);
      return (await exchange.json()).access_token;
    };
    const login = member.locator('[data-oauth-form="sign-in"]');
    const token = await authorize(
      clientId,
      origin + endpoint,
      "openid savia.api.read offline_access",
      async () => {
        await login
          .getByLabel("Correo electrónico", { exact: true })
          .fill(email);
        await login.getByLabel("Contraseña", { exact: true }).fill(password);
        await login
          .getByRole("button", { name: "Continuar", exact: true })
          .click();
        await member.waitForURL((url) =>
          ["/api/auth/mfa-enroll", "/api/auth/consent"].includes(url.pathname),
        );
        if (new URL(member.url()).pathname === "/api/auth/mfa-enroll") {
          await member.getByLabel("Confirma tu contraseña").fill(password);
          await member
            .getByRole("button", { name: "Generar código de configuración" })
            .click();
          await member
            .getByText("Configurar manualmente", { exact: true })
            .click();
          await expect(member.locator("[data-oauth-totp-uri]")).toContainText(
            "otpauth://",
          );
          await member
            .getByLabel("Código de autenticación", { exact: true })
            .fill(
              totp(await member.locator("[data-oauth-totp-uri]").innerText()),
            );
          await member
            .getByRole("button", { name: "Activar y continuar" })
            .click();
        }
      },
    );
    const privateTools = await rpcBody(
      await rpc(request, token, "tools/list", {}, endpoint),
    );
    expect(privateTools.tools.map((tool) => tool.name)).toEqual([task.name]);
    // Some dynamic clients omit scope. Do not show every permission a
    // registered client could request against the general Savia API.
    const defaultToken = await authorize(clientId, origin + endpoint);
    const defaultTools = await rpcBody(
      await rpc(request, defaultToken, "tools/list", {}, endpoint),
    );
    expect(defaultTools.tools.map((tool) => tool.name)).toEqual([task.name]);
    console.log("Verified read-only consent for a client that omitted scope.");
    const call = await rpcBody(
      await rpc(
        request,
        token,
        "tools/call",
        { name: task.name, arguments: { recordId } },
        endpoint,
      ),
    );
    expect(call.isError).not.toBe(true);
    expect(call.content[0].text).toContain("Only this team");
    expect(
      (await member.request.get("/v1/tenants/0/mcp-servers")).status(),
    ).toBe(403);
    for (const id of [
      "custom.personal-my-day",
      "custom.personal-companion-recordings",
    ]) {
      const enabled = await member.request.patch(api + "/extensions/" + id, {
        headers,
        data: { enabled: true },
      });
      expect(enabled.status(), "Enable " + id + " for this workspace").toBe(
        200,
      );
    }
    const ownCatalog = await member.request.get(path);
    expect(ownCatalog.status()).toBe(200);
    const servers = (await ownCatalog.json()).data.servers;
    expect(servers.map((server) => server.url).sort()).toEqual(
      [origin + publicPath, origin + endpoint].sort(),
    );
    await member.goto("/#/tenant-branding?tab=mcp");
    const section = member.getByRole("region", {
      name: /Servidores MCP|MCP servers/,
    });
    // Admin and a third-party connector have independent sessions. A fresh
    // Admin authorization must resume the safe tab, without a tenant override.
    await expect(login.or(section)).toBeVisible({ timeout: 20000 });
    if (await login.isVisible()) {
      // This is a new document reached after Admin's initial navigation.
      // Its deferred script must handle sign-in instead of a native form POST.
      await member.waitForLoadState("domcontentloaded");
      await login.getByLabel("Correo electrónico", { exact: true }).fill(email);
      await login.getByLabel("Contraseña", { exact: true }).fill(password);
      await login
        .getByRole("button", { name: "Continuar", exact: true })
        .click();
    }
    await expect(section).toBeVisible({ timeout: 20000 });
    await expect(
      section.locator('input[value="' + origin + publicPath + '"]'),
    ).toBeVisible();
    await expect(
      section.locator('input[value="' + origin + endpoint + '"]'),
    ).toBeVisible();
    await verifyAdminPublication({
      member,
      section,
      origin,
      request,
      rpc,
      rpcBody,
      visitor,
    });
    const expectedSessions = await createMemberSessions(
      member,
      headers,
      tenant,
    );
    const personal = await publishPersonalServer(member, section, origin);
    if (process.env.SAVIA_E2E_WEBMCP === "1")
      await verifyWebMcp({ member, tenant, task, recordId, api });
    await session.verify?.({ tenant, task, recordId });
    const personalToken = await authorize(
      clientId,
      personal.href,
      "openid savia.api.read offline_access",
    );
    const personalRpc = (method, args) =>
      rpc(request, personalToken, method, args, personal.pathname).then(
        rpcBody,
      );
    const personalTools = await personalRpc("tools/list", {});
    expect(personalTools.tools.map((tool) => tool.name).sort()).toEqual([
      "listar_mis_reuniones_grabadas",
      "ver_mi_dia",
      "ver_mis_citas",
    ]);
    const labels = {
      listar_mis_reuniones_grabadas: "Listar mis reuniones grabadas",
      ver_mis_citas: "Ver mis citas",
      ver_mi_dia: "Ver mis widgets de Mi día",
    };
    for (const tool of personalTools.tools) {
      expect(tool.title).toBe(labels[tool.name]);
      expect(tool.annotations.title).toBe(tool.title);
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool._meta["openai/toolInvocation/invoking"]).toMatch(
        /^.{1,63}…$/u,
      );
      expect(tool._meta["openai/toolInvocation/invoked"]).toMatch(/^.{1,64}$/u);
    }
    for (const [name, args] of [
      ["ver_mi_dia", {}],
      [
        "ver_mis_citas",
        {
          from: "2026-01-01T00:00:00Z",
          to: "2026-01-02T00:00:00Z",
        },
      ],
      ["listar_mis_reuniones_grabadas", {}],
    ]) {
      const call = await personalRpc("tools/call", { name, arguments: args });
      expect(call.isError, name).not.toBe(true);
      const result = JSON.parse(call.content[0].text);
      if (name === "ver_mi_dia") expect(result.data.version).toBe(1);
      else if (name === "ver_mis_citas") expect(result.data).toEqual([]);
      else expectSessionPage(result, expectedSessions);
    }
    const legacySessions = await personalRpc("tools/call", {
      name: "savia_list_companion_sessions",
      arguments: {},
    });
    expect(legacySessions.isError).not.toBe(true);
    expectSessionPage(
      JSON.parse(legacySessions.content[0].text),
      expectedSessions,
    );
    expect(
      (
        await personalRpc("tools/call", {
          name: "savia_rename_companion_session",
        })
      ).isError,
    ).toBe(true);
    expect(
      (await rpc(request, token, "tools/list", {}, personal.pathname)).status(),
    ).toBe(401);
    console.log(
      "Verified My Day and Recordings with a separate OAuth grant and a tenant-created URL.",
    );
    await verifyMemberRelink({
      page,
      member,
      request,
      origin,
      path,
      clientId,
      authorize,
      email,
      password,
      rpc,
      rpcBody,
      expectedSessions,
    });
    await withNativeMcpClient(
      { member, origin, endpoint: personal.pathname, publicPath },
      async ({ privateTools, authenticated }) => {
        expect(privateTools.sort()).toEqual(
          personalTools.tools.map((tool) => tool.name).sort(),
        );
        for (const name of ["ver_mi_dia", "listar_mis_reuniones_grabadas"]) {
          const result = await authenticated(name, {});
          expect(result.isError, name).not.toBe(true);
          const data = JSON.parse(result.content[0].text);
          if (name === "ver_mi_dia") expect(data.data.version).toBe(1);
          else expectSessionPage(data, expectedSessions);
        }
        console.log(
          "Native client read My Day and Recordings using its own OAuth session.",
        );
      },
    );
    await verifyDelegatedWrite({
      member,
      request,
      discovery,
      callback,
      origin,
      tenant,
      api,
      authorize,
      rpc,
      rpcBody,
    });
    await verifySdk({
      origin,
      callback,
      member,
      endpoint,
      publicPath,
      visitor,
      task,
      recordId,
    });
    await verifyNativeMcp({
      member,
      origin,
      path,
      endpoint,
      publicPath,
      visitor,
      task,
      recordId,
    });
    console.log(
      "Verified the tenant administrator, isolated Store example, OAuth record permission, public template and Admin links.",
    );
  } finally {
    await session.close();
  }
}

// Reproduce a server that already has a grant for a platform administrator.
// The same OAuth client must be able to switch to the actual workspace member.
async function verifyMemberRelink({
  page,
  member,
  request,
  origin,
  path,
  clientId,
  authorize,
  email,
  password,
  rpc,
  rpcBody,
  expectedSessions,
}) {
  const { data } = await (await member.request.get(path)).json();
  const list = data.operations.find(
    (op) => op.name === "listar_mis_reuniones_grabadas",
  );
  const forms = data.operations.find((op) => op.id === "GET /v1/public-forms");
  const published = await member.request.post(path, {
    headers: { origin },
    data: {
      name: "Meetings and forms",
      handle: "meetings-and-forms",
      enabled: true,
      access: "oauth",
      operations: [list.id, forms.id],
    },
  });
  expect(published.status()).toBe(200);
  const endpoint =
    "/mcp/meetings-and-forms/" + (await published.json()).data.id;
  const grant = [
    clientId,
    origin + endpoint,
    "openid savia.api.read offline_access",
  ];
  const call = async (token) =>
    rpcBody(
      await rpc(
        request,
        token,
        "tools/call",
        {
          name: list.name,
          arguments: {},
        },
        endpoint,
      ),
    );
  const separate = await page
    .context()
    .browser()
    .newContext({
      baseURL: origin,
      storageState: await page.context().storageState(),
    });
  try {
    const flow = await separate.newPage();
    const account = flow.locator(".oauth-account");
    const checkAdministrator = async () => {
      await expect(flow.locator("[data-oauth-client]")).toContainText(
        new URL(origin).host,
      );
      await expect(flow.locator("[data-oauth-client-id]")).toHaveText(clientId);
      await expect(account).toContainText(process.env.SAVIA_E2E_EMAIL);
      await expect(account).toContainText("Task team");
      await expect(account).toContainText("Meetings and forms");
      await expect(account.getByRole("alert")).toContainText("no pertenece");
      await expect(
        flow.getByRole("button", { name: "Autorizar acceso", exact: true }),
      ).toHaveCount(0);
    };
    const old = await authorize(
      ...grant,
      checkAdministrator,
      flow,
      "Continuar sin herramientas personales",
    );
    const denied = await call(old);
    expect(denied.isError).toBe(true);
    expect(denied._meta["mcp/www_authenticate"][0]).toContain(
      origin + "/.well-known/oauth-protected-resource" + endpoint,
    );
    const switched = await authorize(
      ...grant,
      async () => {
        await checkAdministrator();
        await flow.getByRole("button", { name: "Usar otra cuenta" }).click();
        await flow.waitForURL((url) => url.pathname === "/api/auth/login");
        await flow.waitForLoadState("domcontentloaded");
        const login = flow.locator('[data-oauth-form="sign-in"]');
        await login
          .getByLabel("Correo electrónico", { exact: true })
          .fill(email);
        await login.getByLabel("Contraseña", { exact: true }).fill(password);
        // Four independent browser sign-ins can share one loopback IP.
        // Respect the provider's short cooldown without changing its limits.
        const submit = async () => {
          const response = flow.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === "/api/auth/sign-in/email" &&
              res.request().method() === "POST",
          );
          await login
            .getByRole("button", { name: "Continuar", exact: true })
            .click();
          return response;
        };
        let signIn = await submit();
        if (signIn.status() === 429) {
          const seconds = Number(
            (await signIn.headerValue("x-retry-after")) ??
              (await signIn.headerValue("retry-after")),
          );
          expect(seconds).toBeGreaterThan(0);
          expect(seconds).toBeLessThanOrEqual(10);
          await new Promise((resolve) =>
            setTimeout(resolve, seconds * 1000 + 100),
          );
          signIn = await submit();
        }
        expect(signIn.status()).toBe(200);
        await expect(account).toContainText(email);
        await expect(account.getByRole("alert")).toHaveCount(0);
      },
      flow,
    );
    const result = await call(switched);
    expect(result.isError).not.toBe(true);
    expectSessionPage(JSON.parse(result.content[0].text), expectedSessions);
    expect((await call(old)).isError).toBe(true);
    console.log(
      "Switched from a platform account to the workspace member and read both owned sessions. The original token stayed isolated.",
    );
  } finally {
    await separate.close();
  }
}

// Create metadata only through the same authenticated endpoint used by the UI.
// No audio is uploaded and no processing is requested.
async function createMemberSessions(member, headers, tenant) {
  const ids = [];
  for (const name of ["First private session", "Second private session"]) {
    const id = randomUUID();
    const created = await member.request.post("/v1/companion/sessions", {
      headers,
      data: {
        id,
        name,
        sources: ["microphone"],
        consent: true,
        expectedTenantId: tenant,
      },
    });
    expect(created.status(), "Create an owned recording session").toBe(200);
    expect(await created.json()).toMatchObject({
      id,
      name,
      state: "uploading",
    });
    ids.push(id);
  }
  const response = await member.request.get("/v1/companion/sessions");
  expect(response.status(), "List sessions as the signed-in member").toBe(200);
  const page = await response.json();
  expect(page.cursor).toBeNull();
  expect(page.sessions.map((session) => session.id).sort()).toEqual(ids.sort());
  return page.sessions
    .map(
      ({
        id,
        name,
        createdAt,
        updatedAt,
        sources,
        state,
        durationSeconds,
        job,
      }) => ({
        id,
        name,
        createdAt,
        updatedAt,
        sources,
        state,
        durationSeconds,
        job: {
          status: job.status,
          completedChunks: job.completedChunks,
          totalChunks: job.totalChunks,
        },
      }),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

function expectSessionPage(page, expectedSessions) {
  expect(page.cursor).toBeNull();
  // Exact equality also checks that transcripts, summaries and audio metadata
  // are absent from the MCP list response.
  expect([...page.sessions].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
    expectedSessions,
  );
}

async function publishPersonalServer(member, section, origin) {
  await section
    .getByRole("button", {
      name: /^(Nuevo servidor|New server|Novo servidor)$/,
    })
    .click();
  const editor = section.getByRole("region", {
    name: /^(Crear servidor|Create server|Criar servidor)$/,
  });
  await expect(editor.getByLabel(/^(Acceso|Access|Acesso)$/)).toHaveValue(
    "oauth",
  );
  const preset = editor.getByLabel(/^(Empezar desde|Start from|Começar de)$/);
  const day = preset.getByRole("option", { name: /^(Mi día|My Day|Meu dia)$/ });
  await preset.selectOption({ label: await day.innerText() });
  await editor
    .getByRole("button", { name: /^(Grabaciones|Recordings|Gravações)/ })
    .click();
  await editor
    .getByRole("checkbox", {
      name: /Listar mis reuniones grabadas|List my recording sessions|Listar minhas sessões/,
    })
    .check();
  await editor.getByLabel(/^(Alias de URL|URL alias)/).fill("personal-tools");
  await editor
    .getByLabel(/^(Nombre del servidor|Server name|Nome do servidor)$/)
    .fill("Personal tools");
  await editor
    .getByRole("button", {
      name: /^(Crear servidor|Create server|Criar servidor)$/,
    })
    .click();
  const item = section.getByRole("listitem").filter({
    has: member.getByRole("heading", { name: "Personal tools", exact: true }),
  });
  await expect(item).toBeVisible();
  const address = new URL(await item.locator("input[readonly]").inputValue());
  expect(address.origin).toBe(origin);
  expect(address.pathname).toMatch(/^\/mcp\/personal-tools\/[0-9a-f-]{36}$/);
  return address;
}

// Exercise the same publication path a tenant manager uses. The old endpoint
// must remain unavailable immediately after suspension and deletion.
async function verifyAdminPublication({
  member,
  section,
  origin,
  request,
  rpc,
  rpcBody,
  visitor,
}) {
  const button = (scope, name) => scope.getByRole("button", { name });
  await button(section, /^(Nuevo servidor|New server|Novo servidor)$/).click();
  const editor = section.getByRole("region", {
    name: /^(Crear servidor|Create server|Criar servidor)$/,
  });
  await editor.getByLabel(/^(Acceso|Access|Acesso)$/).selectOption("public");
  await editor
    .getByLabel(/^(Empezar desde|Start from|Começar de)$/)
    .selectOption({ label: "Visitor checklist" });
  await editor
    .getByLabel(/^(Alias de URL|URL alias)/)
    .fill("visitor-checklist");
  await editor
    .getByLabel(/^(Nombre del servidor|Server name|Nome do servidor)$/)
    .fill("Visitor portal");
  await editor.getByRole("searchbox").fill(visitor.name);
  await button(editor, /^(Asignar nombre|Set tool name|Definir nome)/).click();
  const alias = editor.getByRole("textbox", {
    name: /^(Nombre de la herramienta|Tool name|Nome da ferramenta)/,
  });
  await expect(alias).toBeFocused();
  const aliasLabel = "Organizar mi próxima tarea";
  const callName = "organizar_mi_proxima_tarea";
  await alias.fill(aliasLabel);
  await expect(editor.getByText(callName, { exact: true })).toBeVisible();
  await button(editor, /^(Listo|Done|Concluído)$/).click();
  await expect(editor.getByText(aliasLabel, { exact: true })).toBeVisible();
  const publish = button(
    editor,
    /^(Crear servidor|Create server|Criar servidor)$/,
  );
  await expect(publish).toBeEnabled();
  await publish.click();
  const item = section.getByRole("listitem").filter({
    has: member.getByRole("heading", { name: "Visitor portal", exact: true }),
  });
  await expect(item).toBeVisible();
  const address = new URL(await item.locator("input[readonly]").inputValue());
  expect(address.origin).toBe(origin);
  expect(address.pathname).toMatch(/^\/mcp\/visitor-checklist\/[0-9a-f-]{36}$/);
  await item.locator("summary").click();
  for (const name of ["ChatGPT", "Claude", "Antigravity"])
    await expect(
      item.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  const config = JSON.parse(await item.locator("pre").innerText());
  expect(Object.values(config.mcpServers)).toEqual([
    { serverUrl: address.href },
  ]);
  const list = () =>
    rpc(request, undefined, "tools/list", {}, address.pathname);
  expect((await rpcBody(await list())).tools).toEqual([
    expect.objectContaining({ name: callName, title: aliasLabel }),
  ]);
  for (const name of [callName, visitor.name]) {
    const result = await rpcBody(
      await rpc(
        request,
        undefined,
        "tools/call",
        { name, arguments: { priority: "normal" } },
        address.pathname,
      ),
    );
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      priority: "normal",
      saved: false,
    });
  }
  const disable = button(
    item,
    /^(Deshabilitar|Disable|Desabilitar) Visitor portal$/,
  );
  const enable = button(item, /^(Habilitar|Enable) Visitor portal$/);
  await disable.click();
  await expect(enable).toBeEnabled();
  expect((await list()).status()).toBe(404);
  await enable.click();
  await expect(disable).toBeEnabled();
  expect((await rpcBody(await list())).tools.map((t) => t.name)).toEqual([
    callName,
  ]);
  member.once("dialog", (dialog) => dialog.accept());
  await button(item, /^(Eliminar|Delete|Excluir) Visitor portal$/).click();
  await expect(item).toHaveCount(0);
  expect((await list()).status()).toBe(404);
  console.log(
    "Verified publication, client setup, suspension, reactivation and deletion in the tenant panel.",
  );
}

// Exercise a released SDK's actual transport and automatic RFC 9728 discovery
// as a compatibility check alongside the explicit protocol-version tests.
async function verifySdk({
  origin,
  callback,
  member,
  endpoint,
  publicPath,
  visitor,
  task,
  recordId,
}) {
  const client = () => new Client({ name: "savia-interop", version: "1.0.0" });
  const publicClient = client();
  try {
    await publicClient.connect(
      new StreamableHTTPClientTransport(new URL(publicPath, origin)),
    );
    expect(
      (await publicClient.listTools()).tools.map((tool) => tool.name),
    ).toEqual([visitor.name]);
    const preview = await publicClient.callTool({
      name: visitor.name,
      arguments: { priority: "normal" },
    });
    expect(JSON.parse(preview.content[0].text)).toMatchObject({
      priority: "normal",
      saved: false,
    });
  } finally {
    await publicClient.close();
  }
  const state = randomBytes(24).toString("hex");
  let registration, verifier, tokens, authorize;
  const authProvider = {
    redirectUrl: callback,
    clientMetadata: {
      redirect_uris: [callback],
      client_name: "Savia SDK interoperability",
      application_type: "native",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => state,
    clientInformation: () => registration,
    saveClientInformation(value) {
      registration = value;
    },
    tokens: () => tokens,
    saveTokens(value) {
      tokens = value;
    },
    codeVerifier: () => verifier,
    saveCodeVerifier(value) {
      verifier = value;
    },
    redirectToAuthorization(value) {
      authorize = value;
    },
  };
  const transport = () =>
    new StreamableHTTPClientTransport(new URL(endpoint, origin), {
      authProvider,
    });
  const first = client();
  const initial = transport();
  try {
    await expect(first.connect(initial)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(authorize?.origin).toBe(origin);
    expect(authorize.searchParams.get("resource")).toBe(origin + endpoint);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("scope").split(" ")).toContain(
      "savia.api.read",
    );
    expect(authorize.searchParams.get("scope").split(" ")).not.toContain(
      "savia.api.write",
    );
    await member.goto(authorize.href);
    await member.getByRole("button", { name: "Autorizar acceso" }).click();
    await member.waitForURL(
      (url) => url.pathname === "/docs" && url.searchParams.has("code"),
    );
    const redirect = new URL(member.url());
    expect(redirect.searchParams.get("state")).toBe(state);
    await initial.finishAuth(redirect.searchParams.get("code"));
    expect(!!tokens?.access_token).toBe(true);
  } finally {
    await first.close();
  }
  const signedIn = client();
  try {
    await signedIn.connect(transport());
    expect((await signedIn.listTools()).tools.map((tool) => tool.name)).toEqual(
      [task.name],
    );
    const response = await signedIn.callTool({
      name: task.name,
      arguments: { recordId },
    });
    expect(response.isError).not.toBe(true);
    expect(response.content[0].text).toContain("Only this team");
    console.log(
      "Verified the MCP SDK with anonymous access, OAuth discovery, dynamic registration, PKCE, consent and a scoped record read.",
    );
  } finally {
    await signedIn.close();
  }
}
