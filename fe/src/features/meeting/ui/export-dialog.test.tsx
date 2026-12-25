import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";

import type { Meeting } from "../model/types";
import { ExportDialog, type ExportMeeting } from "./export-dialog";

const MEETING: ExportMeeting = {
  id: "mtg_1",
  title: "주간 회의",
  date: "2026-08-27",
  timeRange: "2026-08-27 (목) 10:00 – 10:30",
  attendees: [1, 2],
  topics: ["출시 일정"],
  segments: [],
  speakers: {
    1: { id: "spk_1", name: "김영재", role: "", spk: 1, tint: 1 },
    2: { id: "spk_2", name: "홍길동", role: "", spk: 2, tint: 2 },
  } as Meeting["speakers"],
  utterances: [
    {
      id: "u1",
      spk: 1,
      t: "00:12",
      text: "안녕하세요",
      status: "ok",
      sources: [
        { id: "u1", startMs: 12_000, endMs: 14_000, text: "안녕하세요" },
      ],
    },
    {
      id: "u2",
      spk: 2,
      t: "00:20",
      text: "시작하죠",
      status: "ok",
      sources: [{ id: "u2", startMs: 20_000, endMs: 22_000, text: "시작하죠" }],
    },
  ],
};

let blobs: Blob[];
let anchors: HTMLAnchorElement[];
let revoked: string[];

beforeEach(() => {
  blobs = [];
  anchors = [];
  revoked = [];
  // jsdom에는 objectURL이 없다 — 환경 보충이지 동작 대역이 아니다.
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: (b: Blob) => {
      blobs.push(b);
      return `blob:${blobs.length}`;
    },
    revokeObjectURL: (u: string) => revoked.push(u),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    anchors.push(this);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HEADER = "주간 회의\n2026-08-27 (목) 10:00 – 10:30\n\n";

function setup(meeting: ExportMeeting = MEETING, lensesFail = false) {
  const onOpenChange = vi.fn();
  vi.spyOn(apiClient, "get").mockImplementation(((url: string) => {
    if (url.endsWith("/note"))
      return Promise.resolve({
        data: { note: { body_md: "예산 확인", updated_at: "" } },
      });
    if (lensesFail) return Promise.reject(new Error("network down"));
    return Promise.resolve({
      data: {
        items: [
          {
            id: "lens_1",
            kind: "decision",
            text: "출시는 5월",
            source: "ai",
            assignee_speaker_id: null,
            due_at: null,
            completion_status: "open",
            confidence: "high",
            evidence: [],
          },
        ],
        extraction_status: "done",
      },
    });
  }) as typeof apiClient.get);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ExportDialog open onOpenChange={onOpenChange} meeting={meeting} />
    </QueryClientProvider>,
  );
  return onOpenChange;
}

const body = () => blobs[blobs.length - 1].text();

test("기본값은 txt + 시간·화자 모두 포함이다", async () => {
  setup();
  expect(screen.getByRole("radio", { name: "TXT" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "시간 기록 포함" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "화자 이름 포함" })).toBeChecked();

  fireEvent.click(screen.getByRole("button", { name: "내보내기" }));

  expect(await body()).toBe(
    `${HEADER}[00:12] 김영재: 안녕하세요\n\n[00:20] 홍길동: 시작하죠\n`,
  );
  expect(anchors[0].download).toBe("주간 회의_2026-08-27.txt");
});

test("시간 토글을 끄면 시각 표기 없이 내보낸다", async () => {
  setup();
  fireEvent.click(screen.getByRole("switch", { name: "시간 기록 포함" }));
  fireEvent.click(screen.getByRole("button", { name: "내보내기" }));

  expect(await body()).toBe(
    `${HEADER}김영재: 안녕하세요\n\n홍길동: 시작하죠\n`,
  );
});

test("srt를 고르면 시간 토글이 사라지고 자막 규격으로 내보낸다", async () => {
  setup();
  fireEvent.click(screen.getByRole("radio", { name: "SRT" }));

  expect(screen.queryByRole("switch", { name: "시간 기록 포함" })).toBeNull();
  expect(screen.getByRole("switch", { name: "화자 이름 포함" })).toBeChecked();

  fireEvent.click(screen.getByRole("button", { name: "내보내기" }));

  expect(await body()).toBe(
    "1\n00:00:12,000 --> 00:00:14,000\n김영재: 안녕하세요\n\n" +
      "2\n00:00:20,000 --> 00:00:22,000\n홍길동: 시작하죠\n",
  );
  expect(anchors[0].download).toBe("주간 회의_2026-08-27.srt");
});

test("화자 토글은 형식을 바꿔도 유지된다", async () => {
  setup();
  fireEvent.click(screen.getByRole("switch", { name: "화자 이름 포함" }));
  fireEvent.click(screen.getByRole("radio", { name: "SRT" }));
  fireEvent.click(screen.getByRole("button", { name: "내보내기" }));

  expect(await body()).toBe(
    "1\n00:00:12,000 --> 00:00:14,000\n안녕하세요\n\n" +
      "2\n00:00:20,000 --> 00:00:22,000\n시작하죠\n",
  );
});

test("내보낸 뒤 objectURL을 반납하고 다이얼로그를 닫는다", () => {
  const onOpenChange = setup();
  fireEvent.click(screen.getByRole("button", { name: "내보내기" }));

  expect(revoked).toEqual(["blob:1"]);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("발화가 없으면 내보내기 버튼이 비활성이다", () => {
  setup({ ...MEETING, utterances: [] });
  expect(screen.getByRole("button", { name: "내보내기" })).toBeDisabled();
});

test("요약을 고르면 결정까지 Markdown으로 저장하고, 메모는 켤 때만 넣는다", async () => {
  setup();
  fireEvent.click(screen.getByRole("radio", { name: "요약" }));
  const save = screen.getByRole("button", { name: "내보내기" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  expect(anchors[0].download).toBe("주간 회의_2026-08-27_요약.md");
  expect(await body()).toContain("## 결정\n\n- 출시는 5월");
  expect(await body()).not.toContain("예산 확인");

  fireEvent.click(screen.getByRole("switch", { name: "메모 포함" }));
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  expect(await body()).toContain("## 메모\n\n예산 확인");
});

test("복사는 파일과 같은 내용을 클립보드에 넣는다", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  setup();
  fireEvent.click(screen.getByRole("button", { name: "복사" }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      `${HEADER}[00:12] 김영재: 안녕하세요\n\n[00:20] 홍길동: 시작하죠\n`,
    ),
  );
  expect(anchors).toHaveLength(0);
});

test("할 일·결정을 못 읽으면 빠진 채로 내보내지 않는다", async () => {
  setup(MEETING, true);
  fireEvent.click(screen.getByRole("radio", { name: "요약" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "할 일·결정·약속 내용을 불러오지 못했어요",
  );
  expect(screen.getByRole("button", { name: "내보내기" })).toBeDisabled();

  fireEvent.click(screen.getByRole("switch", { name: "할 일·결정·약속 포함" }));
  expect(screen.getByRole("button", { name: "내보내기" })).toBeEnabled();
});
