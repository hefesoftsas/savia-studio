import { describe, expect, it } from "vitest";
import {
  generateRequestCode,
  importCurl,
  importOpenApi,
  importPostman,
  safeUrl,
} from "./request-transfer-core";

describe("request transfer", () => {
  it("filters sensitive query values from relative URLs too", () => {
    expect(safeUrl("/items?token=secret&page=2")).toEqual({
      url: "/items?page=2",
      removed: 1,
    });
  });

  it("parses cURL without executing shell syntax and removes credentials", () => {
    const result = importCurl(
      "curl -X POST -H 'Authorization: Bearer topsecret' -H 'content-type: application/json' --data-raw '{\"name\":\"Ada\",\"password\":\"secret\"}' 'https://api.example.test/items?api_key=abc&limit=3'",
    );
    expect(result.steps[0]).toMatchObject({
      method: "POST",
      url: "https://api.example.test/items?limit=3",
      headers: { "content-type": "application/json" },
      body: '{\n  "name": "Ada"\n}',
    });
    expect(result.skipped.length).toBeGreaterThan(0);
    expect(() => importCurl("curl $(whoami) https://example.test")).toThrow(
      /shell/,
    );
  });

  it("imports cURL GET data into the query regardless of option order", () => {
    for (const command of [
      "curl -G --data 'q=two words' https://example.test/search?limit=2",
      "curl --data-urlencode 'q=two words' --get https://example.test/search?limit=2",
    ]) {
      const step = importCurl(command).steps[0]!;
      expect(step.method).toBe("GET");
      expect(step.url).toBe("https://example.test/search?limit=2&q=two+words");
      expect(step.body).toBe("");
    }
  });

  it("combines repeated cURL data fields instead of silently dropping earlier data", () => {
    const step = importCurl(
      "curl -d 'first=1' --data 'second=2' https://example.test/submit",
    ).steps[0]!;
    expect(step.method).toBe("POST");
    expect(step.body).toBe("first=1&second=2");
  });

  it("imports nested Postman items while excluding auth and sensitive data", () => {
    const result = importPostman(
      JSON.stringify({
        info: {
          schema:
            "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        item: [
          {
            name: "group",
            item: [
              {
                name: "List",
                request: {
                  method: "GET",
                  url: {
                    raw: "https://example.test/?token=abc",
                    query: [{ key: "q", value: "x" }],
                  },
                  header: [{ key: "X-Api-Key", value: "secret" }],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].url).toBe("https://example.test/?q=x");
    expect(result.steps[0].headers).toEqual({});
  });

  it("imports OpenAPI operations with parameters and sanitizes JSON examples", () => {
    const result = importOpenApi(
      JSON.stringify({
        openapi: "3.0.0",
        servers: [{ url: "https://example.test/v1" }],
        paths: {
          "/items/{id}": {
            get: {
              summary: "Read item",
              parameters: [
                { name: "id", in: "path", schema: { default: "42" } },
                { name: "expand", in: "query", example: "owner" },
              ],
            },
            post: {
              requestBody: {
                content: { "application/json": { example: { password: "x" } } },
              },
            },
          },
        },
      }),
    );
    expect(result.steps.map(({ method, url }) => [method, url])).toEqual([
      ["GET", "https://example.test/v1/items/42?expand=owner"],
      ["POST", "https://example.test/v1/items/{{id}}"],
    ]);
    expect(result.steps[1]?.body).toBe("{}");
    expect(result.steps[1]?.bodyType).toBe("json");
    expect(result.skipped.join(" ")).toContain("credencial");
  });

  it("imports YAML OpenAPI and safely resolves local parameter and body references", () => {
    const result = importOpenApi(`openapi: 3.0.3
servers:
  - url: https://example.test/v1
components:
  schemas:
    ItemId:
      type: string
      default: "42"
  parameters:
    ItemId:
      name: id
      in: path
      schema:
        $ref: '#/components/schemas/ItemId'
  requestBodies:
    CreateItem:
      content:
        application/json:
          example:
            name: Ada
            password: private
paths:
  /items/{id}:
    parameters:
      - $ref: '#/components/parameters/ItemId'
    get:
      summary: Read item
    post:
      requestBody:
        $ref: '#/components/requestBodies/CreateItem'
`);
    expect(result.steps.map(({ method, url }) => [method, url])).toEqual([
      ["GET", "https://example.test/v1/items/42"],
      ["POST", "https://example.test/v1/items/42"],
    ]);
    expect(result.steps[1]?.body).toContain('"name": "Ada"');
    expect(result.steps[1]?.body).not.toContain("private");
  });

  it("skips remote and circular OpenAPI references without fetching them", () => {
    const remote = importOpenApi(`openapi: 3.0.3
paths:
  /users:
    get:
      parameters:
        - $ref: https://attacker.example/credential.yaml
`);
    expect(remote.steps).toHaveLength(1);
    expect(remote.skipped.join(" ")).toContain("remota no admitida");
    const circular = importOpenApi(`openapi: 3.0.3
components:
  parameters:
    A: { $ref: '#/components/parameters/B' }
    B: { $ref: '#/components/parameters/A' }
paths:
  /users:
    get:
      parameters:
        - $ref: '#/components/parameters/A'
`);
    expect(circular.steps).toHaveLength(1);
    expect(circular.skipped.join(" ")).toContain("circular");
  });

  it("generates cURL, Python, and JavaScript without credentials", () => {
    const step = {
      id: "1",
      name: "Read",
      url: "https://example.test?token=secret",
      method: "GET",
      headers: { Authorization: "Bearer secret", accept: "application/json" },
      body: "",
      bodyType: "none",
      pre: "",
      post: "",
    };
    for (const format of ["curl", "python", "javascript"] as const) {
      const code = generateRequestCode(step, format);
      expect(code).not.toContain("secret");
      expect(code).not.toContain("Authorization");
    }
  });
});

it("round trips generated multiline cURL and never includes inline user credentials in diagnostics", () => {
  const result = importCurl(
    "curl -u account:private https://example.test/items",
  );
  expect(JSON.stringify(result)).not.toContain("private");
  expect(
    importCurl(generateRequestCode(result.steps[0]!, "curl")).steps[0]?.url,
  ).toBe("https://example.test/items");
});

it("preserves HEAD and removes credentials from repeated query fields", () => {
  const result = importCurl(
    "curl -I -G -d 'token=hidden' -d 'id=1' -d 'id=2' https://example.test/items",
  );
  expect(result.steps[0]).toMatchObject({
    method: "HEAD",
    url: "https://example.test/items?id=1&id=2",
    body: "",
  });
  expect(JSON.stringify(result)).not.toContain("hidden");
});
