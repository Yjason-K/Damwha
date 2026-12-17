import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { SpeakerTimeline } from "@/shared/ui/speaker-timeline";
import { SpeakerTrack } from "@/shared/ui/speaker-track";

/**
 * 드래그 seek 테스트 — 오버레이 레인 셀(data-slot="timeline-scrub")의 rect를
 * 목킹해 fraction 계산을 고정한다(left 0, width 100px → clientX == %).
 * jsdom에 PointerEvent가 없을 수 있어 MouseEvent 폴백으로 디스패치한다
 * (React는 이벤트 type 문자열로 핸들러를 매칭하므로 동작 동일).
 */

afterEach(cleanup);

const TRACKS = [
  { spk: 1, name: "김영재", segments: [{ start: 0, end: 0.5 }] },
  { spk: 2, name: "화자 2", segments: [{ start: 0.5, end: 1 }] },
];

function firePointer(el: Element, type: string, clientX: number) {
  const Ctor =
    (window as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
  fireEvent(el, new Ctor(type, { bubbles: true, clientX }));
}

function setup() {
  const onSeek = vi.fn();
  const onScrub = vi.fn();
  const { container } = render(
    <SpeakerTimeline
      tracks={TRACKS}
      playhead={0.1}
      onSeek={onSeek}
      onScrub={onScrub}
    />,
  );
  const cell = container.querySelector('[data-slot="timeline-scrub"]')!;
  // jsdom은 pointer capture를 버전에 따라 미구현/엄격 검증하므로 스텁으로 고정.
  Object.assign(cell, { setPointerCapture: vi.fn() });
  vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 100,
    bottom: 16,
    width: 100,
    height: 16,
    toJSON: () => ({}),
  } as DOMRect);
  const pin = () =>
    container.querySelector('[data-slot="timeline-pin"]') as HTMLElement;
  return { container, cell, pin, onSeek, onScrub };
}

test("pointerdown은 미리보기만 갱신하고 seek하지 않는다", () => {
  const { cell, pin, onSeek, onScrub } = setup();
  firePointer(cell, "pointerdown", 25);
  expect(onScrub).toHaveBeenLastCalledWith(0.25);
  expect(onSeek).not.toHaveBeenCalled();
  expect(pin().style.left).toBe("25%");
});

test("드래그 중 pointermove가 미리보기를 따라간다", () => {
  const { cell, pin, onScrub } = setup();
  firePointer(cell, "pointerdown", 25);
  firePointer(cell, "pointermove", 50);
  expect(onScrub).toHaveBeenLastCalledWith(0.5);
  expect(pin().style.left).toBe("50%");
});

test("드래그 아닐 때 pointermove는 아무 일도 하지 않는다", () => {
  const { cell, onSeek, onScrub } = setup();
  firePointer(cell, "pointermove", 50);
  expect(onScrub).not.toHaveBeenCalled();
  expect(onSeek).not.toHaveBeenCalled();
});

test("pointerup에 onSeek 1회, 미리보기 해제 후 핀은 playhead로 복귀한다", () => {
  const { cell, pin, onSeek, onScrub } = setup();
  firePointer(cell, "pointerdown", 25);
  firePointer(cell, "pointermove", 50);
  firePointer(cell, "pointerup", 50);
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek).toHaveBeenCalledWith(0.5);
  expect(onScrub).toHaveBeenLastCalledWith(null);
  expect(pin().style.left).toBe("10%");
});

test("pointercancel은 seek 없이 미리보기만 해제한다", () => {
  const { cell, onSeek, onScrub } = setup();
  firePointer(cell, "pointerdown", 25);
  firePointer(cell, "pointercancel", 25);
  expect(onSeek).not.toHaveBeenCalled();
  expect(onScrub).toHaveBeenLastCalledWith(null);
});

test("이동 없는 down+up(클릭)도 1회 seek — 호환 click이 이어져도 중복 없다", () => {
  const { cell, onSeek } = setup();
  firePointer(cell, "pointerdown", 30);
  firePointer(cell, "pointerup", 30);
  fireEvent.click(cell, { clientX: 30 });
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek).toHaveBeenCalledWith(0.3);
});

test("범위 밖으로 끌면 0..1로 클램프된다", () => {
  const { cell, onSeek } = setup();
  firePointer(cell, "pointerdown", 50);
  firePointer(cell, "pointerup", 250);
  expect(onSeek).toHaveBeenCalledWith(1);
});

test("오버레이가 있어도 화자 재생 버튼은 클릭 가능하다", () => {
  const onPlaySpeaker = vi.fn();
  const { container, getByRole } = render(
    <SpeakerTimeline
      tracks={TRACKS}
      playhead={0.1}
      onSeek={vi.fn()}
      onPlaySpeaker={onPlaySpeaker}
    />,
  );
  // jsdom은 히트 테스트를 하지 않으므로 pointer-events 분리를 클래스로 고정:
  // 오버레이 컨테이너는 none, 레인 셀만 auto — 빈 라벨/duration 셀이
  // 아래 재생 버튼의 포인터를 가로채지 않는다.
  const cell = container.querySelector('[data-slot="timeline-scrub"]')!;
  expect(cell.classList.contains("pointer-events-auto")).toBe(true);
  expect(cell.parentElement!.classList.contains("pointer-events-none")).toBe(
    true,
  );
  fireEvent.click(getByRole("button", { name: "김영재 구간 재생" }));
  expect(onPlaySpeaker).toHaveBeenCalledTimes(1);
});

