import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { BetterAuthOAuthSession } from "@/auth/better-auth-oauth-session";
import { createReactAdminAuthProvider } from "@/auth/react-admin-auth-provider";
import { REQUEST_TIMEOUT_MS } from "@/api/request-timeout";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLocalSession,
  clearSessionCache,
  readVerificationScope,
  readWorkspaceMetadata,
  removeWorkspaceMetadata,
  removeWorkspacePluginMetadata,
  writeWorkspaceMetadata,
} from "./session";
import type { AuthSession } from "@/auth/auth-session";
const permissions = {
  canReadDocuments: true,
  canExecuteCommands: true,
  canManageIdentity: false,
  memberships: [{ agencyId: 1, role: "operator" }],
};
function remote() {
  return {
    getIdentity: vi.fn().mockResolvedValue({ id: "a", fullName: "A" }),
    getPermissions: vi.fn().mockResolvedValue(permissions),
    checkSession: vi.fn().mockResolvedValue(undefined),
    clearSession: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    getAuthorizeUrl: () => "/login",
    getAccessToken: vi.fn(),
    handleCallback: vi.fn(),
  } as unknown as AuthSession;
}
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await clearSessionCache("test");
});
describe("offline workspace session lease", () => {
  it.each([
    [403, "TENANT_HOST_MISMATCH"],
    [401, "IMPERSONATION_EXPIRED"],
  ] as const)(
    "preserves a pending %s navigation through React Admin's automatic logout",
    async (status, code) => {
      const apiUrl = "https://north.savia-preview.hefesoft.com";
      const navigation = {
        currentUrl: () => apiUrl + "/#/users",
        redirect: vi.fn(),
        replace: vi.fn(),
        reload: vi.fn(),
      };
      const fetcher = vi.fn(async () =>
        Response.json(
          { error: { code }, expectedHost: "savia-preview.hefesoft.com" },
          { status },
        ),
      );
      const remote = new BetterAuthOAuthSession({
        apiUrl,
        navigation,
        fetcher,
      });
      const session = createLocalSession(remote, "test");
      const onLogout = vi.fn();
      const provider = createReactAdminAuthProvider(session, { onLogout });
      expect(session.workspaceNavigationPending).toBe(false);
      await expect(provider.checkAuth({})).rejects.toMatchObject({ code });
      expect(session.workspaceNavigationPending).toBe(true);
      // The required-auth catch-all calls logout without the checkAuth error.
      await expect(provider.logout({})).resolves.toBe(false);
      await provider.login({});
      expect(onLogout).not.toHaveBeenCalled();
      expect(navigation.redirect).not.toHaveBeenCalled();
      if (status === 403)
        expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(
          "https://savia-preview.hefesoft.com/#/users",
        );
      else expect(navigation.reload).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  async function refreshFailure(response?: Response): Promise<unknown> {
    vi.useFakeTimers();
    try {
      const api = new BetterAuthOAuthSession({
        apiUrl: "http://127.0.0.1:8787",
        fetcher: vi.fn(() =>
          response
            ? Promise.resolve(response)
            : new Promise<Response>(() => {}),
        ),
      });
      const result = api.checkSession().then(
        () => undefined,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      return await result;
    } finally {
      vi.useRealTimers();
    }
  }

  it.each([400, 401, 403])(
    "revokes the lease when HTTP %i arrives with a stalled body",
    async (status) => {
      await createLocalSession(remote(), "test").checkSession();
      const error = await refreshFailure(
        new Response(new ReadableStream({ start() {} }), { status }),
      );
      expect(error).toMatchObject({ status });
      const denied = remote();
      vi.mocked(denied.checkSession).mockRejectedValue(error);
      await expect(
        createLocalSession(denied, "test").checkSession(),
      ).rejects.toBe(error);
      const offline = remote();
      vi.mocked(offline.checkSession).mockRejectedValue(
        new TypeError("Failed to fetch"),
      );
      await expect(
        createLocalSession(offline, "test").checkSession(),
      ).rejects.toBeDefined();
    },
  );

  it.each(["broken", "offline message"])(
    "keeps HTTP denial authoritative with a %s body",
    async (body) => {
      const response =
        body === "broken"
          ? new Response(
              new ReadableStream({
                start(controller) {
                  controller.error(new TypeError("Failed to fetch"));
                },
              }),
              { status: 403 },
            )
          : Response.json(
              { error: { message: "Failed to fetch" } },
              { status: 403 },
            );
      const error = await refreshFailure(response);
      expect(error).toMatchObject({ status: 403 });
      await createLocalSession(remote(), "test").checkSession();
      const denied = remote();
      vi.mocked(denied.checkSession).mockRejectedValue(error);
      await expect(
        createLocalSession(denied, "test").checkSession(),
      ).rejects.toBe(error);
    },
  );

  it.each([true, false])(
    "uses a transport timeout only with a valid lease (%s)",
    async (hasLease) => {
      if (hasLease) await createLocalSession(remote(), "test").checkSession();
      const error = await refreshFailure();
      const unavailable = remote();
      vi.mocked(unavailable.checkSession).mockRejectedValue(error);
      const result = createLocalSession(unavailable, "test").checkSession();
      if (hasLease) await expect(result).resolves.toBeUndefined();
      else await expect(result).rejects.toBeDefined();
    },
  );

  it("does not extend a lease after a timeout", async () => {
    await createLocalSession(remote(), "test").checkSession();
    const now = Date.now();
    const error = await refreshFailure();
    const unavailable = remote();
    vi.mocked(unavailable.checkSession).mockRejectedValue(error);
    await expect(
      createLocalSession(unavailable, "test").checkSession(),
    ).resolves.toBeUndefined();
    vi.spyOn(Date, "now").mockReturnValue(now + 12 * 60 * 60 * 1000);
    await expect(
      createLocalSession(unavailable, "test").checkSession(),
    ).rejects.toBeDefined();
  });

  it("restores provisioned identity offline without persisting tokens", async () => {
    const session = createLocalSession(remote(), "test");
    await session.checkSession();
    const next = remote();
    vi.mocked(next.checkSession).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    vi.mocked(next.getIdentity).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    vi.mocked(next.getPermissions).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const restored = createLocalSession(next, "test");
    await expect(restored.checkSession()).resolves.toBeUndefined();
    expect((await restored.getIdentity()).id).toBe("a");
    expect(await restored.getPermissions()).toEqual(permissions);
  });
  it("does not turn a rejected server session into offline access", async () => {
    await createLocalSession(remote(), "test").checkSession();
    const next = remote();
    vi.mocked(next.checkSession).mockRejectedValue({ status: 401 });
    await expect(
      createLocalSession(next, "test").checkSession(),
    ).rejects.toEqual({ status: 401 });
    vi.mocked(next.checkSession).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    await expect(
      createLocalSession(next, "test").checkSession(),
    ).rejects.toBeDefined();
  });
  it("explicit logout invalidates offline access", async () => {
    const session = createLocalSession(remote(), "test");
    await session.checkSession();
    await session.clearSession();
    const next = remote();
    vi.mocked(next.checkSession).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    await expect(
      createLocalSession(next, "test").checkSession(),
    ).rejects.toBeDefined();
  });

  it.each(["the same tab", "another tab"])(
    "rejects an offline lease whose online verification completes after logout in %s",
    async (tab) => {
      const api = remote();
      let enteredVerification!: () => void;
      const verifying = new Promise<void>((resolve) => {
        enteredVerification = resolve;
      });
      let finishVerification!: () => void;
      const proof = () =>
        new Promise<void>((resolve) => {
          finishVerification = resolve;
          enteredVerification();
        });
      const session = createLocalSession(api, "test", proof);
      const verification = session.checkSession().then(
        () => "accepted",
        () => "invalidated",
      );
      await verifying;

      const signingOut =
        tab === "the same tab" ? session : createLocalSession(remote(), "test");
      await signingOut.logout();
      finishVerification();

      expect(await verification).toBe("invalidated");
      const offline = remote();
      vi.mocked(offline.checkSession).mockRejectedValue(
        new TypeError("Failed to fetch"),
      );
      await expect(
        createLocalSession(offline, "test").checkSession(),
      ).rejects.toThrow("Conecta para verificar");
    },
  );

  it("preserves a new session when verification from before logout fails late", async () => {
    const api = remote();
    let failOldProof!: (reason: Error) => void;
    const oldProof = new Promise<void>((_, reject) => (failOldProof = reject));
    const proof = vi
      .fn()
      .mockReturnValueOnce(oldProof)
      .mockResolvedValue(undefined);
    const session = createLocalSession(api, "test", proof);
    const oldCheck = session.checkSession().catch(() => undefined);
    await vi.waitFor(() => expect(proof).toHaveBeenCalledOnce());

    await session.clearSession();
    vi.mocked(api.getIdentity).mockResolvedValue({ id: "b", fullName: "B" });
    await session.handleCallback();
    failOldProof(new Error("Old session was rejected"));
    await oldCheck;

    const offline = remote();
    vi.mocked(offline.getIdentity).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const restored = createLocalSession(offline, "test");
    await expect(restored.getIdentity()).resolves.toMatchObject({ id: "b" });
  });

  it.each(["succeeds", "fails", "loses connectivity"])(
    "preserves a newer tab's lease when an older authentication check %s after logout",
    async (outcome) => {
      const api = remote();
      let finishCheck!: () => void;
      vi.mocked(api.checkSession).mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            finishCheck = () => {
              if (outcome === "succeeds") resolve();
              else if (outcome === "loses connectivity")
                reject(new TypeError("Failed to fetch"));
              else reject(new Error("Previous session rejected"));
            };
          }),
      );
      const oldTab = createLocalSession(api, "test");
      const staleCheck = oldTab.checkSession().then(
        () => "accepted",
        () => "invalidated",
      );
      await vi.waitFor(() => expect(api.checkSession).toHaveBeenCalledOnce());

      const next = remote();
      const newTab = createLocalSession(next, "test");
      await newTab.logout();
      vi.mocked(next.getIdentity).mockResolvedValue({ id: "b", fullName: "B" });
      await newTab.handleCallback();
      finishCheck();

      expect(await staleCheck).toBe("invalidated");
      const offline = remote();
      vi.mocked(offline.getIdentity).mockRejectedValue(
        new TypeError("Failed to fetch"),
      );
      await expect(
        createLocalSession(offline, "test").getIdentity(),
      ).resolves.toMatchObject({ id: "b" });
    },
  );
});

