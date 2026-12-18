import axios from "axios";
import type { AxiosError } from "axios";
import { env } from "@/shared/config/env";
import { installDemoReadOnly } from "@/shared/api/demo-read-only";
import { apiBase } from "@/shared/api/api-base";
import { installDesktopApiBase } from "@/shared/api/desktop-api-base";
import { formatBytes } from "@/shared/lib/format-bytes";
import { toast } from "@/shared/ui/use-toast";

/** 인터셉터가 모든 실패를 이 형태로 reject한다. */
export class ApiError extends Error {
  readonly statusCode: number;
  /** 서버/인터셉터가 붙이는 기계용 코드. 예: "DEMO_READ_ONLY" (demo-read-only.ts), "DISK_FULL" (아래). */
  readonly code?: string;
  /** 오류 본문 전체(예: 연동 409의 `target`, 500의 `previous`). 화면이 code별로 필요한 필드만 읽는다. */
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    statusCode: number,
    message: string,
    code?: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const DISK_FULL_STATUS = 507;
/**
 * 507 DISK_FULL 응답(`be/src/storage/disk-full.filter.ts`) → 화면 문구.
 * 원인 문장은 `desktop/src/diagnostics/causes.ts`의 `diskFull` 모양을 따른다 — 그쪽 `diskFull`
 * 주석이 이 함수를 같은 모양으로 짓는 짝으로 적고, `match`가 이 문구를 같은 원인으로 알아본다.
 * 이 필터는 업로드만 맡아 `needed`가 늘 null이다 — 필요한 용량은 모델 다운로드 사전 점검이 worker
 * job 오류로 따로 알린다. 안내 문장은 `desktop/src/windows/shell-hints.ts`의 diskFull 안내와 같은 어구
 * ("다른 파일을 정리해 공간을 만든 뒤")로 시작하되, 복구 동작이 데스크톱은 "서비스 다시 시작",
 * 여기는 "다시 올리기"로 갈린다.
 */
function diskFullMessage(free: number, needed: number | null): string {
  const cause =
    needed == null
      ? `디스크 공간이 부족해요 — 남은 용량 ${formatBytes(free)}.`
      : `디스크 공간이 부족해요 — 남은 용량 ${formatBytes(free)}, 필요한 용량 ${formatBytes(needed)}.`;
  return `${cause} 다른 파일을 정리해 공간을 만든 뒤 다시 올려 주세요.`;
}

export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  headers: { "Content-Type": "application/json" },
});

// 데스크톱 표식 빌드: 런타임 base와 연결 오류 재전송. 정규화보다 **먼저** 건다
// (이슈 122, `docs/superpowers/specs/2026-11-30-issue-122-stable-ui-origin-design.md` §6).
if (env.desktopApi) installDesktopApiBase(apiClient, apiBase);

apiClient.interceptors.response.use(
  (response) => response,
  (
    error: AxiosError<{
      message?: string;
      code?: string;
      free?: number;
      needed?: number | null;
    }>,
  ) => {
    // 재전송한 요청이 정규화돼 돌아왔거나, 데모 읽기 전용이 요청 단계에서 끊었다.
    if (error instanceof ApiError) return Promise.reject(error);
    const status = error.response?.status ?? 0;
    const data = error.response?.data;

    if (
      status === DISK_FULL_STATUS &&
      data?.code === "DISK_FULL" &&
      typeof data.free === "number"
    ) {
      return Promise.reject(
        new ApiError(
          status,
          diskFullMessage(data.free, data.needed ?? null),
          data.code,
        ),
      );
    }

    const serverMessage = data?.message;
    const message =
      typeof serverMessage === "string" && serverMessage
        ? serverMessage
        : error.response
          ? error.message || "알 수 없는 오류가 발생했어요."
          : "서버에 연결할 수 없어요.";
    // 화면이 code로 문구를 고른다(모델 받기·삭제 409 등).
    const code = typeof data?.code === "string" ? data.code : undefined;
    const details =
      data && typeof data === "object"
        ? (data as Record<string, unknown>)
        : undefined;
    return Promise.reject(new ApiError(status, message, code, details));
  },
);

// 공개 데모 빌드(VITE_DEMO_MODE=true)에서만: 읽기가 아닌 요청(GET·HEAD·OPTIONS와 POST /search 밖)을
// 서버에 보내기 전에 끊고 토스트 한 번. 보호 장치는 API의 DemoReadOnlyGuard다 — 이건 optimistic
// update 깜빡임을 막는 UX 층(`docs/superpowers/specs/2026-09-01-public-demo-deployment-design.md` §3.6).
if (env.demoMode) {
  installDemoReadOnly(apiClient, () =>
    toast({
      title: "데모 사이트라 사용해볼 수 없어요.",
      description: "미리 처리해 둔 회의의 결과만 확인할 수 있어요.",
      variant: "info",
    }),
  );
}
