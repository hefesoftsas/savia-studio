import type { UserIdentity } from "ra-core";
import type { TenantBranding } from "@savia/tenant-host/branding";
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

export const IMPERSONATION_CHANNEL_NAME = "savia:impersonation";
export const IMPERSONATION_STORAGE_KEY = "savia:impersonation-changed";

const localImpersonationStamps = new Set<string>();

export function isLocalImpersonationStamp(stamp: unknown): boolean {
  return typeof stamp === "string" && localImpersonationStamps.has(stamp);
}

export function broadcastImpersonationChange(): void {
  if (typeof window === "undefined") return;
  const stamp = `${Date.now()}-${Math.random()}`;
  if (localImpersonationStamps.size >= 20) localImpersonationStamps.clear();
  localImpersonationStamps.add(stamp);
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(IMPERSONATION_CHANNEL_NAME);
      channel.postMessage({ type: "changed", stamp });
      channel.close();
    }
  } catch {
    // Fall back to storage notification below.
  }
  try {
    window.localStorage.setItem(IMPERSONATION_STORAGE_KEY, stamp);
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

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
  readonly code?: string;
  readonly status?: number;
  readonly branding?: TenantBranding;

  constructor(
    message: string,
    readonly retryHref: string,
    details: { code?: string; status?: number; branding?: TenantBranding } = {},
  ) {
    super(message);
    this.code = details.code;
    this.status = details.status;
    this.branding = details.branding;
  }
}

export interface AuthSession {
  /** The session has already started a verified host change or a reload. */
  readonly workspaceNavigationPending?: boolean;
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