it.each(["success", "denial", "offline"])(
  "keeps a concurrently installed owner when the first verification returns %s without a logout",
  async (result) => {
    const api = remote();
    let finish!: () => void;
    vi.mocked(api.checkSession).mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = () => {
            if (result === "success") resolve();
            else if (result === "denial")
              reject(Object.assign(new Error("Denied"), { status: 403 }));
            else reject(new TypeError("Failed to fetch"));
          };
        }),
    );
    const first = createLocalSession(api, "test")
      .checkSession()
      .catch((error: unknown) => error);
    await vi.waitFor(() => expect(api.checkSession).toHaveBeenCalledOnce());
    const next = remote();
    vi.mocked(next.getIdentity).mockResolvedValue({ id: "b", fullName: "B" });
    await createLocalSession(next, "test").checkSession();
    const current = await readVerificationScope("test");
    finish();
    expect(await first).toBeInstanceOf(Error);
    expect(await readVerificationScope("test")).toBe(current);
    const offline = createLocalSession(remote(), "test");
    await expect(offline.checkOfflineLease?.("b")).resolves.toBeUndefined();
    await expect(offline.checkOfflineLease?.("a")).rejects.toThrow();
  },
);

it("allows two tabs to provision the same owner and permissions together", async () => {
  const api = remote();
  let finish!: () => void;
  vi.mocked(api.checkSession).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const first = createLocalSession(api, "test").checkSession();
  await vi.waitFor(() => expect(api.checkSession).toHaveBeenCalledOnce());
  await createLocalSession(remote(), "test").checkSession();
  finish();
  await expect(first).resolves.toBeUndefined();
});

