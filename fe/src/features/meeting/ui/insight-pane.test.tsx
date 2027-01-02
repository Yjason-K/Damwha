import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InsightPane } from "./insight-pane";
import type { LensEntry, LensKind, Meeting } from "../model/types";

// vitest는 globals 없이 돌므로 RTL 자동 cleanup이 걸리지 않는다 — 명시 등록.
afterEach(cleanup);

function meeting(over: Partial<Meeting> = {}): Meeting {
  return {
    id: "mtg_1",
    title: "기획 회의",
    date: "2026-08-11",
    dur: "10:00",
    timeRange: "10:00–10:10",
    files: [],
    tags: [],
    tagSuggestions: [],
    folderId: null,
    attendees: [1],
    unverified: [],
    fav: false,
    tracks: [],
    utterances: [],
    topics: [],
    segments: [],
    summaryStatus: "done",
    summaryError: null,
    error: null,
    captureError: null,
    status: "done",
    recordedAtIso: "2026-08-11T10:00:00.000Z",
    audioUrl: "",
    totalSeconds: 600,
    speakers: {
      1: { id: "spk_1", name: "김영재", role: "PM", spk: 1, tint: 1 },
    },
    clusters: [],
    ...over,
  };
}

const NO_LENSES: Partial<Record<LensKind, LensEntry[]>> = {};

function renderPane(
  props: Partial<React.ComponentProps<typeof InsightPane>> = {},
) {
  const merged = {
    meeting: meeting(),
    lenses: NO_LENSES,
    tab: "summary",
    onTab: vi.fn(),
    done: {},
    onToggle: vi.fn(),
    onOpenLens: vi.fn(),
    onDismiss: vi.fn(),
    onJumpSegment: vi.fn(),
    onRegenerateSummary: vi.fn(),
    summaryModel: undefined,
    onSummaryModelChange: vi.fn(),
    regenerating: false,
    // 기본은 "이 버전에서 추출을 이미 돌렸고 끝났다" — 대부분의 케이스가
    // 렌즈 실행 안내와 무관하므로 그 블록이 끼어들지 않게 한다.
    lensExtractionStatus: "done" as const,
    lensExtractionError: null,
    onExtractLenses: vi.fn(),
    extracting: false,
    onCancelSummary: vi.fn(),
    onCancelLenses: vi.fn(),
    onRenameSpeaker: vi.fn(),
    onReassignSpeaker: vi.fn(),
    ...props,
  };
  render(<InsightPane {...merged} />);
  return merged;
}

