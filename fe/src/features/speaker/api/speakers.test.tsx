import { cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";
import type { WireSpeaker } from "@/features/meeting/api/types";
import { useEnrollSpeaker, useSpeakers } from "./speakers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  expect(form.get("audio")).toBe(file);
  expect(form.get("name")).toBe("민지");
});

test("useSpeakers: pending 화자가 어느 줄에 있든 3초 간격으로 폴링하고, 없으면 멈춘다", async () => {
  vi.useFakeTimers();
  const ready = wire();
  const get = vi
    .spyOn(apiClient, "get")
    .mockResolvedValueOnce({
      data: [ready, wire({ id: "spk_2", enrollment_status: "pending" })],
    } as never)
    .mockResolvedValue({
      data: [ready, wire({ id: "spk_2" })],
    } as never);
  const { wrapper } = setup();
  const { result } = renderHook(() => useSpeakers(), { wrapper });
  await vi.advanceTimersByTimeAsync(0);
  expect(result.current.isSuccess).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(2999);
  expect(get).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(get).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get).toHaveBeenCalledTimes(2);
});
