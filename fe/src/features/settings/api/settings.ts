import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient } from "@/shared/api/client";
import { downloadingNow } from "../lib/model-readiness";
import type {
  Capabilities,
  ProcessingConfig,
  ProcessingSettings,
  ProcessingSettingsUpdate,
} from "./types";

/**
 * 모델을 받는 동안 이 응답을 다시 읽는 간격. 워커가 진행을 초당 1회 이하로 누른다
 * (`docs/superpowers/specs/2026-09-16-electron-phase-4-embedded-python-runtime-design.md` §6.9).
 */
const DOWNLOAD_POLL_MS = 3000;

/**
 * 전역 처리 설정 (서버 resolved 뷰) + 모델 준비 상태 (같은 스펙 §6.9).
 *
 * 모델을 받는 동안(과 아래 `watch`)만 다시 읽는다. 상시 폴링하면 아무 일도 없는 대부분의 시간에 3초마다
 * 설정을 다시 가져오고, 안 하면 진행률이 화면에 박힌 채 멈춰 있다.
 *
 * `watch`는 "받기가 **시작될 수 있는** 동안에도 읽어라"다. 받는 중일 때만 읽으면 받기 전에 온
 * 첫 응답이 폴링을 꺼 버리고, 그 뒤 워커가 받기를 시작해도 아무도 다시 묻지 않는다 — 처리 중
 * 배너가 "모델을 받는 중"을 끝내 말하지 못하던 원인이다.
 */
export function useProcessingSettings(
  { watch = false }: { watch?: boolean } = {},
): UseQueryResult<ProcessingSettings> {
  return useQuery({
    queryKey: ["processing-settings"],
    queryFn: async () => {
      const { data } = await apiClient.get<ProcessingSettings>(
        "/settings/processing",
      );
      return data;
    },
    // 기준 시각은 이 데이터가 도착한 순간이다 — 화면(`ProcessingBanner`)과 같은 값을 써야
    // "화면에는 받는 중인데 폴링은 멈췄다"가 생기지 않는다.
    refetchInterval: (query) =>
      watch ||
      downloadingNow(query.state.data?.modelReadiness, query.state.dataUpdatedAt)
        .length > 0
        ? DOWNLOAD_POLL_MS
        : false,
  });
}

export function useUpdateProcessingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ProcessingSettingsUpdate) => {
      const { data } = await apiClient.put<ProcessingConfig>(
        "/settings/processing",
        body,
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["processing-settings"] });
      // "사용 중"과 요약이 저장 직후 옮겨 가게 (모델 다운로드 관리 스펙 §6.3).
      queryClient.invalidateQueries({ queryKey: ["models"] });
    },
  });
}

/**
 * 머신 스펙 감지 결과. worker 실측이 늦게 도착하면 같은 세션에서도 응답이 바뀔 수 있다 — 보고 전에는
 * API가 platform 추정값을 주고 30초 캐시가 지나야 worker 보고로 넘어간다. 지금은 staleTime Infinity라
 * 첫 조회의 추정값이 남을 수 있다(이슈 238).
 */
export function useCapabilities(): UseQueryResult<Capabilities> {
  return useQuery({
    queryKey: ["capabilities"],
    queryFn: async () => {
      const { data } = await apiClient.get<Capabilities>(
        "/system/capabilities",
      );
      return data;
    },
    staleTime: Infinity,
  });
}
