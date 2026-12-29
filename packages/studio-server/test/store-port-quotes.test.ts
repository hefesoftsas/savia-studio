import { pluginStoreManifestSchema } from "@savia/studio-shared/plugin-store";
import { migrationStatements } from "./migration-statements";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudioPlatform, type StudioTestPlatform } from "./platform";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createStudioApp } from "../src/index";
import { ExtensionConnectionRepository } from "../src/extension-connections";
import { ExtensionSettingsRepository } from "../src/extension-settings";
import { isExtensionAvailable } from "../src/extensions";

// Match the hosted manifests exactly, even when older releases remain on disk.
function packedPort(name: "quotes" | "quotes-ui") {
  const source = new URL(
    `../../../store-ports/${name}/savia-extension.json`,
    import.meta.url,
  );
  if (!existsSync(source)) return null;
  const manifest = pluginStoreManifestSchema.parse(
    JSON.parse(readFileSync(source, "utf8")),
  );
  return {
    manifest,
    zip: new URL(
      `../../../dist/plugin-store/${manifest.id}-${manifest.version}.store.zip`,
      import.meta.url,
    ),
  };
}

const ui = packedPort("quotes-ui");
// The original standalone fixture can also be supplied without hosted sources.
const ARTIFACT =
  ui?.zip ??
  new URL(
    "../../../dist/plugin-store/custom.quotes-ui-1.0.1.store.zip",
    import.meta.url,
  );
const hasArtifact = existsSync(ARTIFACT);
const maybe = hasArtifact ? it : it.skip;

let platform: StudioTestPlatform;

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

// Imita a savia-request: devuelve un run mock con éxito.
const seenUrls: string[] = [];
const saviaRequestService = {
  fetch: (async (request: Request) => {
    seenUrls.push(request.url);
    return Response.json({
      status: "success",
      result: {
        quoteNumber: "SIM-SAMPLE-PRODUCTO-8",
        premiumTotal: "1500000",
        currency: "COP",
        simulated: true,
      },
    });
  }) as typeof fetch,
};

function app(tenant: string) {
  const isActive = (tenantId: string, extensionId: string) =>
    isExtensionAvailable(platform.env.DB, tenantId, extensionId, undefined);
  return createStudioApp(tenant, {
    seedObjects: [],
    principalId: "user-q",
    connectionRepository: new ExtensionConnectionRepository(platform.env.DB, {
      encryptionKey,
      isExtensionActive: isActive,
    }),
    settingsRepository: new ExtensionSettingsRepository(platform.env.DB, {
      isExtensionActive: isActive,
    }),
    saviaRequestService,
  });
}

