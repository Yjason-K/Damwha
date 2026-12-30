import { afterEach, expect, test, vi } from "vitest";

const PATH = "/system/worker-preparation";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Hint = { action: string; token: string };
type Sent = { url: string; body: Hint; signal: AbortSignal };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * 모듈을 새로 읽는다 — 보낼 순서를 쥔 큐가 모듈 전역이라, 응답을 못 받은 요청이 다음 테스트로
 * 넘어가지 않게 한다. POST의 응답은 테스트가 직접 끝낸다.
 */
async function load() {
  vi.resetModules();
  const { ApiError, apiClient } = await import("@/shared/api/client");
  const { announceWorkerPreparation } = await import("./worker-preparation");
  const sent: Sent[] = [];
  const open: Array<{ resolve: () => void; reject: (e: unknown) => void }> = [];
  vi.spyOn(apiClient, "post").mockImplementation(((
    url: string,
    body: Hint,
    config: { signal: AbortSignal },
  ) => {
    sent.push({ url, body, signal: config.signal });
    return new Promise((resolve, reject) => {
      open.push({ resolve: () => resolve({ data: {} }), reject });
      config.signal.addEventListener("abort", () =>
        reject(new ApiError(0, "canceled")),
      );
    });
  }) as never);
  return {
    announce: announceWorkerPreparation,
    sent,
    actions: () => sent.map((s) => s.body.action),
    respond: (i: number) => open[i].resolve(),
    fail: (i: number) =>
      open[i].reject(new ApiError(404, "Cannot POST /api/system/x")),
  };
}

test("힌트는 곧바로 한 번 나가고, 취소는 그 응답을 기다렸다가 같은 토큰으로 나간다", async () => {
  const { announce, sent, respond } = await load();
  const cancel = announce("live");
  expect(sent.map((s) => s.url)).toEqual([PATH]);
  // 회의에 관한 것은 아무것도 싣지 않는다 — 무엇을 준비할지와 거둘 때 쓸 토큰뿐이다.
  expect(sent[0].body).toStrictEqual({
    action: "live",
    token: expect.stringMatching(UUID),
  });

  cancel();
  // 힌트의 응답 전이다 — 지금 취소를 보내면 서버에 취소가 먼저 닿을 수 있다.
  expect(sent).toHaveLength(1);
  respond(0);
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1].url).toBe(PATH);
  expect(sent[1].body).toStrictEqual({
    action: "cancel",
    token: sent[0].body.token,
  });
});

test("아직 보내지 못한 힌트는 취소되면 취소와 함께 버린다", async () => {
  const { announce, actions, sent, respond } = await load();
  const cancelInFlightUpload = announce("upload");
  const cancelQueuedLive = announce("live");
  cancelQueuedLive();
  cancelInFlightUpload();
  respond(0);
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  respond(1);

  // 버린 live가 큐에 남아 있었다면 이 힌트보다 먼저 나간다.
  announce("upload");
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(actions()).toEqual(["upload", "cancel", "upload"]);
  expect(sent[1].body.token).toBe(sent[0].body.token);
});

test("응답 없는 요청은 상한에서 끊고 다음 요청으로 넘어간다", async () => {
  vi.useFakeTimers();
  const { announce, actions, sent } = await load();
  const cancel = announce("live");
  cancel();
  expect(actions()).toEqual(["live"]);

  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent[0].signal.aborted).toBe(true);
  expect(actions()).toEqual(["live", "cancel"]);
});

test("힌트가 실패해도 다음 요청을 막지 않는다", async () => {
  const { announce, actions, sent, fail } = await load();
  const cancel = announce("upload");
  cancel();
  fail(0);
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(actions()).toEqual(["upload", "cancel"]);
});

// http로 연 화면(insecure context)에는 crypto.randomUUID가 없다 — 힌트 때문에 모달이 죽으면 안 된다.
test("randomUUID가 없는 화면에서는 아무것도 보내지 않고 던지지도 않는다", async () => {
  const { announce, sent } = await load();
  vi.stubGlobal("crypto", {});
  const cancel = announce("upload");
  cancel();
  expect(sent).toEqual([]);
});
