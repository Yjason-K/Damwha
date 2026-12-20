import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import { Utterance } from "./utterance";

// vitest는 globals가 꺼져 있어 testing-library의 자동 cleanup이 걸리지 않는다.
afterEach(cleanup);

test("saved transcript utterance keeps only its marker visible until hover or selection", () => {
  const { container } = render(
    <Utterance time="01:13" speaker={1} name="민지" saved onJump={() => {}}>
      다음 주에 결정합니다.
    </Utterance>,
  );

  expect(screen.getByText("저장됨")).toBeVisible();
  expect(container.firstElementChild).toHaveAttribute("data-saved", "true");
  expect(
    screen.getByRole("button", { name: "저장 해제" }).parentElement,
  ).toHaveClass("opacity-0");
  expect(container.firstElementChild?.className).not.toContain(
    "bg-[var(--accent-1)]",
  );
});

test("to를 주면 발언 본문이 행 전체를 덮는 링크가 된다", () => {
  render(
    <MemoryRouter>
      <Utterance
        time="00:03"
        speaker={1}
        name="조승연"
        to="/meetings/mtg_2?u=utt_4"
        onJump={() => {}}
      >
        아기 아닙니까? 그죠
      </Utterance>
    </MemoryRouter>,
  );

  const link = screen.getByRole("link", { name: "아기 아닙니까? 그죠" });
  expect(link).toHaveAttribute("href", "/meetings/mtg_2?u=utt_4");
  // 행 전체를 덮는 오버레이 — 어디를 눌러도 원문으로 간다.
  expect(link.className).toContain("after:absolute");
});

test("to를 준 행에서는 회의에서 보기가 버튼이 아니라 힌트다", () => {
  render(
    <MemoryRouter>
      <Utterance
        time="00:03"
        speaker={1}
        name="조승연"
        to="/meetings/mtg_2?u=utt_4"
        onJump={() => {}}
        onSaveToggle={() => {}}
        saved
      >
        아기 아닙니까? 그죠
      </Utterance>
    </MemoryRouter>,
  );

  expect(
    screen.queryByRole("button", { name: "회의에서 보기" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "저장 해제" })).toBeInTheDocument();
});

test("savedBadge를 끄면 저장됨 배지 없이 저장 상태만 남는다", () => {
  render(
    <Utterance
      time="00:03"
      speaker={1}
      name="조승연"
      saved
      savedBadge={false}
      onSaveToggle={() => {}}
    >
      아기 아닙니까? 그죠
    </Utterance>,
  );

  expect(screen.queryByText("저장됨")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "저장 해제" })).toBeInTheDocument();
});

const BAR = "[box-shadow:inset_2px_0_0_var(--accent-solid)]";
const TINT = "bg-[var(--accent-1)]";

test("playing 블록은 좌측 accent bar와 aria-current를 가진다", () => {
  const { container } = render(
    <Utterance time="00:01" speaker={1} name="민지" playing>
      본문
    </Utterance>,
  );
  const root = container.firstElementChild!;
  expect(root.className).toContain(BAR);
  expect(root.className).not.toContain(TINT);
  expect(root).toHaveAttribute("aria-current", "true");
});

test("active(선택) 블록은 배경 틴트만 갖고 bar는 없다", () => {
  const { container } = render(
    <Utterance time="00:01" speaker={1} name="민지" active>
      본문
    </Utterance>,
  );
  const root = container.firstElementChild!;
  expect(root.className).toContain(TINT);
  expect(root.className).not.toContain(BAR);
  expect(root).not.toHaveAttribute("aria-current");
});

test("playing이면서 active면 bar와 틴트를 모두 가진다", () => {
  const { container } = render(
    <Utterance time="00:01" speaker={1} name="민지" active playing>
      본문
    </Utterance>,
  );
  const root = container.firstElementChild!;
  expect(root.className).toContain(TINT);
  expect(root.className).toContain(BAR);
});

