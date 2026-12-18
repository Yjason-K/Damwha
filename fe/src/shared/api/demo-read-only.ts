import type { AxiosInstance, InternalAxiosRequestConfig } from "axios";

import { ApiError } from "@/shared/api/client";

export const DEMO_READ_ONLY_CODE = "DEMO_READ_ONLY";

const SAFE_METHODS = new Set(["get", "head", "options"]);
// 검색은 읽기인데 본문이 커서 POST다.
const READ_POSTS = /^\/?search\/?$/;

/** 요청 url에서 origin·`/api` 접두·쿼리를 벗긴 API 경로. 데모 인터셉터 둘이 같은 규칙으로 읽는다. */
export function stripApiPrefix(url: string): string {
  return url
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/^\/api/, "")
    .split("?")[0];
}

function isRead(config: InternalAxiosRequestConfig): boolean {
  const method = (config.method ?? "get").toLowerCase();
  if (SAFE_METHODS.has(method)) return true;
  const path = stripApiPrefix(config.url ?? "");
  return method === "post" && READ_POSTS.test(path);
}

/** 이미 실패 토스트를 띄우는 mutation은 isDemoBlocked로 이 거절을 걸러 토스트가 겹치지 않게 한다. */
export function installDemoReadOnly(
  client: AxiosInstance,
  notify: () => void,
  { throttleMs = 3_000 }: { throttleMs?: number } = {},
): void {
  let lastNotified = -Infinity;
  client.interceptors.request.use((config) => {
    if (isRead(config)) return config;
    const now = Date.now();
    if (now - lastNotified >= throttleMs) {
      lastNotified = now;
      notify();
    }
    return Promise.reject(
      new ApiError(403, "데모 사이트라 결과 확인만 할 수 있어요.", DEMO_READ_ONLY_CODE),
    );
  });
}

export function isDemoBlocked(error: unknown): boolean {
  return error instanceof ApiError && error.code === DEMO_READ_ONLY_CODE;
}