test("onSeek이 없으면 오버레이를 렌더하지 않는다", () => {
  const { container } = render(
    <SpeakerTimeline tracks={TRACKS} playhead={0.1} />,
  );
  expect(container.querySelector('[data-slot="timeline-scrub"]')).toBeNull();
});

test("0 지점을 누르면 핀이 0%로 가고, 이어 끌면 따라가고, 놓으면 seek한다", () => {
  const { cell, pin, onSeek, onScrub } = setup();
  firePointer(cell, "pointerdown", 0);
  expect(onScrub).toHaveBeenLastCalledWith(0);
  expect(pin().style.left).toBe("0%");
  firePointer(cell, "pointermove", 40);
  expect(pin().style.left).toBe("40%");
  firePointer(cell, "pointerup", 40);
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek).toHaveBeenLastCalledWith(0.4);
});

test("0 지점에서 눌렀다 그대로 놓아도 0으로 seek하고 미리보기를 거둔다", () => {
  const { cell, onSeek, onScrub } = setup();
  firePointer(cell, "pointerdown", 0);
  firePointer(cell, "pointerup", 0);
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek).toHaveBeenLastCalledWith(0);
  expect(onScrub).toHaveBeenLastCalledWith(null);
});

test("접으면 화자 레인을 한 줄로 합치고 구간마다 화자 색을 칠한다", () => {
  // 화자 번호가 표시 순서와 다르다 — 색은 순서가 아니라 화자를 따라간다
  const { container, queryByText, getByText } = render(
    <SpeakerTimeline
      tracks={[
        { spk: 3, name: "김영재", segments: [{ start: 0, end: 0.5 }] },
        { spk: 1, name: "화자 1", segments: [{ start: 0.5, end: 1 }] },
      ]}
      collapsed
    />,
  );
  expect(getByText("화자 2명")).toBeInTheDocument();
  expect(queryByText("김영재")).toBeNull();
  const merged = container.querySelector('[data-slot="timeline-merged"]')!;
  const bars = [...merged.querySelectorAll<HTMLElement>("[style]")];
  expect(bars.map((b) => b.style.background)).toEqual([
    "var(--spk-3-solid)",
    "var(--spk-1-solid)",
  ]);
});

/**
 * 레인 각각과 두 오버레이(seek·재생 헤드)의 격자 열을 요소별로 꺼낸다. 열 간격이 다르면 열이
 * 같아도 레인이 어긋나므로 `gap-3`이 빠진 요소는 열 뒤에 `!gap`을 붙여 드러낸다.
 */
function gridsOf(container: HTMLElement) {
  const cols = (el: Element | null | undefined) => {
    const h = el as HTMLElement | null | undefined;
    if (!h) return "MISSING";
    return (
      h.style.gridTemplateColumns +
      (h.classList.contains("gap-3") ? "" : " !gap")
    );
  };
  const root = container.firstElementChild!;
  return {
    lanes: [...root.firstElementChild!.children].map(cols),
    merged: cols(container.querySelector('[data-slot="timeline-merged"]')),
    scrub: cols(
      container.querySelector('[data-slot="timeline-scrub"]')?.parentElement,
    ),
    pin: cols(
      container.querySelector('[data-slot="timeline-pin"]')?.parentElement
        ?.parentElement,
    ),
  };
}

test("한 트랙이라도 길이가 있으면 오버레이는 길이 열을 두고, 레인은 자기 길이로 정한다(이슈 240)", () => {
  const { container } = render(
    <SpeakerTimeline
      tracks={[
        { ...TRACKS[0], duration: "1:00" },
        { ...TRACKS[1], duration: undefined },
      ]}
      playhead={0.1}
      onSeek={() => {}}
      labelWidth={96}
    />,
  );
  // 길이 없는 레인만 2열이라 오버레이(3열)와 레인 열이 어긋난다 — 지금 동작 그대로 고정
  expect(gridsOf(container)).toEqual({
    lanes: ["96px 1fr 44px", "96px 1fr"],
    merged: "MISSING",
    scrub: "96px 1fr 44px",
    pin: "96px 1fr 44px",
  });
});

test("길이가 없는 트랙만 있으면 길이 열이 없다", () => {
  const { container } = render(
    <SpeakerTimeline tracks={TRACKS} playhead={0.1} onSeek={() => {}} />,
  );
  expect(gridsOf(container)).toEqual({
    lanes: TRACKS.map(() => "112px 1fr"),
    merged: "MISSING",
    scrub: "112px 1fr",
    pin: "112px 1fr",
  });
});

test("접힌 타임라인의 합친 레인도 오버레이와 같은 격자를 쓴다", () => {
  const { container } = render(
    <SpeakerTimeline
      tracks={[{ ...TRACKS[0], duration: "1:00" }, TRACKS[1]]}
      playhead={0.1}
      onSeek={() => {}}
      collapsed
    />,
  );
  const g = gridsOf(container);
  expect([g.merged, g.scrub, g.pin]).toEqual([
    "112px 1fr 44px",
    "112px 1fr 44px",
    "112px 1fr 44px",
  ]);
});

test("SpeakerTrack은 자기 길이로 열을 정한다", () => {
  const a = render(<SpeakerTrack speaker={1} name="a" duration="1:00" />);
  expect(
    (a.container.firstElementChild as HTMLElement).style.gridTemplateColumns,
  ).toBe("112px 1fr 44px");
  const b = render(<SpeakerTrack speaker={1} name="b" />);
  expect(
    (b.container.firstElementChild as HTMLElement).style.gridTemplateColumns,
  ).toBe("112px 1fr");
});
