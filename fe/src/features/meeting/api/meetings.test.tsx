import { act, renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type UseMutationResult,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { MeetingActivity } from "../model/types";
import type { MeetingStatusResponse } from "./types";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";

vi.mock("@/shared/ui/use-toast", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/ui/use-toast")>();
  return { ...actual, toast: vi.fn() };
});

import {
  useCancelExtraction,
  useRetryExtraction,
} from "@/features/lens/api/lenses";
import { toast } from "@/shared/ui/use-toast";
import {
  useCancelSummary,
  useDeleteMeeting,
  useGenerateSummary,
  useMeetingStatus,
  useMeetings,
  useReprocessMeeting,
} from "./meetings";
import { makeWireMeetingListRow } from "./wire-fixtures";

afterEach(() => vi.restoreAllMocks());

function setup() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const invalidate = vi.spyOn(qc, "invalidateQueries");
  const remove = vi.spyOn(qc, "removeQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { wrapper, invalidate, remove };
}

test("재처리에 성공하면 회의별 렌즈 캐시도 무효화한다 — 이전 처리 버전의 항목이 남지 않도록", async () => {
  vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { meeting_id: "m1", processing_version: 2, job_id: "job_1" },
  } as never);
  const { wrapper, invalidate } = setup();
  const { result } = renderHook(() => useReprocessMeeting(), { wrapper });

  act(() => {
    result.current.mutate({ id: "m1" });
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["meeting-lenses", "m1"],
  });
});

test("삭제에 성공하면 회의별 렌즈 캐시를 제거한다", async () => {
  vi.spyOn(apiClient, "delete").mockResolvedValue({ data: {} } as never);
  const { wrapper, remove } = setup();
  const { result } = renderHook(() => useDeleteMeeting(), { wrapper });

  act(() => {
    result.current.mutate({ id: "m1" });
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(remove).toHaveBeenCalledWith({
    queryKey: ["meeting-lenses", "m1"],
  });
});

test("요약 모델 없이 요청하면 빈 바디로 posts한다", async () => {
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { status: "queued", job_id: "job_1", processing_version: 1 },
  } as never);
  const { wrapper } = setup();
  const { result } = renderHook(() => useGenerateSummary(), { wrapper });

  act(() => {
    result.current.mutate({ id: "m1" });
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(post).toHaveBeenCalledWith("/meetings/m1/summary/generate", {});
});

test("요약 모델을 지정하면 summary_model을 바디에 담아 posts한다", async () => {
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { status: "queued", job_id: "job_1", processing_version: 1 },
  } as never);
  const { wrapper } = setup();
  const { result } = renderHook(() => useGenerateSummary(), { wrapper });

  act(() => {
    result.current.mutate({
      id: "m1",
      summary_model: "mlx-community/Qwen3.5-27B-8bit",
    });
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(post).toHaveBeenCalledWith("/meetings/m1/summary/generate", {
    summary_model: "mlx-community/Qwen3.5-27B-8bit",
  });
});

test("요약 생성이 실패하면(회의가 아직 done이 아닐 때의 409 등) 에러 토스트를 띄운다", async () => {
  vi.spyOn(apiClient, "post").mockRejectedValue(new Error("409"));
  const { wrapper } = setup();
  const { result } = renderHook(() => useGenerateSummary(), { wrapper });

  act(() => {
    result.current.mutate({ id: "m1" });
  });

  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ variant: "error" }),
  );
});

const PROCESS_STAGE = {
  recording: "pending",
  uploaded: "queued",
  processing: "running",
  done: "done",
  failed: "failed",
} as const;

test.each([
  ["recording", 2],
  ["uploaded", 2],
  ["processing", 2],
  ["done", 1],
  ["failed", 1],
] as const)(
  "회의 상태 %s의 상태 폴링: 진행 중일 때만 다시 부른다",
  async (status, calls) => {
    const ended = status === "done" || status === "failed";
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const get = vi.spyOn(apiClient, "get").mockResolvedValue({
        data: {
          status,
          stage: null,
          progress: 0,
          error: null,
          summary: null,
          lens_extraction: null,
          search_index: null,
          retry: null,
          // be meeting-stages.ts toStages와 같은 값(후속 행 없음)
          stages: {
            process: PROCESS_STAGE[status],
            summary: ended ? "skipped" : "pending",
            lens: ended ? "skipped" : "pending",
          },
        } satisfies MeetingStatusResponse,
      } as never);
      const { wrapper } = setup();
      const one = renderHook(() => useMeetingStatus("m1", true), { wrapper });
      await waitFor(() => expect(one.result.current.isSuccess).toBe(true));
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      expect(get).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("상태 폴링: 추출만 남아도 이어 가서 실패 이유를 받고 멈춘다 (#320)", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const reply = (lens_extraction: MeetingStatusResponse["lens_extraction"]) =>
      ({ data: { status: "done", lens_extraction } }) as never;
    const error = { code: "llm_context_exceeded", message: "too long" };
    const get = vi
      .spyOn(apiClient, "get")
      .mockResolvedValue(
        reply({ status: "failed", model: null, error, finished_at: null }),
      )
      .mockResolvedValueOnce(
        reply({
          status: "running",
          model: null,
          error: null,
          finished_at: null,
        }),
      );
    const { wrapper } = setup();
    const one = renderHook(() => useMeetingStatus("m1", true), { wrapper });
    await waitFor(() =>
      expect(one.result.current.data?.lens_extraction?.status).toBe("running"),
    );
    await act(() => vi.advanceTimersByTimeAsync(2_100));
    await waitFor(() =>
      expect(one.result.current.data?.lens_extraction?.error).toEqual(error),
    );
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(get).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["할 일 찾기", () => useRetryExtraction()],
  ["할 일 찾기 취소", () => useCancelExtraction()],
] as const)("%s는 회의 상태를 다시 읽게 한다 (#320)", async (_name, hook) => {
  vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} } as never);
  const { wrapper, invalidate } = setup();
  const { result } = renderHook(hook, { wrapper });
  await act(() => result.current.mutateAsync("m1"));
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["meeting-status", "m1"],
  });
});

test("목록 폴링: 전사가 끝나도 요약이 남아 있으면 이어 가고, 남은 일이 없으면 멈춘다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const reply = (activity: MeetingActivity | null) =>
      ({
        data: [makeWireMeetingListRow({ status: "done", activity })],
      }) as never;
    const get = vi
      .spyOn(apiClient, "get")
      .mockResolvedValue(reply(null))
      .mockResolvedValueOnce(
        reply({ state: "running", step: "summary", progress: null }),
      );
    const { wrapper } = setup();
    const list = renderHook(() => useMeetings(), { wrapper });
    await waitFor(() =>
      expect(list.result.current.data?.[0].activity?.step).toBe("summary"),
    );
    await act(() => vi.advanceTimersByTimeAsync(3_100));
    expect(get).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(list.result.current.data?.[0].activity).toBeNull(),
    );
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(get).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["요약 생성", () => useGenerateSummary(), { id: "m1" }],
  ["요약 취소", () => useCancelSummary(), "m1"],
  ["할 일 찾기", () => useRetryExtraction(), "m1"],
  ["할 일 찾기 취소", () => useCancelExtraction(), "m1"],
] as const)(
  "%s에 성공하면 멈춰 있던 목록도 다시 읽는다",
  async (_name, useAction, vars) => {
    vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} } as never);
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(
      () => useAction() as UseMutationResult<unknown, Error, unknown>,
      { wrapper },
    );
    act(() => result.current.mutate(vars));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["meetings"] });
  },
);