it("never shares a pre-revocation identity request with a later session check", async () => {
  let release!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const identity = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockImplementation(async () => Response.json({}, { status: 403 }));
  const api = new BetterAuthOAuthSession({
    apiUrl: "http://127.0.0.1:8787",
    fetcher: async (input) => {
      if (String(input).endsWith("/refresh"))
        return Response.json({
          access_token: "test",
          token_type: "Bearer",
          expires_in: 300,
          scope: "savia.api.read",
        });
      if (String(input).endsWith("/identity/me")) return identity();
      return Response.json({ user: {} });
    },
  });
  const session = createLocalSession(api, "test", (scope) =>
    api.verifySession(scope),
  );
  const pending = session.checkSession().catch((error: unknown) => error);
  await vi.waitFor(() => expect(identity).toHaveBeenCalledOnce());
  await clearSessionCache("test");
  const renewed = session.checkSession().catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(identity).toHaveBeenCalledTimes(2));
    expect(await renewed).toMatchObject({ status: 403 });
  } finally {
    release(
      Response.json({ data: { id: "a", attributes: { displayName: "A" } } }),
    );
  }
  expect(await pending).toBeInstanceOf(Error);
  await expect(session.checkOfflineLease?.("a")).rejects.toThrow();
});

it("revokes a warm lease when a standalone permission read is denied", async () => {
  await createLocalSession(remote(), "test").checkSession();
  const api = new BetterAuthOAuthSession({
    apiUrl: "http://127.0.0.1:8787",
    fetcher: async (input) =>
      String(input).endsWith("/refresh")
        ? Response.json({
            access_token: "test",
            token_type: "Bearer",
            expires_in: 300,
            scope: "savia.api.read savia.api.write",
          })
        : Response.json({ error: "Server denied access" }, { status: 403 }),
  });
  const session = createLocalSession(api, "test", (scope) =>
    api.verifySession(scope),
  );
  await expect(session.getPermissions()).rejects.toMatchObject({ status: 403 });
  await expect(session.checkOfflineLease?.("a")).rejects.toThrow();
});

