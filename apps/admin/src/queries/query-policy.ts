import { QueryCache, QueryClient } from "@tanstack/react-query";

import { isReadAccessDenied, isReadMissing } from "./read-state";

export function shouldRetryAdminRead(failureCount: number, error: unknown) {
  return (
    failureCount < 1 &&
    !isReadAccessDenied(error) &&
    (error as { status?: number } | undefined)?.status !== 429
  );
}

export function createProtectedReadCache(): QueryCache {
  const cache = new QueryCache({
    onError: (error, query) => {
      const denied = isReadAccessDenied(error);
      const discardOnError = query.meta?.discardOnError;
      if (
        denied ||
        (query.meta?.discardOnNotFound === true && isReadMissing(error)) ||
        (typeof discardOnError === "function" && discardOnError(error) === true)
      ) {
        // Keep the error visible without retaining invalidated data.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
      }
      const group = query.meta?.discardGroupOnAccessDenied;
      if (!denied || typeof group !== "string") return;
      for (const related of cache.findAll({
        predicate: (candidate) =>
          candidate !== query &&
          candidate.meta?.discardGroupOnAccessDenied === group,
      })) {
        // An earlier response from the same scope must not restore denied data.
        void related.cancel({ revert: true });
        related.setState({
          data: undefined,
          dataUpdatedAt: 0,
          error,
          errorUpdatedAt: Date.now(),
          errorUpdateCount: related.state.errorUpdateCount + 1,
          fetchStatus: "idle",
          status: "error",
        });
      }
    },
  });
  return cache;
}

export function createAdminQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: createProtectedReadCache(),
    defaultOptions: {
      queries: {
        networkMode: "always",
        retry: shouldRetryAdminRead,
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
      },
      mutations: { networkMode: "always", retry: false },
    },
  });
}
