import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";
import type { WireSpeaker } from "@/features/meeting/api/types";
import { useEnrollSpeaker, useSpeakers } from "./speakers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}

function wire(extra: Partial<WireSpeaker> = {}): WireSpeaker {
  return {
    id: "spk_1",
    name: "민지",
    enrollment_status: "ready",
    current_job_id: null,
    enrollment_error: null,
    created_at: "2026-01-01T00:00:00Z",
    is_me: false,
    ...extra,
  };
}

test("useEnrollSpeaker: 파일은 audio, 이름은 name 필드로 보낸다 (be FileInterceptor('audio'))", async () => {
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ data: wire() } as never);
  const { wrapper } = setup();
  const { result } = renderHook(() => useEnrollSpeaker(), { wrapper });
  const file = new File(["x"], "voice.m4a", { type: "audio/mp4" });
  await result.current.mutateAsync({ file, name: "민지" });

  const [url, body] = post.mock.calls[0];
  expect(url).toBe("/speakers");
  const form = body as FormData;
  expect(form).toBeInstanceOf(FormData);
  expect((form.get("audio") as File).name).toBe("voice.m4a");
  expect(form.get("name")).toBe("민지");
});

test("useSpeakers: pending 화자가 있으면 3초 간격으로 폴링하고, 없으면 멈춘다", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: [wire({ enrollment_status: "pending" })],
  } as never);
  const { qc, wrapper } = setup();
  const { result } = renderHook(() => useSpeakers(), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));

  const query = qc.getQueryCache().find({ queryKey: ["speakers"] })!;
  const interval = (
    query.options as { refetchInterval: (q: typeof query) => number | false }
  ).refetchInterval;
  expect(interval(query)).toBe(3000);

  qc.setQueryData(["speakers"], [{ status: "ready" }]);
  expect(interval(query)).toBe(false);
});