async function call(
  tenant: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const response = await app(tenant).request(
    "http://localhost/api" + path,
    {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    platform.env,
  );
  const text = await response.text();
  return {
    status: response.status,
    json: (text ? JSON.parse(text) : null) as any,
  };
}

async function uploadZip(tenant: string, artifact: URL) {
  const zip = readFileSync(artifact);
  const form = new FormData();
  form.set(
    "file",
    new File([zip as BlobPart], artifact.pathname.split("/").at(-1)!, {
      type: "application/zip",
    }),
  );
  const response = await app(tenant).request(
    "http://localhost/api/plugin-store/upload",
    { method: "POST", body: form },
    platform.env,
  );
  const text = await response.text();
  expect(response.status, text).toBe(200);
}

async function uploadRealZip(tenant: string) {
  await uploadZip(tenant, ARTIFACT);
  if (!ui?.manifest.requires.length) return;
  const required = packedPort("quotes");
  if (!required || !existsSync(required.zip)) {
    throw new Error(
      "Pack store-ports/quotes before testing the quotes-ui port",
    );
  }
  expect(ui.manifest.requires).toEqual([required.manifest.id]);
  const blocked = await call(
    tenant,
    "/extensions/custom.quotes-ui/install",
    "POST",
  );
  expect(blocked.status).toBe(409);
  expect(blocked.json.error).toContain(required.manifest.id);
  await uploadZip(tenant, required.zip);
  const installed = await call(
    tenant,
    `/extensions/${required.manifest.id}/install`,
    "POST",
  );
  expect(installed.status, JSON.stringify(installed.json.error)).toBe(200);
}

beforeAll(async () => {
  platform = await createStudioPlatform();
  for (const file of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync(`migrations/${file}`, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
});

afterAll(async () => {
  await platform?.dispose();
});

describe("port real custom.quotes-ui con ejecución nativa", () => {
  maybe(
    "ejecuta quote sin delegar al release.",
    async () => {
      const tenant = "quotes-native-demo";
      await uploadRealZip(tenant);
      expect(
        (await call(tenant, "/extensions/custom.quotes-ui/install", "POST"))
          .status,
      ).toBe(200);

      const settings = await call(
        tenant,
        "/extensions/custom.quotes-ui/settings",
      );
      expect(settings.status).toBe(200);
      expect(settings.json.data.value.products.length).toBeGreaterThan(10);

      const quote = await call(
        tenant,
        "/extensions/custom.quotes-ui/actions/quote",
        "POST",
        {
          input: {
            mode: "mock",
            flowId: "sample-producto-8",
            quoteInput: {
              vehicle: {
                plate: "TESTCAR",
                referenceCode: "00000000",
                productionYear: 2024,
                isNew: false,
                circulationCity: "11001",
                accessoriesValue: 0,
                declaredValue: 50000000,
              },
              applicant: {
                documentType: "CC",
                documentNumber: "0000000000",
                firstName: "PERSONA",
                surname: "SIMULADA",
                gender: "F",
                birthDate: "1990-01-01",
                city: "11001",
                address: "CALLE 1",
                phone: "3000000000",
                email: "demo@example.invalid",
              },
            },
          },
        },
      );
      expect(quote.status).toBe(201);
      expect(quote.json.data.output).toMatchObject({
        type: "quote",
        provider: "SAMPLE",
        status: "success",
        data: { quoteNumber: "SIM-SAMPLE-PRODUCTO-8", simulated: true },
      });
      expect(seenUrls.at(-1)).toContain("/api/flows/sample-producto-8/runs");
    },
    60000,
  );

  maybe("exige servicio savia-request inyectado.", async () => {
    const tenant = "quotes-native-noservice";
    await uploadRealZip(tenant);
    const installed = await call(
      tenant,
      "/extensions/custom.quotes-ui/install",
      "POST",
    );
    expect(installed.status).toBe(200);
    const isActive = (tenantId: string, extensionId: string) =>
      isExtensionAvailable(platform.env.DB, tenantId, extensionId, undefined);
    const bare = createStudioApp(tenant, {
      seedObjects: [],
      principalId: "user-q",
      connectionRepository: new ExtensionConnectionRepository(platform.env.DB, {
        encryptionKey,
        isExtensionActive: isActive,
      }),
      settingsRepository: new ExtensionSettingsRepository(platform.env.DB, {
        isExtensionActive: isActive,
      }),
    });
    const response = await bare.request(
      "http://localhost/api/extensions/custom.quotes-ui/actions/quote",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: {
            mode: "mock",
            flowId: "sample-producto-8",
            quoteInput: {
              vehicle: {
                plate: "TESTCAR",
                referenceCode: "00000000",
                productionYear: 2024,
                isNew: false,
                circulationCity: "11001",
                accessoriesValue: 0,
                declaredValue: 50000000,
              },
              applicant: {
                documentType: "CC",
                documentNumber: "0000000000",
                firstName: "PERSONA",
                surname: "SIMULADA",
                gender: "F",
                birthDate: "1990-01-01",
                city: "11001",
                address: "CALLE 1",
                phone: "3000000000",
                email: "demo@example.invalid",
              },
            },
          },
        }),
      },
      platform.env,
    );
    expect(response.status).toBe(502);
  });
});
