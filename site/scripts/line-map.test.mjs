import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONVERSATIONS, FIRST_STOP, clock } from "../src/data/line-map";
import { offset, route } from "../src/lib/route";
import { hangulIn } from "./subset-font.mjs";

const stops = CONVERSATIONS.flatMap((c) => c.utterances.filter((u) => u.stop));

describe("노선도 데이터", () => {
  it.each(stops.map((u) => [u.id]))("%s의 음성 파일이 있다", (id) => {
    expect(existsSync(new URL(`../public/media/line-map/${id}.m4a`, import.meta.url))).toBe(true);
  });
  it("발화는 시간순이고 역마다 이전·다음 발화가 있다", () => {
    for (const c of CONVERSATIONS) {
      c.utterances.forEach((u, i) => i && expect(u.start).toBeGreaterThanOrEqual(c.utterances[i - 1].end));
      expect(c.utterances.at(0).stop ?? c.utterances.at(-1).stop).toBeUndefined();
    }
  });
  it("처음 서 있는 역은 영상이 도착하는 05:05다", () => {
    expect(clock(stops.find((u) => u.id === FIRST_STOP).start)).toBe("05:05");
  });
});

describe("노선 기하", () => {
  it("평행 이동한 노선은 직선과 45도 구간에서 같은 간격을 지킨다", () => {
    const [a, b, c] = offset([[0, 0], [100, 0], [200, -100]], 10);
    expect(a).toEqual([0, 10]);
    expect(Math.abs((c[0] - b[0]) + (c[1] - b[1]))).toBeLessThan(1e-9);
    expect(b[1]).toBeCloseTo(10);
  });
  it("모서리 반지름은 짧은 구간의 절반을 넘지 않는다", () => {
    expect(route([[0, 0], [10, 0], [10, 100]], 34)).toBe("M0 0L5 0Q10 0 10 5L10 100");
  });
});

it("서브셋 글자는 문구의 한글을 중복 없이 모은다", () => {
  expect(hangulIn(["담화 Damwha", "화자"])).toBe("담자화");
});
