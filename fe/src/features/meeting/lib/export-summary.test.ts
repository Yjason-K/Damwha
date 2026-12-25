import { expect, test } from "vitest";

import { buildSummaryExport, type SummarySource } from "./export-summary";

const SOURCE: SummarySource = {
  title: "주간 회의",
  timeRange: "2026-08-27 (목) 10:00 – 10:30",
  attendees: [1, 2],
  speakers: {
    1: { id: "spk_1", name: "김영재", role: "", spk: 1, tint: 1 },
    2: { id: "spk_2", name: "홍길동", role: "", spk: 2, tint: 2 },
  },
  topics: ["출시 일정"],
  segments: [
    {
      id: "seg_1",
      startUtteranceId: "u1",
      t: "00:12",
      title: "일정 확인",
      bullets: ["5월에 출시한다.", "초안을 먼저 공유한다."],
    },
  ],
};

const entry = {
  source: "ai" as const,
  ev: "u1",
  done: false,
};

test("요약, 주제, 렌즈, 메모를 Markdown 한 장으로 쓴다", () => {
  expect(
    buildSummaryExport(SOURCE, {
      lenses: {
        action: [
          {
            ...entry,
            id: "l1",
            text: "초안 공유",
            who: 2,
            due: "2026-09-01",
          },
          { ...entry, id: "l2", text: "회의실 예약", done: true },
        ],
        decision: [{ ...entry, id: "l3", text: "출시는 5월" }],
        promise: [],
      },
      note: "다음에 예산 확인\n",
    }),
  ).toBe(`# 주간 회의

2026-08-27 (목) 10:00 – 10:30
참석자: 김영재, 홍길동

## 요약

### 00:12 일정 확인

- 5월에 출시한다.
- 초안을 먼저 공유한다.

## 주요 주제

- 출시 일정

## 할 일

- [ ] 초안 공유 (담당: 홍길동, 기한: 2026-09-01)
- [x] 회의실 예약

## 결정

- 출시는 5월

## 메모

다음에 예산 확인
`);
});

test("없는 부분은 제목도 쓰지 않는다", () => {
  expect(
    buildSummaryExport(
      { ...SOURCE, attendees: [], topics: [], segments: [] },
      { lenses: {}, note: "  " },
    ),
  ).toBe("# 주간 회의\n\n2026-08-27 (목) 10:00 – 10:30\n");
});
