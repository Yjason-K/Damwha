import axios from "axios";
import type { AxiosInstance, InternalAxiosRequestConfig } from "axios";

/** `api-base.ts`의 `apiBase` 중 인터셉터가 쓰는 부분. */
export interface ApiBaseLike {
  current(): string;
  reportConnectionError(): void;
  waitForNewBase(usedBase: string): Promise<boolean>;
}

const RETRIED = Symbol("desktopRetried");
type Config = InternalAxiosRequestConfig & { [RETRIED]?: true };

/**
 * 데스크톱 표식 빌드의 공통 인터셉터 (이슈 122, 스펙 2026-11-30 §6). **ApiError 정규화 인터셉터보다 먼저** 설치한다 —
 * 판정에 원래 Axios 오류와 `config.method`가 필요하다.
 * - 매 요청 `baseURL = current()`.
 * - 응답 없는 오류(취소 제외)면 빠른 모드를 켠다. GET·HEAD만, 그 요청이 쓴 것과 다른 base를 받으면 **한 번** 다시 보낸다.
 *   그 밖의 메서드는 전달됐는지 모르는 변이라 다시 보내지 않는다(라이브 청크 재전송은 별도 계약, live-recorder.ts).
 */
export function installDesktopApiBase(
  client: AxiosInstance,
  base: ApiBaseLike,
): void {
  client.interceptors.request.use((config) => {
    config.baseURL = base.current();
    return config;
  });
  client.interceptors.response.use(undefined, async (error: unknown) => {
    if (
      !axios.isAxiosError(error) ||
      error.response ||
      error.code === "ERR_CANCELED" ||
      !error.config
    ) {
      throw error;
    }
    base.reportConnectionError();
    const config = error.config as Config;
    const method = (config.method ?? "get").toLowerCase();
    if ((method !== "get" && method !== "head") || config[RETRIED]) throw error;
    if (!(await base.waitForNewBase(config.baseURL ?? ""))) throw error;
    config[RETRIED] = true;
    return client.request(config);
  });
}
