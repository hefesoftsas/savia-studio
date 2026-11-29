import { useEffect, useState } from "react";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLinkExpirationClock } from "@/hooks/use-link-expiration-clock";
import { useMessages } from "@/i18n/core";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { pagesMessages } from "./messages";
import { PagesClient, type PagePublicLink, type PageShare } from "./client";

type Tab = "members" | "public";
type Member = { principalId: string; displayName: string; email: string };
type MemberRole = PageShare["role"] | "none";
type ShareSnapshot = { version: number; shares: PageShare[] };

function mergeShareDraft(
  original: PageShare[],
  draft: PageShare[],
  current: PageShare[],
) {
  const roles = (shares: PageShare[]) =>
    new Map(shares.map(({ principalId, role }) => [principalId, role]));
  const originalRoles = roles(original);
  const draftRoles = roles(draft);
  const mergedRoles = roles(current);
  const conflicts = new Map<string, MemberRole>();
  for (const principalId of new Set([
    ...originalRoles.keys(),
    ...draftRoles.keys(),
  ])) {
    const before = originalRoles.get(principalId);
    const desired = draftRoles.get(principalId);
    const latest = mergedRoles.get(principalId);
    if (desired === before || desired === latest) continue;
    if (latest !== before) {
      conflicts.set(principalId, desired ?? "none");
    } else if (desired) {
      mergedRoles.set(principalId, desired);
    } else {
      mergedRoles.delete(principalId);
    }
  }
  return {
    shares: Array.from(mergedRoles, ([principalId, role]) => ({
      principalId,
      role,
    })),
    conflicts,
  };
}

