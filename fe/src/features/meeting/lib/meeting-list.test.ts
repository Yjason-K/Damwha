import { expect, test } from "vitest";

import { DEFAULT_PAGE_SIZE, readListParams } from "./meeting-list";

test("모르는 쿼리 값은 기본값(전체·최신순·1페이지·10개)으로 본다", () => {
  const params = new URLSearchParams("tab=archived&sort=alpha&page=-2&size=25");
  expect(readListParams(params)).toEqual({
    tab: "all",
    sort: "newest",
    page: 1,
    size: 10,
  });
  expect(DEFAULT_PAGE_SIZE).toBe(10);
  expect(readListParams(new URLSearchParams("page=abc")).page).toBe(1);
});

test("아는 값은 그대로 읽는다", () => {
  const params = new URLSearchParams("tab=fav&sort=longest&page=3&size=30");
  expect(readListParams(params)).toEqual({
    tab: "fav",
    sort: "longest",
    page: 3,
    size: 30,
  });
});
