/**
 * 재생 실패를 한 번만, 현재 재생 시도에 대해서만 알린다 (이슈 100).
 *
 * - play() 거절은 그 시도가 아직 현재일 때만 센다. 일시정지·다시 재생·<audio> 리마운트
 *   (status가 key라 상태 전이마다 새로 붙는다) 뒤에 늦게 도착한 옛 시도의 거절은 버린다.
 * - AbortError는 일시정지나 엘리먼트 교체로 끊긴 정상 흐름이라 알리지 않는다.
 * - 미디어 오류는 재생을 요청했거나 재생 중일 때만 센다 — preload="metadata"의 불러오기
 *   실패(파일 없는 회의)는 회의를 열 때마다 토스트가 뜨지 않게 무시하고, 누르면 play()
 *   거절로 알려진다. play()가 이미 성공한 뒤 난 오류는 이쪽으로만 잡힌다.
 * - 같은 시도의 미디어 오류와 play() 거절은 하나로 친다.
 */
export function createPlaybackGuard(onFail: () => void) {
  let seq = 0;
  let current = 0; // 0 = 재생을 요청하지 않음

  const fail = (attempt: number) => {
    if (attempt === 0 || attempt !== current) return;
    current = 0;
    onFail();
  };

  return {
    /** 재생을 요청할 때 부르고, 돌려받은 번호를 그 play()의 거절에 넘긴다. */
    start(): number {
      current = ++seq;
      return current;
    },
    /** 일시정지·종료·엘리먼트 교체로 재생 요청이 끝났을 때. */
    stop() {
      current = 0;
    },
    rejected(attempt: number, error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      fail(attempt);
    },
    mediaError() {
      fail(current);
    },
  };
}
