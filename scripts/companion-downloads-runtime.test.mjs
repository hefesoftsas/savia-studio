import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
const ts = require("typescript");
const source = await readFile(
  new URL("../apps/admin/src/companion-downloads-catalog.ts", import.meta.url),
  "utf8",
);
const script =
  ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText + "\nexport default { fetch: companionDownloadsResponse };";

async function withWorker(outboundService, run) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      compatibilityDate: "2026-08-31",
      script,
      outboundService,
    }),
  );
  try {
    await run(mf);
  } finally {
    await mf.dispose();
  }
}

test("the actual Workers runtime fetches and caches the catalog without forwarding credentials", async () => {
  let calls = 0;
  await withWorker(
    (request) => {
      calls++;
      assert.equal(
        request.url,
        "https://api.github.com/repos/hefesoftsas/savia-studio/releases?per_page=30",
      );
      assert.equal(request.headers.get("authorization"), null);
      assert.equal(request.headers.get("cookie"), null);
      assert.equal(
        request.headers.get("user-agent"),
        "Savia-Companion-Downloads",
      );
      return Response.json([]);
    },
    async (mf) => {
      for (let index = 0; index < 2; index++) {
        const response = await mf.dispatchFetch(
          `https://preview.test/companion-downloads.json?v=${index}`,
          {
            headers: {
              authorization: "Bearer incoming-only",
              cookie: "session=incoming-only",
            },
          },
        );
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), []);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
      assert.equal(calls, 1);
    },
  );
});

test("the actual Workers runtime rejects upstream redirects without following them", async () => {
  let calls = 0;
  await withWorker(
    () => {
      calls++;
      return new Response(null, {
        status: 302,
        headers: { location: "https://unexpected.test/catalog" },
      });
    },
    async (mf) => {
      const response = await mf.dispatchFetch(
        "https://preview.test/companion-downloads.json",
      );
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        error: "Companion download catalog unavailable",
      });
      assert.equal(calls, 1);
    },
  );
});

test("a throttled API falls back to public metadata and caches only complete permanent URLs", async () => {
  const root = "https://github.com/hefesoftsas/savia-studio/releases";
  const tag = "companion-preview-123-1";
  const names = [
    "savia-companion-android.apk",
    "savia-companion-macos-arm64.dmg",
    "savia-companion-windows-x64.exe",
  ];
  const urls = names.map((name) => `${root}/download/${tag}/${name}`);
  const issued = new Map();
  const calls = [];
  await withWorker(
    (request) => {
      const { url, method, headers } = request;
      calls.push([method, url]);
      assert.equal(headers.get("authorization"), null);
      assert.equal(headers.get("cookie"), null);
      if (url.startsWith("https://api.github.com/"))
        return new Response(null, { status: 429 });
      if (url === root + ".atom")
        return new Response(`<feed><entry>
          <id>tag:github.com,2008:Repository/1470838962/${tag}</id>
          <updated>2026-10-03T12:00:00Z</updated>
          <link rel="alternate" href="${root}/tag/${tag}"/>
        </entry></feed>`);
      if (url === root + "/tag/" + tag)
        return new Response(
          '<span class="Label Label--warning">Pre-release</span>',
        );
      assert.equal(method, "HEAD");
      if (urls.includes(url)) {
        const index = urls.indexOf(url);
        const location = `https://release-assets.githubusercontent.com/github-production-release-asset/1470838962/11111111-1111-1111-1111-11111111111${index}?fixture=temporary`;
        issued.set(location, names[index]);
        return new Response(null, { status: 302, headers: { location } });
      }
      assert.ok(issued.has(url));
      return new Response(null, {
        headers: {
          "content-length": "125000",
          "content-disposition": `attachment; filename=${issued.get(url)}`,
        },
      });
    },
    async (mf) => {
      for (let i = 0; i < 2; i++) {
        const res = await mf.dispatchFetch(
          "https://preview.test/companion-downloads.json",
          {
            headers: {
              authorization: "Bearer fixture",
              cookie: "session=fixture",
            },
          },
        );
        assert.equal(res.status, 200);
        const text = await res.text();
        assert.ok(!text.includes("temporary"));
        const releases = JSON.parse(text);
        assert.deepEqual(releases, [
          {
            tag_name: tag,
            draft: false,
            prerelease: true,
            published_at: "2026-10-03T12:00:00Z",
            assets: names.map((name, index) => ({
              name,
              size: 125000,
              state: "uploaded",
              browser_download_url: urls[index],
            })),
          },
        ]);
      }
      assert.equal(calls.length, 9);
    },
  );
});