export function SharePanel({
  client,
  pageId,
  pageTitle,
  pageKind,
  onDone,
}: {
  client: PagesClient;
  pageId: string;
  pageTitle: string;
  pageKind: "page" | "folder";
  onDone(): void;
}) {
  const t = useMessages(pagesMessages);
  const [tab, setTab] = useState<Tab>("members");
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState(false);
  const [shares, setShares] = useState<PageShare[]>([]);
  const [savedShares, setSavedShares] = useState<ShareSnapshot>();
  const [sharesLoading, setSharesLoading] = useState(true);
  const [sharesError, setSharesError] = useState(false);
  const [shareRecovery, setShareRecovery] = useState<"reload" | "review">();
  const [conflictingEdits, setConflictingEdits] = useState(
    () => new Map<string, MemberRole>(),
  );
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [links, setLinks] = useState<PagePublicLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [linksLoaded, setLinksLoaded] = useState(false);
  const [linksError, setLinksError] = useState(false);
  const [expiresAt, setExpiresAt] = useState("");
  const [creating, setCreating] = useState(false);
  const [pendingLink, setPendingLink] = useState<string>();
  const [notice, setNotice] = useState("");
  const [operationError, setOperationError] = useState(false);
  const now = useLinkExpirationClock(links);
  const linkBusy = linksLoading || creating || pendingLink !== undefined;

  function discardUnavailableShares(cause: unknown) {
    if (!isReadAccessDenied(cause) && !isReadMissing(cause)) return false;
    setShares([]);
    setSavedShares(undefined);
    setShareRecovery(undefined);
    setConflictingEdits(new Map());
    setSharesError(true);
    setSaveError(false);
    return true;
  }

  function discardUnavailableLinks(cause: unknown) {
    if (!isReadAccessDenied(cause) && !isReadMissing(cause)) return false;
    setLinks([]);
    setLinksLoaded(false);
    setLinksError(true);
    setNotice("");
    setOperationError(false);
    return true;
  }

  function reportLinkError(cause: unknown, message: string) {
    if (discardUnavailableLinks(cause)) return;
    setOperationError(true);
    setNotice(message);
  }

  async function loadMembers() {
    setMembersLoading(true);
    setMembersError(false);
    try {
      setMembers(await client.members());
      setMembersLoaded(true);
    } catch {
      setMembersError(true);
    } finally {
      setMembersLoading(false);
    }
  }
  async function loadShares() {
    setSharesLoading(true);
    setSharesError(false);
    try {
      const result = await client.shares(pageId);
      if (savedShares && shareRecovery === "reload") {
        const merged = mergeShareDraft(
          savedShares.shares,
          shares,
          result.shares,
        );
        setShares(merged.shares);
        setConflictingEdits(merged.conflicts);
        setShareRecovery("review");
      } else {
        setShares(result.shares);
      }
      setSavedShares(result);
    } catch (cause) {
      discardUnavailableShares(cause);
      setSharesError(true);
    } finally {
      setSharesLoading(false);
    }
  }
  async function loadLinks() {
    setLinksLoading(true);
    setLinksError(false);
    try {
      setLinks(await client.publicLinks(pageId));
      setLinksLoaded(true);
    } catch (cause) {
      discardUnavailableLinks(cause);
      setLinksError(true);
    } finally {
      setLinksLoading(false);
    }
  }
  useEffect(() => {
    void loadMembers();
    void loadShares();
    void loadLinks();
    // Load each source independently when the dialog opens for this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, pageId]);

  const memberIds = new Set(members.map(({ principalId }) => principalId));
  const mentionedMemberIds = new Set([
    ...shares.map(({ principalId }) => principalId),
    ...conflictingEdits.keys(),
  ]);
  const displayedMembers = [
    ...members,
    ...Array.from(mentionedMemberIds)
      .filter((principalId) => !memberIds.has(principalId))
      .map((principalId) => ({
        principalId,
        displayName: principalId,
        email: "",
      })),
  ];
  const shareEditsLocked =
    sharesLoading || saving || shareRecovery === "reload";
  const showShareEditor =
    membersLoaded && !!savedShares && displayedMembers.length > 0;
  const canSaveShares =
    showShareEditor && !shareEditsLocked && conflictingEdits.size === 0;

  function clearConflict(principalId: string) {
    setConflictingEdits((current) => {
      if (!current.has(principalId)) return current;
      const updated = new Map(current);
      updated.delete(principalId);
      return updated;
    });
  }

  function changeRole(principalId: string, role: MemberRole) {
    setShares((current) => [
      ...current.filter((share) => share.principalId !== principalId),
      ...(role === "none" ? [] : [{ principalId, role }]),
    ]);
    clearConflict(principalId);
  }

  const activeLinks = links.filter(
    (link) =>
      !link.revokedAt && !(link.expiresAt && Date.parse(link.expiresAt) <= now),
  );

  async function copyLink(link: PagePublicLink) {
    const url = new URL(link.shortUrl || link.path, window.location.origin)
      .href;
    try {
      await navigator.clipboard.writeText(url);
      setNotice(t("Link copied"));
      setOperationError(false);
    } catch {
      setNotice(t("Copy unavailable"));
      setOperationError(true);
    }
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={t("Share")}
        className="flex gap-2 border-b"
      >
        <button
          role="tab"
          aria-selected={tab === "members"}
          className={`min-h-11 px-3 py-2 text-sm ${tab === "members" ? "border-b-2 border-primary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          onClick={() => setTab("members")}
        >
          {t("Share with members")}
        </button>
        <button
          role="tab"
          aria-selected={tab === "public"}
          className={`min-h-11 px-3 py-2 text-sm ${tab === "public" ? "border-b-2 border-primary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          onClick={() => setTab("public")}
        >
          {t("Public link")}
        </button>
      </div>
      {tab === "members" ? (
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!savedShares || !canSaveShares) return;
            setSaving(true);
            setSaveError(false);
            try {
              await client.share(pageId, shares, savedShares.version);
              onDone();
            } catch (cause) {
              if (
                cause instanceof ApiClientError &&
                cause.status === 409 &&
                cause.code === "VERSION_CONFLICT"
              ) {
                setShareRecovery("reload");
              } else if (!discardUnavailableShares(cause)) {
                setSaveError(true);
              }
            } finally {
              setSaving(false);
            }
          }}
        >
          {(membersLoading || sharesLoading) && (
            <p role="status">{t("Loading")}</p>
          )}
          {membersError ? (
            <div role="alert" className="space-y-2">
              <p>{t("Members load failed")}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadMembers()}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : membersLoaded && members.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("No team members")}
            </p>
          ) : null}
          {saveError && <p role="alert">{t("Sharing save failed")}</p>}
          {shareRecovery === "reload" ? (
            <div role="alert" className="space-y-2">
              <p>
                {t(
                  sharesError
                    ? "Sharing load failed"
                    : "Sharing version conflict",
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={sharesLoading}
                onClick={() => void loadShares()}
              >
                {t("Reload access settings")}
              </Button>
            </div>
          ) : sharesError ? (
            <div role="alert" className="space-y-2">
              <p>{t("Sharing load failed")}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadShares()}
              >
                {t("Retry")}
              </Button>
            </div>
          ) : null}
          {shareRecovery === "review" && (
            <p role="status">{t("Review refreshed roles")}</p>
          )}
          {showShareEditor && (
            <div className="max-h-72 space-y-3 overflow-y-auto">
              {displayedMembers.map((member) => {
                const { principalId } = member;
                const conflictingRole = conflictingEdits.get(principalId);
                return (
                  <div key={principalId} className="space-y-2">
                    <label className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate">
                        {member.displayName || member.email}
                      </span>
                      <select
                        aria-label={`${t("Share")} ${member.displayName || member.email}`}
                        className="page-select !w-auto"
                        value={
                          shares.find(
                            (share) => share.principalId === principalId,
                          )?.role ?? "none"
                        }
                        disabled={shareEditsLocked}
                        onChange={(event) =>
                          changeRole(
                            principalId,
                            event.target.value as MemberRole,
                          )
                        }
                      >
                        <option value="none">{t("No access")}</option>
                        <option value="reader">{t("Reader")}</option>
                        <option value="editor">{t("Editor")}</option>
                      </select>
                    </label>
                    {conflictingRole && (
                      <div className="space-y-2 text-sm">
                        <p>
                          {t("Conflicting member role", {
                            role: t(
                              conflictingRole === "editor"
                                ? "Editor"
                                : conflictingRole === "reader"
                                  ? "Reader"
                                  : "No access",
                            ),
                          })}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => clearConflict(principalId)}
                          >
                            {t("Keep current role")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              changeRole(principalId, conflictingRole)
                            }
                          >
                            {t("Use my role")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {showShareEditor && (
            <Button type="submit" disabled={!canSaveShares}>
              {t(saving ? "Saving" : "Save")}
            </Button>
          )}
        </form>
      ) : (
        <section className="space-y-4" aria-label={t("Public link")}>
          <p className="rounded-md bg-muted px-3 py-3 text-sm">
            {t("Public access notice")}
          </p>
          <p className="text-sm font-medium">
            {pageTitle} · {pageKind === "folder" ? t("Folder") : t("Content")}
          </p>
          <label className="block space-y-1 text-sm">
            <span>{t("Link expiration")}</span>
            <Input
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </label>
          <Button
            type="button"
            disabled={linkBusy || !linksLoaded}
            onClick={async () => {
              setCreating(true);
              setOperationError(false);
              setNotice("");
              try {
                const link = await client.createPublicLink(
                  pageId,
                  expiresAt ? new Date(expiresAt).toISOString() : undefined,
                );
                setLinks((current) => [link, ...current]);
                setLinksLoaded(true);
                setExpiresAt("");
                setNotice(t("Public link created"));
              } catch (cause) {
                reportLinkError(cause, t("Operation failed"));
              } finally {
                setCreating(false);
              }
            }}
          >
            {t(creating ? "Creating link" : "Create public link")}
          </Button>
          {linksLoading && <p role="status">{t("Loading")}</p>}
          {linksError && (
            <div role="alert" className="space-y-2">
              <p>{t("Links load failed")}</p>
              <Button
                type="button"
                variant="outline"
                disabled={linkBusy}
                onClick={() => void loadLinks()}
              >
                {t("Retry")}
              </Button>
            </div>
          )}
          {operationError && <p role="alert">{notice}</p>}
          {!operationError && notice && <p role="status">{notice}</p>}
          {linksLoaded && links.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t("No public links")}
            </p>
          )}
          <ul className="max-h-64 space-y-3 overflow-y-auto">
            {links.map((link) => {
              const url = new URL(
                link.shortUrl || link.path,
                window.location.origin,
              ).href;
              const expired = Boolean(
                link.expiresAt && Date.parse(link.expiresAt) <= now,
              );
              const isActiveLink = activeLinks.some(
                (activeLink) => activeLink.id === link.id,
              );
              const status = link.revokedAt
                ? "Revoked public link"
                : isActiveLink
                  ? "Active"
                  : "Expired";
              return (
                <li key={link.id} className="space-y-2 border-t pt-3 text-sm">
                  <div className="break-all text-muted-foreground">{url}</div>
                  <p
                    className={
                      link.revokedAt || expired
                        ? "text-muted-foreground"
                        : "font-medium"
                    }
                  >
                    {t(status)}
                  </p>
                  {link.expiresAt && (
                    <p className="text-muted-foreground">
                      {t("Expires")}:{" "}
                      {new Date(link.expiresAt).toLocaleString()}
                    </p>
                  )}
                  {link.revokedAt || expired ? null : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copyLink(link)}
                      >
                        {t("Copy link")}
                      </Button>
                      <a
                        className="inline-flex h-9 items-center rounded-md border px-3 text-sm"
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("Open link")}
                      </a>
                      {!link.shortUrl && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={linkBusy}
                          onClick={async () => {
                            setPendingLink(link.id);
                            setOperationError(false);
                            setNotice("");
                            try {
                              const { shortUrl } =
                                await client.shortenPublicLink(pageId, link.id);
                              setLinks((current) =>
                                current.map((item) =>
                                  item.id === link.id
                                    ? { ...item, shortUrl }
                                    : item,
                                ),
                              );
                              setNotice(t("Short link ready"));
                            } catch (cause) {
                              reportLinkError(cause, t("Short link failed"));
                            } finally {
                              setPendingLink(undefined);
                            }
                          }}
                        >
                          {t(
                            pendingLink === link.id
                              ? "Creating link"
                              : "Create short link",
                          )}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={linkBusy}
                        onClick={async () => {
                          setPendingLink(link.id);
                          setOperationError(false);
                          setNotice("");
                          try {
                            await client.revokePublicLink(pageId, link.id);
                            setLinks((current) =>
                              current.map((item) =>
                                item.id === link.id
                                  ? {
                                      ...item,
                                      revokedAt: new Date().toISOString(),
                                    }
                                  : item,
                              ),
                            );
                            setNotice(t("Link revoked"));
                          } catch (cause) {
                            reportLinkError(cause, t("Operation failed"));
                          } finally {
                            setPendingLink(undefined);
                          }
                        }}
                      >
                        {t(pendingLink === link.id ? "Saving" : "Revoke link")}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
