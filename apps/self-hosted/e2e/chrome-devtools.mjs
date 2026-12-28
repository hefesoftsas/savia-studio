import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { chromium } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export const webMcpFlags = [
  "--enable-features=WebMCPTesting",
  "--enable-blink-features=WebMCP,WebMCPTesting",
];

/** Debug only the temporary tenant member profile. Never attach to a user's
 * browser or expose the platform administrator's session to DevTools. */
export async function openMemberSession(browser, origin) {
  const binary = process.env.SAVIA_E2E_CHROME_DEVTOOLS_MCP_BIN;
  if (!binary) {
    const page = await browser.newPage({ baseURL: origin });
    return { page, close: () => page.close() };
  }
  assert(
    isAbsolute(binary),
    "Provide the absolute Chrome DevTools MCP binary path.",
  );
  assert.equal(process.env.SAVIA_E2E_WEBMCP, "1");
  assert(/^savia-mcp-e2e-[a-z0-9]+$/.test(process.env.SAVIA_E2E_PROJECT ?? ""));
  assert(/^http:\/\/localhost:\d+$/.test(origin));
  const home = await mkdtemp(join(tmpdir(), "savia-devtools-"));
  const profile = join(home, "chrome");
  let context;
  const close = async () => {
    try {
      await context?.close();
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 5 });
    }
  };
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chrome",
      headless: true,
      baseURL: origin,
      args: [
        ...webMcpFlags,
        "--remote-debugging-address=127.0.0.1",
        "--remote-debugging-port=0",
      ],
    });
    const page = context.pages()[0] ?? (await context.newPage());
    return {
      page,
      close,
      verify: (fixture) =>
        verifyChromeDevTools({ page, origin, binary, home, profile }, fixture),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function verifyChromeDevTools(
  { page, origin, binary, home, profile },
  { tenant, task, recordId },
) {
  assert.equal(new URL(page.url()).origin, origin);
  const endpoint = await readFile(join(profile, "DevToolsActivePort"), "utf8");
  const [port, path] = endpoint.trim().split(/\r?\n/);
  assert(/^\d+$/.test(port) && /^\/devtools\/browser\/[a-f0-9-]+$/.test(path));
  const client = new Client({ name: "savia-webmcp-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: binary,
    args: [
      "--wsEndpoint=ws://127.0.0.1:" + port + path,
      "--categoryExperimentalWebmcp",
      "--no-usage-statistics",
      "--no-performance-crux",
    ],
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: home },
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      assert(!result.isError, name + " failed.");
      return result.content
        .filter((item) => item.type === "text")
        .map((item) => item.text)
        .join("\n");
    };
    const pages = await call("list_pages");
    const selected = pages
      .split("\n")
      .find(
        (line) =>
          line.includes("(" + page.url() + ")") ||
          line.includes(": " + page.url()),
      );
    const pageId = Number(selected?.match(/^(\d+): /)?.[1]);
    assert(
      Number.isInteger(pageId),
      "The disposable Savia tab must be visible.",
    );
    const tools = await call("list_webmcp_tools", { pageId });
    const execute = async (toolName, args) => {
      assert(tools.includes(toolName), "Missing WebMCP tool " + toolName);
      const result = await call("execute_webmcp_tool", {
        pageId,
        toolName,
        input: JSON.stringify(args),
      });
      const { status, output } = JSON.parse(result);
      assert.equal(status, "Completed");
      assert.equal(output.ok, true);
      return output;
    };
    const current = await execute("savia_get_context", {});
    assert.equal(current.tenantId, tenant);
    const { operations } = await execute("savia_find_operations", {
      plugin: "custom.example-tasks",
      effect: "read",
    });
    assert(operations.some((operation) => operation.name === task.name));
    const input = {
      tenantId: tenant,
      name: task.name,
      arguments: { recordId },
    };
    const checked = await execute("savia_validate_operation", input);
    assert.equal(checked.valid, true);
    assert.equal(checked.operation.write, false);
    const result = await execute("savia_read_operation", input);
    assert(JSON.stringify(result.data).includes("Only this team"));
    console.log(
      "Verified plugin discovery, validation and read through Chrome DevTools MCP.",
    );
  } finally {
    await client.close();
  }
}
