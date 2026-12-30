import type { RequestCachePolicy } from "./request-cache";

export interface Variable {
  key: string;
  value: string;
  secret: boolean;
  required?: boolean;
  configured?: boolean;
  overridden?: boolean;
  hasPlatformDefault?: boolean;
  inheritedSecret?: true;
}
export interface Step {
  id: string;
  name: string;
  url: string;
  method: string;
  connectionId?: string;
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
  sourcePath?: string;
  cache?: RequestCachePolicy;
  pre: string;
  post: string;
}
export interface Flow {
  folderPath?: string;
  provider?: string;
  kind?: string;
  resultPrefix?: string;
  allowedOrigins?: string[];
  customized?: boolean;
  missingTemplateVariables?: Array<{ key: string; secret: boolean }>;
  id: string;
  name: string;
  description: string;
  steps: Step[];
  variables: Variable[];
  input: Record<string, string>;
}
export interface Trace {
  stepId?: string;
  startedAt?: string;
  endedAt?: string;
  usedVariables?: string[];
  dependencyStepIds?: string[];
  producedVariables?: string[];
  /** Names of mapped outputs available for protected inspection in mock debug. */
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
  scenarioApplied?: boolean;
  httpStatus?: number;
  responseJson?: unknown;
  extracted?: string[];
  error?: string;
  cacheStatus?: "hit" | "miss" | "coalesced" | "bypass";
  cacheAgeMs?: number;
}
export interface Run {
  durationMs?: number;
  retries?: number;
  id: string;
  flowId: string;
  mode: "mock" | "live";
  status: string;
  createdAt: string;
  versionId: string | null;
  environment?: "development" | "test" | "production";
  steps: Trace[];
  result: Record<string, unknown> | null;
  error?: string;
}