it("keeps authenticated online sessions working when IndexedDB writes fail", async () => {
  const api = remote();
  const failure = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(() => {
      throw new DOMException("Disk full", "QuotaExceededError");
    });
  const session = createLocalSession(api, "test");
  await expect(session.checkSession()).resolves.toBeUndefined();
  await expect(session.handleCallback()).resolves.toBeUndefined();
  expect(api.clearSession).not.toHaveBeenCalled();
  failure.mockRestore();
});
it("still clears the remote session when IndexedDB revocation fails", async () => {
  const api = remote();
  const session = createLocalSession(api, "test");
  await session.checkSession();
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("Unavailable", "UnknownError");
  });
  vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(() => {
    throw new DOMException("Unavailable", "UnknownError");
  });
  await expect(session.clearSession()).resolves.toBeUndefined();
  expect(api.clearSession).toHaveBeenCalled();
});

it("does not renew or bypass an expired lease when remote checkSession silently uses cached credentials", async () => {
  const api = remote();
  const proof = vi.fn().mockResolvedValue(undefined);
  const session = createLocalSession(api, "test", proof);
  await session.checkSession();
  proof.mockRejectedValue(new TypeError("Failed to fetch"));
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60 * 60 * 1000);
  await expect(session.checkOfflineLease?.("a")).resolves.toBeUndefined();
  await expect(session.checkOfflineLease?.("other")).rejects.toThrow(
    "La sesión cambió",
  );
  expect(proof).toHaveBeenCalledTimes(1);
  await expect(session.checkSession()).resolves.toBeUndefined();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
  await expect(session.checkOfflineLease?.("a")).rejects.toThrow(
    "Conecta para verificar",
  );
  await expect(session.checkSession()).rejects.toThrow(
    "Conecta para verificar",
  );
  await expect(session.getIdentity()).rejects.toThrow("Conecta para verificar");
  await expect(session.getPermissions()).rejects.toThrow(
    "Conecta para verificar",
  );
});

