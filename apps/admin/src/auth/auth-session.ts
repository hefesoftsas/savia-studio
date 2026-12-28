import type { UserIdentity } from "ra-core";
import type {
  AdminResume,
  AdminResumeRoute,
} from "@savia/tenant-host/admin-resume";

export type ImpersonationState = {
  sessionId: string;
  tenantId: number;
  expiresAt: string;
  actor: {
    id: string;
    email: string;
    displayName: string;
  };
};

export type SaviaUserIdentity = UserIdentity & {
  email?: string;
  impersonation?: ImpersonationState;
};

export type TenantMembershipPermission = {
  tenantId: number;
  agencyId?: number;
  role: string;
};

export type AgencyMembershipPermission = {
  agencyId: number;
  tenantId?: number;
  role: string;
};

export type AuthPermissions = {
  canReadDocuments: boolean;
  canExecuteCommands: boolean;
  canManageIdentity: boolean;
  memberships: (AgencyMembershipPermission | TenantMembershipPermission)[];
};

export type CallbackResult = {
  returnOrigin?: string;
  returnRoute?: AdminResumeRoute;
  returnBookingQuery?: string;
  returnStudioQuery?: string;
};

/** A superseded request cannot revoke a newer session or grant offline access. */
export class StaleIdentityError extends Error {
  constructor() {
    super("The authenticated session changed during the identity read.");
  }
}

export class OAuthCallbackError extends Error {
  constructor(
    message: string,
    readonly retryHref: string,
  ) {
    super(message);
  }
}

export interface AuthSession {
  login(destination?: AdminResume): Promise<void>;
  logout(): Promise<string>;
  getAuthorizeUrl(): string;
  handleCallback(): Promise<CallbackResult | void>;
  getAccessToken(): Promise<string | null>;
  getIdentity(options?: { waitForAvatar?: boolean }): Promise<UserIdentity>;
  getPermissions(): Promise<AuthPermissions>;
  /** Start network identity reads through the scoped lease check. */
  readonly needsIdentityVerification?: boolean;
  checkSession(): Promise<void>;
  checkOfflineLease?(
    principalId: string,
    permissions?: AuthPermissions,
  ): Promise<void>;
  clearSession(): Promise<void>;
}
