export type GlobalRole = "platform_admin";
export type AgencyRole = string;

export type IdentityPrincipal = {
  id: string;
  issuer: string;
  subject: string;
  email: string;
  displayName: string;
  isActive: boolean;
  deletionStartedAt?: string | null;
  platformAdminRevoked?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AgencyMembership = {
  id: string;
  principalId: string;
  /** Compatibility alias for tenantId. */
  agencyId: number;
  tenantId?: number;
  role: AgencyRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  tenantName?: string;
  tenantSlug?: string;
};

export type TenantMembership = AgencyMembership & { tenantId: number };
export type TenantRole = AgencyRole;

export type ActorImpersonation = {
  sessionId: string;
  tenantId: number;
  expiresAt: string;
  actor: {
    id: string;
    email: string;
    displayName: string;
  };
};

export type AppActor = {
  credential?:
    | {
        kind: "personal-api-key";
        keyId: string;
        tenantId: number;
        scopes: import("./personal-api-keys").ApiKeyScope[];
      }
    | {
        kind: "companion-runner";
        expiresAt?: string;
        renewal?: import("../companion-runner/credential-renewal").RunnerRenewal;
      }
    | { kind: "oauth"; scopes: string[] }
    | { kind: "interactive" };
  principal: IdentityPrincipal;
  globalRoles: GlobalRole[];
  platformAdminSessionAfter?: string;
  /** Active commercial workspace verified for this request's tenant host. */
  workspaceTenantId?: number;
  memberships: AgencyMembership[];
  impersonation?: ActorImpersonation;
};

export type ExternalIdentity = {
  issuer: string;
  subject: string;
  email: string;
  displayName: string;
};

export class AuthenticationError extends Error {
  constructor(
    public readonly code:
      | "IDENTITY_EMAIL_CONFLICT"
      | "VERIFICATION_EMAIL_UNAVAILABLE"
      | "PASSWORD_RESET_EMAIL_UNAVAILABLE"
      | "AUTHENTICATION_REQUIRED"
      | "AUTHENTICATION_UNAVAILABLE"
      | "IMPERSONATION_EXPIRED"
      | "INSUFFICIENT_SCOPE"
      | "MFA_ENROLLMENT_REQUIRED"
      | "AUTHORIZATION_FORBIDDEN",
    message: string,
  ) {
    super(message);
  }
}

export type Authenticator = {
  recordSuccessfulUse?(actor: AppActor): Promise<void>;
  authenticate(request: Request, d1: D1Database): Promise<AppActor>;
};