it("observes another tab clearing the persisted lease instead of trusting its in-memory copy", async () => {
  const api = remote();
  const session = createLocalSession(api, "test");
  await session.checkSession();
  await clearSessionCache("test");
  vi.mocked(api.checkSession).mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  await expect(session.checkSession()).rejects.toThrow(
    "Conecta para verificar",
  );
});

it("coalesces concurrent ensureLease calls when verifying remote credentials", async () => {
  const api = remote();
  const proof = vi.fn().mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  const session = createLocalSession(api, "test", proof);

  const [id1, id2, id3] = await Promise.all([
    session.getIdentity(),
    session.getIdentity(),
    session.getIdentity(),
  ]);

  expect(id1.id).toBe("a");
  expect(id2.id).toBe("a");
  expect(id3.id).toBe("a");
  expect(proof).toHaveBeenCalledTimes(1);
});

it("plugin development invalidation clears current-principal transport caches only", async () => {
  const principal = JSON.stringify(["test-api", "plugin-user"]);
  const transport = JSON.stringify([principal, "/api", { canRead: true }]);
  const otherPrincipal = JSON.stringify(["test-api", "another-user"]);
  const keys = [
    `${principal}:local-catalog`,
    `${transport}:metadata:/api/objects`,
    `${transport}:metadata:/api/extensions`,
    `${transport}:objects`,
    `${JSON.stringify([otherPrincipal, "/api", {}])}:metadata:/api/objects`,
  ];
  await Promise.all(keys.map((key) => writeWorkspaceMetadata(key, key)));

  await removeWorkspacePluginMetadata(principal);

  for (const key of keys.slice(0, 4))
    expect(await readWorkspaceMetadata(key)).toBeUndefined();
  expect(await readWorkspaceMetadata(keys[4])).toBe(keys[4]);
  await Promise.all(keys.map((key) => removeWorkspaceMetadata(key)));
});

it("shares one profile read within a synchronous batch and rechecks later entries", async () => {
  const session = createLocalSession(remote(), "test");
  await session.checkSession();
  const get = vi.spyOn(IDBObjectStore.prototype, "get");
  await Promise.all([
    session.getIdentity(),
    session.getPermissions(),
    session.getIdentity(),
  ]);
  expect(get).toHaveBeenCalledTimes(1);
  await session.getPermissions();
  expect(get).toHaveBeenCalledTimes(2);
});

it("only sends startup permissions after online proof and tolerates a failed warmup", async () => {
  const verified = vi.fn(() => {
    throw new Error("warmup failed");
  });
  const api = remote();
  const session = createLocalSession(
    api,
    "test",
    () => api.checkSession(),
    verified,
  );
  await session.checkSession();
  expect(verified).toHaveBeenCalledExactlyOnceWith(permissions);
  const offline = remote();
  vi.mocked(offline.checkSession).mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  await createLocalSession(
    offline,
    "test",
    () => offline.checkSession(),
    verified,
  ).checkSession();
  expect(verified).toHaveBeenCalledTimes(1);
});

