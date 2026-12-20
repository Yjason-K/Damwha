import { afterEach, expect, test } from "vitest";

import { dueDay } from "./due-day";

const now = new Date(2026, 3, 1, 15, 30); // 2026-04-01 오후 — 시각은 결과에 영향이 없다

test("오늘은 D-Day이고 급하다", () => {
  expect(dueDay("2026-04-01", now)).toEqual({ label: "D-Day", urgent: true });
});

test("남은 날은 D-n, 지난 날은 D+n이고 지난 날만 급하다", () => {
  expect(dueDay("2026-04-02", now)).toEqual({
    label: "D-1 (4월 2일)",
    urgent: false,
  });
  expect(dueDay("2026-03-28", now)).toEqual({
    label: "D+4 (3월 28일)",
    urgent: true,
  });
});

test("형식이 잘못된 문자열은 null", () => {
  expect(dueDay("", now)).toBeNull();
  expect(dueDay("2026-04", now)).toBeNull();
  expect(dueDay("내일", now)).toBeNull();
});

test("달력에 없는 날은 JS Date가 넘겨 계산한다(현재 동작 고정)", () => {
  // 2026-02-30 → 3월 2일로 넘어간다. 라벨은 입력 그대로의 월·일을 쓴다.
  expect(dueDay("2026-02-30", new Date(2026, 1, 27))).toEqual({
    label: "D-3 (2월 30일)",
    urgent: false,
  });
});

const savedTz = process.env.TZ;
afterEach(() => {
  // 없던 값에 undefined를 대입하면 문자열 "undefined"가 된다
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

test("서머타임 경계를 넘어도 날짜 차이로 센다(23·25시간 하루)", () => {
  process.env.TZ = "America/New_York"; // 2026-03-08 시작, 2026-11-01 끝
  // 런타임이 TZ 변경을 반영해야 이 테스트가 서머타임을 실제로 지난다
  const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
  expect(hours(new Date(2026, 2, 7), new Date(2026, 2, 9))).toBe(47);
  expect(hours(new Date(2026, 9, 31), new Date(2026, 10, 2))).toBe(49);
  expect(dueDay("2026-03-09", new Date(2026, 2, 7))?.label).toBe(
    "D-2 (3월 9일)",
  );
  expect(dueDay("2026-11-02", new Date(2026, 9, 31))?.label).toBe(
    "D-2 (11월 2일)",
  );
});
