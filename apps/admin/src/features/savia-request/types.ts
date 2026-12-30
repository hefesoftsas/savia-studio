export type FlowSummary = {
  lastRun?: { mode: string; status: string; createdAt: string };
  id: string;
  name: string;
  folderPath?: string;
  customized?: boolean;
  steps: Array<{ id: string; name: string; method: string }>;
};

export type RequestVariable = {
  key: string;
  value: string;
  secret: boolean;
  required?: boolean;
  configured?: boolean;
  overridden?: boolean;
  hasPlatformDefault?: boolean;
  inheritedSecret?: true;
  draft?: {
    id: string;
    originalKey?: string;
    originalSecretConfigured?: boolean;
  };
};

export function hasRenamedVariableKey(variable: RequestVariable): boolean {
  const originalKey = variable.draft?.originalKey;
  return originalKey !== undefined && originalKey !== variable.key;
}

export type RequestStep = {
  connectionId?: string;
  id: string;
  name: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  bodyType?: string;
  mock?: {
    status: number;
    body: string;
    contentType: "application/json" | "text/plain" | "application/xml";
  };
  outputs?: Array<{ path: string; key: string }>;
  oauth?: {
    authorizationUrl?: string;
    redirectUri?: string;
    tokenUrl: string;
    clientIdKey: string;
    clientSecretKey: string;
    scope?: string;
  };
  checks?: Array<{
    kind: "exists" | "equals" | "status";
    path: string;
    expected: string;
  }>;
  auth?: { username: string; password: string };
  cache?: {
    enabled: boolean;
    ttlSeconds: number;
    scope: "public" | "tenant" | "connection";
  };
  sourcePath?: string;
  pre: string;
  post: string;
};

export type RequestFlow = Omit<FlowSummary, "steps"> & {
  description: string;
  provider?: string;
  kind?: string;
  resultPrefix?: string;
  allowedOrigins?: string[];
  customized?: boolean;
  hasPlatformDefault?: boolean;
  input: Record<string, string>;
  variables: RequestVariable[];
  missingTemplateVariables?: Array<{ key: string; secret: boolean }>;
  versions: Array<{ id: string; created_at: string }>;
  steps: RequestStep[];
};

export type RequestTrace = {
  stepId?: string;
  startedAt?: string;
  endedAt?: string;
  usedVariables?: string[];
  dependencyStepIds?: string[];
  producedVariables?: string[];
  inspectedVariables?: string[];
  publicMockValues?: Record<string, string | number | boolean>;
  debug?: {
    method: string;
    origin: string;
    headerNames: string[];
    requestBytes: number;
    responseBytes: number;
    contentType: string;
    headersMs: number;
  };
  media?: { type: string; base64: string };
  textPreview?: string;
  name: string;
  status: string;
  durationMs: number;
  httpStatus?: number;
  cacheStatus?: "hit" | "miss" | "coalesced" | "bypass";
  cacheAgeMs?: number;
  responseJson?: unknown;
  extracted?: string[];
  error?: string;
};

export type RequestRun = {
  id: string;
  flowId: string;
  mode: "mock" | "live";
  status: string;
  createdAt: string;
  versionId: string | null;
  environment?: "development" | "test" | "production";
  steps: RequestTrace[];
  result: Record<string, unknown> | null;
  error?: string;
};

export type RequestRunDetail = { run: RequestRun; flow: RequestFlow };

export type BundleFlowState =
  "current" | "customized" | "outdated" | "hidden" | "not-installed";

export type BundleStatus = {
  id: string;
  currentVersion: string;
  installedVersion: string | null;
  updateAvailable: boolean;
  flows: Array<{ flowId: string; state: BundleFlowState }>;
  summary: Record<BundleFlowState, number>;
};

export type BundleSyncInput = { flowIds?: string[]; force?: boolean };

export type BundleSyncResult = {
  id: string;
  version: string;
  updated: string[];
  installed: string[];
  skippedCustomized: string[];
  hidden: string[];
  variablesAdded: number;
};
