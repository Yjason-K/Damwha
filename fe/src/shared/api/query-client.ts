import { QueryClient } from "@tanstack/react-query";

export const DEFAULT_STALE_TIME_MS = 60_000;

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_TIME_MS,
        retry: 1,
      },
    },
  });
}