it.each([
  { status: 200, preload: true },
  { status: 403, preload: true },
  { status: 200, preload: false },
  { status: 403, preload: false },
])(
  "shares a warm verification with early permission reads (preload=$preload, HTTP $status)",
  async ({ status, preload }) => {
    await createLocalSession(remote(), "test").checkSession();
    const profile = { data: { id: "a", attributes: { displayName: "A" } } };
    let release!: (response: Response) => void;
    const first = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const identity = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockImplementation(async () => Response.json(profile));
    const photo = vi.fn(async () => Response.json({ user: { image: null } }));
    const api = new BetterAuthOAuthSession({
      apiUrl: "http://127.0.0.1:8787",
      fetcher: async (input) => {
        if (String(input).endsWith("/refresh"))
          return Response.json({
            access_token: "test",
            token_type: "Bearer",
            expires_in: 300,
            scope: "savia.api.read",
          });
        if (String(input).endsWith("/identity/me")) return identity();
        return photo();
      },
    });
    const verify = vi.fn((scope?: string) => api.verifySession(scope));
    const check = vi.spyOn(api, "checkSession");
    const session = createLocalSession(api, "test", verify);
    const owner = await readVerificationScope("test");
    if (preload)
      await api.prepareInitialRefresh(() => readVerificationScope("test"));
    const early = [
      session.getPermissions(),
      session.getIdentity({ waitForAvatar: false }),
    ];
    // On a direct link the profile can start before the route guard.
    await vi.waitFor(() => expect(identity).toHaveBeenCalledOnce());
    const actions = Promise.allSettled([...early, session.checkSession()]);
    // Hold the reply until the guard has read its own IndexedDB snapshot.
    // An explicit check started after a settled denial must verify afresh.
    await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
    await check.mock.results[0].value;
    await vi.waitFor(() => expect(verify).toHaveBeenCalledWith(owner));
    release(Response.json(profile, { status }));
    const outcomes = await actions;
    expect(identity).toHaveBeenCalledOnce();
    expect(photo).toHaveBeenCalledOnce();
    expect(verify).toHaveBeenCalledOnce();
    expect(api.needsIdentityVerification).toBe(status !== 200);
    if (status === 200) {
      expect(outcomes.map((v) => v.status)).toEqual([
        "fulfilled",
        "fulfilled",
        "fulfilled",
      ]);
      await session.checkSession();
      expect(identity).toHaveBeenCalledTimes(2);
    } else {
      expect(outcomes.map((v) => v.status)).toEqual([
        "rejected",
        "rejected",
        "rejected",
      ]);
      await expect(session.checkOfflineLease?.("a")).rejects.toThrow();
    }
  },
);

it("matches a startup verification only to its original persisted owner and revision", async () => {
  const owner = remote();
  const check = vi.fn(async (_scope?: string) => {});
  const session = createLocalSession(owner, "test", check);
  const initial = await readVerificationScope("test");
  expect(initial).toBeDefined();
  await session.checkSession();
  expect(check).toHaveBeenLastCalledWith(initial);
  const provisioned = await readVerificationScope("test");
  expect(provisioned).not.toBe(initial);
  await session.checkSession();
  expect(check).toHaveBeenLastCalledWith(provisioned);

  await clearSessionCache("test");
  const revoked = await readVerificationScope("test");
  expect(revoked).not.toBe(provisioned);
  await session.checkSession();
  expect(check).toHaveBeenLastCalledWith(revoked);
  expect(await readVerificationScope("test")).not.toBe(provisioned);
});

it("discards an early success revoked by another tab before the first local check", async () => {
  const identity = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: { id: "old", attributes: { displayName: "Old" } },
      }),
    )
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  const api = new BetterAuthOAuthSession({
    apiUrl: "http://127.0.0.1:8787",
    fetcher: async (input) => {
      if (String(input).endsWith("/refresh"))
        return Response.json({
          access_token: "test",
          token_type: "Bearer",
          expires_in: 300,
          scope: "savia.api.read",
        });
      if (String(input).endsWith("/identity/me")) return identity();
      return Response.json({});
    },
  });
  const session = createLocalSession(api, "test", (scope) =>
    api.verifySession(scope),
  );
  const original = await readVerificationScope("test");
  await api.prepareInitialRefresh(() => readVerificationScope("test"));
  expect(identity).toHaveBeenCalledOnce();
  expect(await readVerificationScope("test")).toBe(original);
  await clearSessionCache("test");
  await expect(session.checkSession()).rejects.toMatchObject({ status: 403 });
  expect(identity).toHaveBeenCalledTimes(2);
  const offline = remote();
  vi.mocked(offline.checkSession).mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  await expect(
    createLocalSession(offline, "test").checkSession(),
  ).rejects.toThrow("Conecta");
});

