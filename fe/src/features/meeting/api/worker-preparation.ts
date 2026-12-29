import { apiClient } from "@/shared/api/client";
import { env } from "@/shared/config/env";

/**
 * 워커 준비 힌트 (이슈 327). 새 회의 모달이 열려 있는 동안 "곧 녹음/업로드가 온다"를 API에 알려, 워커가
 * 회의가 만들어지기 전에 준비를 시작할 수 있게 한다. 모달이 닫히면 같은 토큰으로 거둔다.
 *
 * 힌트는 최선 노력이다 — 실패해도 회의는 평소대로 만들어지고, 그때의 대기는 회의 화면 배너가 말한다.
 * 그래서 화면은 응답을 기다리지 않고 실패를 알리지도 않는다. 본문에는 무엇을 준비할지와 토큰만 싣는다.
 */
export type WorkerPreparationSource = "live" | "upload";

type WorkerPreparationRequest = {
  action: WorkerPreparationSource | "cancel";
  token: string;
};

/** 응답 없는 요청 하나가 줄을 영영 막으면 그 뒤의 취소가 나가지 못한다. 같은 맥의 API라 정상 응답은 수십 ms다. */
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * 요청은 한 번에 하나씩, 부른 순서대로 나간다. 동시에 보내면 취소가 자기 힌트보다 먼저 닿을 수 있고,
 * 그러면 서버에는 아무도 거두지 않는 준비가 남는다. 모달이 둘 마운트돼 있어도 줄은 하나다.
 */
const queue: WorkerPreparationRequest[] = [];
let draining = false;

async function post(body: WorkerPreparationRequest): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    await apiClient.post("/system/worker-preparation", body, {
      signal: controller.signal,
    });
  } catch {
    // 이 경로를 모르는 옛 API의 404, 끊긴 연결, 상한 초과 — 어느 것도 사용자에게 알릴 일이 아니다.
  } finally {
    clearTimeout(timer);
  }
}

async function drain(): Promise<void> {
  draining = true;
  let next = queue.shift();
  while (next) {
    await post(next);
    next = queue.shift();
  }
  draining = false;
}

function enqueue(body: WorkerPreparationRequest): void {
  queue.push(body);
  if (!draining) void drain();
}

/**
 * `source`를 준비하라고 알리고, 그 힌트를 거두는 함수를 돌려준다. 호출 한 번이 소스 하나의 수명이다.
 */
export function announceWorkerPreparation(
  source: WorkerPreparationSource,
): () => void {
  // 데모에는 워커가 없고, 읽기 전용 인터셉터가 이 POST를 토스트와 함께 막는다.
  // randomUUID는 secure context에만 있다 — http로 연 화면에서는 힌트를 건너뛴다.
  if (env.demoMode || typeof crypto.randomUUID !== "function") return () => {};
  const token = crypto.randomUUID();
  enqueue({ action: source, token });
  return () => {
    // 아직 나가지 못한 힌트는 취소와 함께 버린다 — 닫힌 모달을 위해 준비시킬 이유가 없다.
    const unsent = queue.findIndex((q) => q.token === token);
    if (unsent === -1) enqueue({ action: "cancel", token });
    else queue.splice(unsent, 1);
  };
}
