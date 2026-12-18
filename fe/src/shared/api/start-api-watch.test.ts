import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { apiBase, NORMAL_MS, startApiWatch } from "@/shared/api/api-base";

// 요청이 없는 화면(완료된 회의·목록)도 재시작을 알아채도록 타이머로 계속 보고, 창으로 돌아오면
// 기다리지 않고 바로 확인한다(stable-ui-origin 스펙 §6). 리스너는 떼는 길이 없어 파일을 따로 둔다.
const fetchMock = vi.fn(async () => ({
  status: 200,
  json: async () => ({ base: "http://127.0.0.1:4001", instance: "i1" }),
}));
let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
});
afterEach(() => {
  apiBase.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("감시를 켜면 주기적으로 확인하고, focus·다시 보일 때는 바로 확인한다", async () => {
  startApiWatch();
  expect(fetchMock).toHaveBeenCalledTimes(0);

  await vi.advanceTimersByTimeAsync(NORMAL_MS);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetchMock).toHaveBeenCalledTimes(3);

  await vi.advanceTimersByTimeAsync(NORMAL_MS);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
