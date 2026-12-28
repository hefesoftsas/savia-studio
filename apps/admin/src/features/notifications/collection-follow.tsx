import { useTranslate } from "ra-core";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import { createCollectionFollowClient } from "./client";
import { notificationReadKey } from "./queries";
import { useOnlineStatus } from "@/offline/use-online-status";

type FollowClient = ReturnType<typeof createCollectionFollowClient>;
type FollowChange = {
  sessionGeneration: number;
  tenantId?: number;
  client: FollowClient;
  collection: string;
  following: boolean;
};

function followKey(
  sessionGeneration: number,
  kind: "follow" | "follows",
  tenantId?: number,
) {
  return tenantId === undefined
    ? notificationReadKey(sessionGeneration, kind)
    : notificationReadKey(sessionGeneration, kind, String(tenantId));
}

function canChangeFollow(sessionGeneration: number) {
  return (
    !getSessionReadsPaused() && sessionGeneration === getSessionGeneration()
  );
}

export function CollectionFollow({
  collection,
  tenantId,
  client = createCollectionFollowClient(tenantId),
}: {
  collection: string;
  tenantId?: number;
  client?: FollowClient;
}) {
  const translate = useTranslate();
  const t = (key: string) => translate(`savia.notificationInbox.${key}`);
  const queryClient = useQueryClient();
  const sessionGeneration = useSessionGeneration();
  const readsPaused = useSessionReadsPaused();
  const online = useOnlineStatus();
  const queryKey = followKey(sessionGeneration, "follows", tenantId);
  const mutationKey = [
    ...followKey(sessionGeneration, "follow", tenantId),
    collection,
  ];
  const mutationFilter = { mutationKey, exact: true };
  const busy = useIsMutating(mutationFilter) > 0;
  const follows = useQuery({
    queryKey,
    enabled: online && !readsPaused,
    subscribed: !readsPaused,
    meta: { discardOnNotFound: true },
    queryFn: ({ signal }) => client.follows(signal),
  });
  const following = follows.data?.includes(collection) ?? false;
  const mutation = useMutation({
    mutationKey,
    mutationFn: (target: FollowChange) => {
      if (!canChangeFollow(target.sessionGeneration))
        throw new Error("Follow action requires an active session");
      return target.following
        ? target.client.follow(target.collection)
        : target.client.unfollow(target.collection);
    },
    onSettled: async (_result, error, target) => {
      const isCurrent = () =>
        target.sessionGeneration === getSessionGeneration();
      if (!isCurrent()) return;
      const filter = {
        queryKey: followKey(
          target.sessionGeneration,
          "follows",
          target.tenantId,
        ),
        exact: true,
      };
      if (!error) {
        // A refresh started before the write must not replace its result.
        await queryClient.cancelQueries(filter);
        if (!isCurrent()) return;
        queryClient.setQueryData<string[]>(filter.queryKey, (current) => {
          if (
            !current ||
            current.includes(target.collection) === target.following
          )
            return current;
          return target.following
            ? [...current, target.collection]
            : current.filter((entry) => entry !== target.collection);
        });
      }
      await queryClient.invalidateQueries({
        ...filter,
        refetchType: getSessionReadsPaused() ? "none" : "active",
      });
    },
  });
  const actionFailed =
    !readsPaused &&
    mutation.isError &&
    mutation.variables?.tenantId === tenantId &&
    mutation.variables?.collection === collection &&
    mutation.variables?.sessionGeneration === sessionGeneration;

  const toggle = () => {
    if (!canChangeFollow(sessionGeneration)) return;
    const current = queryClient.getQueryData<string[]>(queryKey);
    if (!current || queryClient.isMutating(mutationFilter)) return;
    mutation.mutate({
      sessionGeneration,
      tenantId,
      client,
      collection,
      following: !current.includes(collection),
    });
  };

  // Following a collection is an online-only action. Do not replace an
  // intentional offline state with an error for a read we cannot perform.
  if (!online && !actionFailed) return null;
  if (follows.data === undefined && !follows.isError)
    return (
      <span role="status" className="text-sm text-muted-foreground">
        {t("followLoading")}
      </span>
    );

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {follows.data !== undefined && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="max-sm:h-11"
          disabled={!online || busy || readsPaused}
          aria-pressed={following}
          onClick={toggle}
        >
          {t(following ? "unfollow" : "follow")}
        </Button>
      )}
      {online && follows.isError && (
        <>
          <span role="status" className="text-sm text-muted-foreground">
            {t("followLoadError")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="max-sm:h-11"
            disabled={follows.isFetching || readsPaused}
            onClick={() => {
              if (canChangeFollow(sessionGeneration))
                void follows.refetch({ cancelRefetch: false });
            }}
          >
            {t("retry")}
          </Button>
        </>
      )}
      {actionFailed && <span role="alert">{t("actionError")}</span>}
    </span>
  );
}
