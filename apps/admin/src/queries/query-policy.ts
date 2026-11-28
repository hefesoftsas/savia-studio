import { QueryCache, QueryClient } from "@tanstack/react-query";

import { isReadAccessDenied, isReadNotFound } from "./read-state";

export function shouldRetryAdminRead(failureCount: number, error: unknown) {
  return (
    failureCount < 1 &&
    !isReadAccessDenied(error) &&
    (error as { status?: number } | undefined)?.status !== 429
  );
}

export function createProtectedReadCache(): QueryCache {
  return new QueryCache({
    onError: (error, query) => {
      if (
        isReadAccessDenied(error) ||
        (query.meta?.discardOnNotFound === true && isReadNotFound(error))
      ) {
        // Keep the error visible without retaining invalidated data.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
      }
    },
  });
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