it("leaves identity verification and lease creation to the destination after a cross-host callback", async () => {
  const api = remote();
  const callback = { returnOrigin: "https://north.savia.hefesoft.com" };
  vi.mocked(api.handleCallback).mockResolvedValue(callback);
  const verify = vi.fn();
  await expect(
    createLocalSession(api, "test", verify).handleCallback(),
  ).resolves.toEqual(callback);
  expect(verify).not.toHaveBeenCalled();
  expect(api.getIdentity).not.toHaveBeenCalled();
  expect(api.getPermissions).not.toHaveBeenCalled();
});

it("never restores an impersonated profile or the preceding user offline", async () => {
  vi.stubGlobal("crypto", webcrypto);
  await createLocalSession(remote(), "test").checkSession();
  const api = remote();
  const target = {
    id: "target",
    fullName: "Target",
    impersonation: {
      sessionId: "session",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  };
  vi.mocked(api.getIdentity).mockResolvedValue(target);
  const verify = vi.fn();
  const session = createLocalSession(api, "test", verify);
  await session.checkSession();
  await expect(session.getIdentity()).resolves.toEqual(target);
  await expect(session.getPermissions()).resolves.toEqual(permissions);
  expect(verify).toHaveBeenCalledOnce();
  await expect(session.checkOfflineLease!("target")).rejects.toBeDefined();
  expect(await readVerificationScope("test")).not.toContain("target");
  expect(await readVerificationScope("test")).not.toContain("session");
  const offline = remote();
  vi.mocked(offline.checkSession).mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  await expect(
    createLocalSession(offline, "test").checkSession(),
  ).rejects.toBeDefined();
});

it("lets two tabs verify the same view without invalidating one another", async () => {
  vi.stubGlobal("crypto", webcrypto);
  await createLocalSession(remote(), "test").checkSession();
  const identity = {
    id: "target",
    fullName: "Target",
    impersonation: {
      sessionId: "shared-view-id",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  };
  const tabs = [remote(), remote()].map((api) => {
    vi.mocked(api.getIdentity).mockResolvedValue(identity);
    const verify = vi.fn();
    return { session: createLocalSession(api, "test", verify), verify };
  });
  await Promise.all(tabs.map(({ session }) => session.checkSession()));
  const scope = await readVerificationScope("test");
  expect(scope).not.toContain("shared-view-id");
  expect(scope).not.toContain("target");
  for (const { session, verify } of tabs) {
    await expect(session.getIdentity()).resolves.toEqual(identity);
    await expect(session.getPermissions()).resolves.toEqual(permissions);
    expect(verify).toHaveBeenCalledOnce();
    await expect(session.checkOfflineLease!("target")).rejects.toBeDefined();
  }
});

it("rejects a late impersonation check after another tab signs out", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const api = remote();
  vi.mocked(api.getIdentity).mockResolvedValue({
    id: "target",
    fullName: "Target",
    impersonation: {
      sessionId: "old-view-id",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  });
  let finish!: () => void;
  const verify = vi.fn(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const pending = createLocalSession(api, "test", verify).checkSession();
  await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
  await createLocalSession(remote(), "test").logout();
  const loggedOut = await readVerificationScope("test");
  finish();
  await expect(pending).rejects.toThrow("session changed");
  expect(await readVerificationScope("test")).toBe(loggedOut);
});
