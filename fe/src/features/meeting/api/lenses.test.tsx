import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";
import type { MeetingStatus } from "@/features/meeting/model/types";
import { useMeetingLenses } from "./lenses";

afterEach(() => {
  // vitest globals가 꺼져 있어 Testing Library의 자동 cleanup이 돌지 않는다.
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// rerender가 캐시를 갈아치우지 않도록 테스트마다 클라이언트를 하나만 만든다.
function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const reply = (extraction_status: string | null) =>
  ({ data: { items: [], extraction_status } }) as never;

test("요약을 미뤄도 처리가 끝나면 렌즈를 다시 읽고 queued → done까지 따라간다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const get = vi
    .spyOn(apiClient, "get")
    .mockResolvedValueOnce(reply(null)) // 처리 중 첫 조회 — run 행이 아직 없다
    .mockResolvedValueOnce(reply("queued")) // persist가 run을 큐에 넣었다
    .mockResolvedValue(reply("done"));

  const { result, rerender } = renderHook(
    ({ status }: { status: MeetingStatus }) => useMeetingLenses("m1", status),
    { wrapper: makeWrapper(), initialProps: { status: "processing" } },
  );
  await waitFor(() => expect(result.current.data?.extractionStatus).toBe(null));

  // null이면 폴링하지 않는다 — 처리 중에는 조용하다.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get).toHaveBeenCalledTimes(1);

  // 요약 상태 변화 없이 회의만 done이 된다.
  rerender({ status: "done" });
  await waitFor(() =>
    expect(result.current.data?.extractionStatus).toBe("queued"),
  );

  await vi.advanceTimersByTimeAsync(5100);
  await waitFor(() =>
    expect(result.current.data?.extractionStatus).toBe("done"),
  );
  expect(get).toHaveBeenCalledTimes(3);
});

test.each(["queued", "running"] as const)(
  "추출이 %s인 동안 5초마다 다시 읽고 done에서 멈춘다",
  async (inFlight) => {
    // 시계를 손으로만 움직인다 — 간격이 5초인지 경계(4_999 / 5_000)에서 본다.
    vi.useFakeTimers();
    const get = vi
      .spyOn(apiClient, "get")
      .mockResolvedValueOnce(reply(inFlight))
      .mockResolvedValue(reply("done"));
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    const { result } = renderHook(() => useMeetingLenses("m1", "done"), {
      wrapper: makeWrapper(),
    });
    await advance(0);
    expect(result.current.data?.extractionStatus).toBe(inFlight);
    expect(get).toHaveBeenCalledTimes(1);

    await advance(4_999);
    expect(get).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(get).toHaveBeenCalledTimes(2);
    // 타이머 안에서 건 setTimeout(0)은 fake-timers가 1ms 뒤로 미룬다 — 그 알림까지 흘려야
    // 응답이 렌더에 닿는다. 다음 폴링(10_000)과는 한참 멀다.
    await advance(1);
    expect(result.current.data?.extractionStatus).toBe("done");

    // done이면 폴링을 멈춘다.
    await advance(20_000);
    expect(get).toHaveBeenCalledTimes(2);
  },
);

test("처음부터 done인 회의는 한 번만 읽는다", async () => {
  const get = vi.spyOn(apiClient, "get").mockResolvedValue(reply(null));
  const { result } = renderHook(() => useMeetingLenses("m1", "done"), {
    wrapper: makeWrapper(),
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(get).toHaveBeenCalledTimes(1);
});