test("onJump가 있으면 타임스탬프 버튼과 본문 클릭으로 그 시점으로 간다", () => {
  const onJump = vi.fn();
  render(
    <Utterance time="01:13" speaker={1} name="민지" onJump={onJump}>
      다음 주에 결정합니다.
    </Utterance>,
  );
  fireEvent.click(screen.getByRole("button", { name: "01:13로 이동" }));
  fireEvent.click(screen.getByText("다음 주에 결정합니다."));
  expect(onJump).toHaveBeenCalledTimes(2);
  expect(
    screen.getByRole("button", { name: "이 시점으로 이동" }),
  ).toBeInTheDocument();
});

test("본문을 드래그해 골랐으면 클릭해도 이동하지 않는다 — 복사하려던 것이다", () => {
  const onJump = vi.fn();
  render(
    <Utterance time="01:13" speaker={1} name="민지" onJump={onJump}>
      다음 주에 결정합니다.
    </Utterance>,
  );
  const text = screen.getByText("다음 주에 결정합니다.");
  const range = document.createRange();
  range.selectNodeContents(text);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.click(text);
  window.getSelection()!.removeAllRanges();
  expect(onJump).not.toHaveBeenCalled();
});

test("화자 필이나 여백을 눌러도 그 시점으로 간다 — 행 전체가 클릭 대상이다", () => {
  const onJump = vi.fn();
  const { container } = render(
    <Utterance time="00:36" speaker={1} name="민지" onJump={onJump}>
      다음 주에 결정합니다.
    </Utterance>,
  );
  fireEvent.click(screen.getByText("민지"));
  fireEvent.click(container.firstElementChild!);
  expect(onJump).toHaveBeenCalledTimes(2);
});

test("행 안의 버튼은 제 할 일만 한다 — 저장을 눌러도 이동하지 않는다", () => {
  const onJump = vi.fn();
  const onSaveToggle = vi.fn();
  render(
    <Utterance
      time="00:36"
      speaker={1}
      name="민지"
      onJump={onJump}
      onSaveToggle={onSaveToggle}
    >
      본문
    </Utterance>,
  );
  fireEvent.click(screen.getByRole("button", { name: "발언 저장" }));
  expect(onSaveToggle).toHaveBeenCalledTimes(1);
  expect(onJump).not.toHaveBeenCalled();
});

test("더블클릭(단어 선택)과 드래그는 이동으로 보지 않는다", () => {
  const onJump = vi.fn();
  render(
    <Utterance time="00:36" speaker={1} name="민지" onJump={onJump}>
      본문
    </Utterance>,
  );
  const text = screen.getByText("본문");
  fireEvent.click(text, { detail: 2 });
  fireEvent.pointerDown(text, { clientX: 10, clientY: 10 });
  fireEvent.click(text, { clientX: 80, clientY: 12, detail: 1 });
  expect(onJump).not.toHaveBeenCalled();
});

test("to를 준 행에서는 타임스탬프가 버튼이 아니다 — 행 전체가 이미 링크다", () => {
  render(
    <MemoryRouter>
      <Utterance
        time="00:03"
        speaker={1}
        name="조승연"
        to="/meetings/mtg_2?u=utt_4"
        onJump={() => {}}
      >
        아기 아닙니까? 그죠
      </Utterance>
    </MemoryRouter>,
  );
  expect(
    screen.queryByRole("button", { name: "00:03로 이동" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("회의에서 보기")).toBeInTheDocument();
});

test("active 발언은 액션 버튼을 hover 없이도 보인다", () => {
  render(
    <Utterance
      time="01:13"
      speaker={1}
      name="민지"
      active
      onJump={() => {}}
      onSaveToggle={() => {}}
    >
      다음 주에 결정합니다.
    </Utterance>,
  );

  expect(
    screen.getByRole("button", { name: "발언 저장" }).parentElement,
  ).toHaveClass("opacity-100");
});
