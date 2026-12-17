import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { Markdown } from "./markdown";

afterEach(cleanup);

test("단일 줄바꿈을 공백으로 접지 않고 <br>로 살린다", () => {
  const { container } = render(<Markdown body={"첫 줄\n둘째 줄\n셋째 줄"} />);
  const p = container.querySelector("p");
  expect(p?.querySelectorAll("br")).toHaveLength(2);
});

test("http(s)만 링크로 만들고 새 탭으로 연다 — 다른 스킴과 상대 경로는 글자만 남긴다", () => {
  const { container } = render(
    <Markdown
      body={
        "[a](https://example.com) [b](http://example.com) [c](mailto:x@y.z) [d](/meetings/1) [e](javascript:alert(1))"
      }
    />,
  );
  const links = [...container.querySelectorAll("a")];
  expect(links.map((a) => a.getAttribute("href"))).toEqual([
    "https://example.com",
    "http://example.com",
  ]);
  for (const a of links) {
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
  }
  // 링크가 아닌 것도 글자는 남는다(마크업 모양은 묻지 않는다)
  for (const label of ["c", "d", "e"])
    expect(screen.getByText(label, { exact: true })).not.toHaveAttribute(
      "href",
    );
});