describe("InsightPane", () => {
  it("탭은 요약·메모 두 개다 — 파일 탭은 전사 헤더 메타로 옮겼다", () => {
    renderPane();
    expect(screen.getByRole("tab", { name: "요약" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "참석자" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /파일/ })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "메모" })).toBeInTheDocument();
  });

  it("참석자를 누르면 이름 바꾸기와 다른 화자로 바꾸기를 고를 수 있다", () => {
    const props = renderPane();
    const open = () =>
      fireEvent.keyDown(
        screen.getByRole("button", { name: "김영재 화자 고치기" }),
        { key: "Enter" },
      );
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "이름 바꾸기" }));
    expect(props.onRenameSpeaker).toHaveBeenCalledWith("spk_1");
    open();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "다른 화자로 바꾸기" }),
    );
    expect(props.onReassignSpeaker).toHaveBeenCalledWith("spk_1");
  });

  it("등록되지 않은 참석자에는 고치기 메뉴가 없다 — 화자 확인 배너가 맡는다", () => {
    renderPane({
      meeting: meeting({
        speakers: {
          1: { id: null, name: "화자 1", role: "", spk: 1, tint: 1 },
        },
      }),
    });
    expect(screen.getByText("화자 1")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /화자 고치기/ }),
    ).not.toBeInTheDocument();
  });

  it("요약 탭은 단락별 요약을 맨 위에, 주요 주제와 참석자를 그 아래에 둔다", () => {
    renderPane({
      meeting: meeting({
        topics: ["예약 관리"],
        segments: [
          {
            id: "seg_1",
            t: "00:00",
            title: "킥오프",
            bullets: ["범위를 정했다"],
            startUtteranceId: "utt_1",
          },
        ],
      }),
    });
    const [summary, topics, people] = [
      "단락별 요약",
      "주요 주제",
      "참석자",
    ].map((t) => screen.getByText(t));
    const before = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(before(summary, topics)).toBe(true);
    expect(before(topics, people)).toBe(true);
  });

  it("주요 주제를 불릿 목록으로 보여준다", () => {
    renderPane({
      meeting: meeting({ topics: ["파이프라인 실행 순서", "예약 관리"] }),
    });
    expect(screen.getByText("파이프라인 실행 순서")).toBeInTheDocument();
    expect(screen.getByText("예약 관리")).toBeInTheDocument();
  });

  it("약속도 회의 안에서 보여주고, 항목을 누르면 근거 발언으로 점프한다", () => {
    const entry = (id: string, text: string, ev: string): LensEntry => ({
      id,
      text,
      source: "ai",
      ev,
      done: false,
    });
    const { onJumpSegment, onOpenLens } = renderPane({
      lenses: {
        decision: [entry("d1", "베타는 다음 주에 연다", "u_7")],
        promise: [entry("p1", "금요일까지 초안을 보낸다", "u_9")],
      },
    });
    expect(screen.getByText("결정")).toBeInTheDocument();
    expect(screen.getByText("약속")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "금요일까지 초안을 보낸다" }),
    );
    expect(onJumpSegment).toHaveBeenCalledWith("u_9");
    fireEvent.click(screen.getAllByRole("button", { name: "모두 보기" })[1]);
    expect(onOpenLens).toHaveBeenCalledWith("promise");
  });

  it("결정에 말한 사람·확신도를 보여 주고 '결정 아님'으로 한 번에 치운다", () => {
    const { onDismiss } = renderPane({
      lenses: {
        decision: [
          {
            id: "d1",
            text: "말이 많으면 손해인가",
            source: "ai",
            ev: "u_3",
            speaker: 1,
            confidence: "medium",
            done: false,
          },
        ],
      },
    });
    expect(screen.getByText("김영재의 발언")).toBeInTheDocument();
    expect(screen.getByText("확신 보통")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "결정 아님: 말이 많으면 손해인가" }),
    );
    expect(onDismiss).toHaveBeenCalledWith("d1");
  });

  it("결과가 없는 결정 블록은 렌더하지 않는다", () => {
    renderPane();
    expect(screen.queryByText("결정")).not.toBeInTheDocument();
  });

  it("렌즈가 있으면 할 일과 결정 블록을 채운다", () => {
    renderPane({
      lenses: {
        action: [
          {
            id: "l1",
            text: "실행 로그 작성",
            source: "ai",
            ev: "utt_1",
            done: false,
          },
        ],
        decision: [
          {
            id: "l2",
            text: "v2로 한정",
            source: "ai",
            ev: "utt_2",
            done: false,
          },
        ],
      },
    });
    expect(screen.getByText("실행 로그 작성")).toBeInTheDocument();
    expect(screen.getByText("v2로 한정")).toBeInTheDocument();
  });

  it("단락은 접힌 채로 시작하고 행을 누르면 불릿이 펼쳐진다", () => {
    renderPane({
      meeting: meeting({
        segments: [
          {
            id: "utt_1",
            startUtteranceId: "utt_1",
            t: "01:07",
            title: "티켓 등록 수정",
            bullets: ["공유를 해드릴 것임"],
          },
        ],
      }),
    });
    expect(screen.queryByText("공유를 해드릴 것임")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /티켓 등록 수정/ }));
    expect(screen.getByText("공유를 해드릴 것임")).toBeInTheDocument();
  });

  it("단락의 시각을 누르면 펼치지 않고 점프한다", () => {
    const props = renderPane({
      meeting: meeting({
        segments: [
          {
            id: "utt_1",
            startUtteranceId: "utt_1",
            t: "01:07",
            title: "티켓 등록 수정",
            bullets: ["공유를 해드릴 것임"],
          },
        ],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "01:07로 이동" }));
    expect(props.onJumpSegment).toHaveBeenCalledWith("utt_1");
    expect(screen.queryByText("공유를 해드릴 것임")).not.toBeInTheDocument();
  });

  it("요약 생성 중이면 진행 상태를 알린다", () => {
    renderPane({
      meeting: meeting({ summaryStatus: "running", topics: [], segments: [] }),
    });
    const status = screen.getByRole("status");
    expect(
      within(status).getByText("요약을 만들고 있어요"),
    ).toBeInTheDocument();
  });

  it("요약 생성 중이면 취소할 수 있다", () => {
    const props = renderPane({
      meeting: meeting({ summaryStatus: "running", topics: [], segments: [] }),
    });
    fireEvent.click(
      within(screen.getByRole("status")).getByRole("button", { name: "취소" }),
    );
    expect(props.onCancelSummary).toHaveBeenCalled();
  });

  it("요청 응답 전(regenerating)에는 취소 버튼이 없다 — 아직 잡이 없어 409다", () => {
    renderPane({
      meeting: meeting({ summaryStatus: "done", topics: [], segments: [] }),
      regenerating: true,
    });
    expect(
      within(screen.getByRole("status")).queryByRole("button", {
        name: "취소",
      }),
    ).not.toBeInTheDocument();
  });

  it("요약을 취소했으면 실패가 아니라 취소 문구를 보여준다", () => {
    renderPane({
      meeting: meeting({
        summaryStatus: "failed",
        summaryError: { code: "cancelled", message: "cancelled by operator" },
      }),
    });
    expect(screen.getByRole("alert")).toHaveTextContent("요약을 취소했어요");
    expect(
      screen.getByRole("button", { name: "요약 다시 만들기" }),
    ).toBeInTheDocument();
  });

  it("요약이 실패하면 재생성 버튼을 누를 수 있다", () => {
    const props = renderPane({ meeting: meeting({ summaryStatus: "failed" }) });
    fireEvent.click(screen.getByRole("button", { name: "요약 다시 만들기" }));
    expect(props.onRegenerateSummary).toHaveBeenCalled();
  });

  it("요약 실패 사유가 있으면 함께 보여준다", () => {
    // 상태 엔드포인트가 flat string이던 시절엔 실을 자리가 없던 값이다
    renderPane({
      meeting: meeting({
        summaryStatus: "failed",
        summaryError: { code: "llm_request_failed", message: "timed out" },
      }),
    });
    expect(screen.getByText("timed out")).toBeInTheDocument();
  });

  it("사유 없는 요약 실패는 실패 문구만 보여준다", () => {
    renderPane({ meeting: meeting({ summaryStatus: "failed" }) });
    expect(screen.getByText("요약을 만들지 못했어요.")).toBeInTheDocument();
  });

  it("요약이 한 번도 없던 회의는 만들기 버튼을 준다", () => {
    const props = renderPane({ meeting: meeting({ summaryStatus: null }) });
    fireEvent.click(screen.getByRole("button", { name: "요약 만들기" }));
    expect(props.onRegenerateSummary).toHaveBeenCalled();
  });

  it("회의 처리가 끝나지 않았으면 요약 만들기 버튼 대신 안내만 보여준다", () => {
    renderPane({
      meeting: meeting({ status: "processing", summaryStatus: null }),
    });
    expect(
      screen.getByText("대화 처리가 끝나야 요약을 만들 수 있어요."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "요약 만들기" }),
    ).not.toBeInTheDocument();
  });

  it("회의 처리가 끝나지 않았으면 이전에 실패한 요약이 있어도 다시 만들기 버튼을 주지 않는다", () => {
    renderPane({
      meeting: meeting({ status: "uploaded", summaryStatus: "failed" }),
    });
    expect(
      screen.queryByRole("button", { name: "요약 다시 만들기" }),
    ).not.toBeInTheDocument();
  });

  it("추출을 미뤄둔 회의(status null)는 지금 찾기 버튼을 준다", () => {
    const props = renderPane({ lensExtractionStatus: null });
    expect(
      screen.getByText("아직 할 일과 결정을 찾지 않았어요."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "지금 찾기" }));
    expect(props.onExtractLenses).toHaveBeenCalled();
  });

  it("추출이 실패하면 다시 찾기 버튼을 준다", () => {
    const props = renderPane({ lensExtractionStatus: "failed" });
    fireEvent.click(screen.getByRole("button", { name: "다시 찾기" }));
    expect(props.onExtractLenses).toHaveBeenCalled();
  });

  it.each([
    ["llm_invalid_response", /답을 끝까지 만들지 못했어요/],
    ["llm_request_failed", /제대로 응답하지 않았어요/],
    ["llm_server_start_failed", /AI 모델을 시작하지 못했어요/],
    ["model_download_failed", /인터넷 연결을 확인/],
    ["DISK_FULL", /디스크 공간이 부족해요/],
    ["oom", /메모리가 부족/],
    ["worker_crashed", /메모리가 부족/],
    ["app_restarted", /작업이 중단됐어요/],
    ["stale_worker", /작업이 중단됐어요/],
  ])("추출이 %s로 실패하면 이유와 다시 찾기를 준다", (code, hint) => {
    renderPane({
      lensExtractionStatus: "failed",
      lensExtractionError: { code, message: "raw server text" },
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("할 일과 결정을 찾지 못했어요.");
    expect(alert).toHaveTextContent(hint);
    expect(alert).not.toHaveTextContent("raw server text");
    expect(
      within(alert).getByRole("button", { name: "다시 찾기" }),
    ).toBeInTheDocument();
  });

  it("발화가 입력 한도를 넘으면 녹음을 나누라고 하고, 소용없는 다시 찾기는 주지 않는다", () => {
    renderPane({
      lensExtractionStatus: "failed",
      lensExtractionError: { code: "llm_context_exceeded", message: "raw" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /녹음을 나눠 새로 올려 주세요/,
    );
    expect(
      screen.queryByRole("button", { name: "다시 찾기" }),
    ).not.toBeInTheDocument();
  });

  it("추출을 취소했으면 실패가 아니라 취소로 보여준다", () => {
    renderPane({
      lensExtractionStatus: "failed",
      lensExtractionError: {
        code: "cancelled",
        message: "cancelled by operator",
      },
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("할 일과 결정 찾기를 취소했어요.");
    expect(alert).not.toHaveTextContent("찾지 못했어요");
    expect(alert).not.toHaveTextContent("cancelled by operator");
    expect(
      within(alert).getByRole("button", { name: "다시 찾기" }),
    ).toBeInTheDocument();
  });

  it.each([null, { code: "uncategorized", message: "Traceback: secret" }])(
    "원인을 모르는 추출 실패는 실패 문구와 다시 찾기만 준다 (%j)",
    (lensExtractionError) => {
      renderPane({ lensExtractionStatus: "failed", lensExtractionError });
      expect(screen.getByRole("alert")).toHaveTextContent(
        /^할 일과 결정을 찾지 못했어요\.다시 찾기$/,
      );
    },
  );

  it("추출이 도는 동안에는 버튼 대신 진행 상태만 보여준다", () => {
    renderPane({ lensExtractionStatus: "queued" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "할 일과 결정을 찾고 있어요",
    );
    expect(
      screen.queryByRole("button", { name: "지금 찾기" }),
    ).not.toBeInTheDocument();
  });

  it("추출이 도는 동안 취소할 수 있다", () => {
    const props = renderPane({ lensExtractionStatus: "running" });
    fireEvent.click(
      within(screen.getByRole("status")).getByRole("button", { name: "취소" }),
    );
    expect(props.onCancelLenses).toHaveBeenCalled();
  });

  it("눌러서 요청이 날아가는 동안에도 진행 상태로 바뀐다 (응답 전 중복 클릭 방지)", () => {
    renderPane({ lensExtractionStatus: null, extracting: true });
    expect(screen.getByRole("status")).toHaveTextContent(
      "할 일과 결정을 찾고 있어요",
    );
    // 잡이 아직 없어 취소는 409다 — 서버 상태가 queued/running일 때만 취소를 준다.
    expect(
      within(screen.getByRole("status")).queryByRole("button", {
        name: "취소",
      }),
    ).toBeNull();
  });

  it("실패한 추출을 다시 거는 동안(응답 전)에도 취소는 없다", () => {
    renderPane({ lensExtractionStatus: "failed", extracting: true });
    expect(screen.getByRole("status")).toHaveTextContent(
      "할 일과 결정을 찾고 있어요",
    );
    expect(
      within(screen.getByRole("status")).queryByRole("button", {
        name: "취소",
      }),
    ).toBeNull();
  });

  it("추출이 끝난 회의는 0건이어도 렌즈 안내를 띄우지 않는다", () => {
    renderPane({ lensExtractionStatus: "done" });
    expect(
      screen.queryByText("아직 할 일과 결정을 찾지 않았어요."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "지금 찾기" }),
    ).not.toBeInTheDocument();
  });

  it("회의 처리가 끝나지 않았으면 렌즈 실행 버튼도 주지 않는다", () => {
    renderPane({
      meeting: meeting({ status: "processing" }),
      lensExtractionStatus: null,
    });
    expect(
      screen.queryByRole("button", { name: "지금 찾기" }),
    ).not.toBeInTheDocument();
  });

  it("할 일 체크박스는 서버 완료 상태로 시작하고, 누르면 반대 값으로 토글을 요청한다", () => {
    const props = renderPane({
      lenses: {
        action: [
          {
            id: "l1",
            text: "실행 로그 작성",
            source: "ai",
            ev: "utt_1",
            done: false,
          },
        ],
      },
    });
    const checkbox = screen.getByRole("checkbox", {
      name: "완료: 실행 로그 작성",
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(props.onToggle).toHaveBeenCalledWith("l1", true);
  });

  it("완료된 할 일은 체크된 채로 시작하고, 누르면 열림으로 되돌리도록 요청한다", () => {
    const props = renderPane({
      lenses: {
        action: [
          {
            id: "l1",
            text: "실행 로그 작성",
            source: "ai",
            ev: "utt_1",
            done: true,
          },
        ],
      },
    });
    const checkbox = screen.getByRole("checkbox", {
      name: "완료: 실행 로그 작성",
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(props.onToggle).toHaveBeenCalledWith("l1", false);
  });

  it("요약 탭에서 모델을 고르면 콜백이 불린다", async () => {
    const onSummaryModelChange = vi.fn();
    renderPane({
      tab: "summary",
      summaryModel: "mlx-community/Qwen3.5-9B-8bit",
      onSummaryModelChange,
    });
    // Radix Select는 jsdom에서 pointer 이벤트를 못 받아 mousedown으로 열리지
    // 않는다. 트리거에 포커스 후 ArrowDown(키보드)으로 열고 옵션을 클릭한다.
    const trigger = screen.getByLabelText("요약 모델");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /27B/ }));
    expect(onSummaryModelChange).toHaveBeenCalledWith(
      "mlx-community/Qwen3.5-27B-8bit",
    );
  });

  it("요약 생성 중에는 할 일 블록이 그대로 남는다", () => {
    renderPane({
      meeting: meeting({ summaryStatus: "running" }),
      lenses: {
        action: [
          {
            id: "l1",
            text: "실행 로그 작성",
            source: "ai",
            ev: "utt_1",
            done: false,
          },
        ],
      },
    });
    expect(screen.getByText("실행 로그 작성")).toBeInTheDocument();
  });
});
