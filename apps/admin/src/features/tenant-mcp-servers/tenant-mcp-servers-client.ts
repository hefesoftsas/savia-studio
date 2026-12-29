import type { ApiClient } from "@/api/api-client";

export type TenantMcpServer = {
  id: string;
  name: string;
  enabled: boolean;
  operations: string[];
  toolAliases?: Record<string, string>;
  url: string;
  access: "public" | "oauth";
  handle: string;
  revision: number;
};

export type TenantMcpOperation = {
  id: string;
  name: string;
  legacyName?: string;
  title?: string;
  description: string;
  group: string;
  write: boolean;
  public: boolean;
  plugin?: string;
  coreOperationId?: string;
};

export type TenantMcpPreset = {
  name: string;
  operations: string[];
  plugin: string;
};

export type TenantMcpServers = {
  servers: TenantMcpServer[];
  operations: TenantMcpOperation[];
  presets: TenantMcpPreset[];
};

export type TenantMcpServerInput = Pick<
  TenantMcpServer,
  "name" | "enabled" | "operations"
> &
  Partial<
    Pick<TenantMcpServer, "access" | "handle" | "revision" | "toolAliases">
  >;

export class TenantMcpServersClient {
  constructor(
    private api: ApiClient,
    private tenantId: number,
  ) {}

  private path(id?: string) {
    const base = `/v1/tenants/${encodeURIComponent(this.tenantId)}/mcp-servers`;
    return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
  }

  async list() {
    const response = await this.api.get<{ data: TenantMcpServers }>(
      this.path(),
    );
    return response.data;
  }

  async create(input: TenantMcpServerInput) {
    const response = await this.api.post<{ data: { id: string } }>(
      this.path(),
      input,
    );
    return response.data;
  }

  async update(id: string, input: TenantMcpServerInput) {
    const response = await this.api.put<{ data: { id: string } }>(
      this.path(id),
      input,
    );
    return response.data;
  }

  delete(id: string, revision: number) {
    return this.api.delete(this.path(id), {
      headers: { "if-match": '"' + revision + '"' },
    });
  }
}
