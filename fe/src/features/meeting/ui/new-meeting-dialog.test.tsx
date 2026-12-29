import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient, ApiError } from "@/shared/api/client";
import { Toaster } from "@/shared/ui/toaster";
import { makeWireMeeting } from "../api/wire-fixtures";
import { NewMeetingDialog } from "./new-meeting-dialog";

// 워커 준비 힌트(#327)는 new-meeting-dialog.preparation.test.tsx가 본다. 여기서는 꺼 두어
// 아래의 POST 횟수·순서 단언이 업로드 요청만 세게 한다.
vi.mock("../api/worker-preparation", () => ({
  announceWorkerPreparation: () => () => {},
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const WIRE_MEETING = makeWireMeeting({
  title: null,
  original_filename: "a.m4a",
  status: "uploaded",
  current_job_id: "job_1",
  processing_version: 0,
  created_at: new Date().toISOString(),
});

/** 파일 하나 고른 상태의 다이얼로그를 띄우고 post 스파이를 돌려준다. */
function renderWithFile(onOpenChange: (open: boolean) => void = () => {}) {
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ data: WIRE_MEETING } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NewMeetingDialog open onOpenChange={onOpenChange} onCreated={() => {}} />
    </QueryClientProvider>,
  );
  const fileInput = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(fileInput, {
    target: { files: [new File(["a"], "a.m4a", { type: "audio/mp4" })] },
  });
  return post;
}

test("오디오가 아닌 파일을 고르면 올리기 전에 알리고 받지 않는다 (#297)", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />
      <Toaster />
    </QueryClientProvider>,
  );
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["a"], "notes.txt", { type: "text/plain" })] },
  });
  expect(
    await screen.findByText("오디오 파일만 올릴 수 있어요"),
  ).toBeInTheDocument();
  expect(screen.getByText("선택된 파일이 없어요")).toBeInTheDocument();
});

test("회의 기록 방식은 모달용 choice 탭으로 표시한다", () => {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />
    </QueryClientProvider>,
  );

  expect(
    screen.getByRole("tablist", { name: "회의 기록 방식" }),
  ).toHaveAttribute("data-variant", "choice");
});

test("오버라이드 프리셋 선택 시 multipart에 processing JSON이 실린다", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: {
      preset: "standard",
      preset_revision: null,
      language: "ko",
      whisper_model: "large-v3-turbo",
      summary_model: "mlx-community/Qwen3.5-9B-8bit",
      devices: { diarization: "gpu", stt: "gpu" },
    },
  } as never);
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ data: WIRE_MEETING } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />
    </QueryClientProvider>,
  );

  const fileInput = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(fileInput, {
    target: { files: [new File(["a"], "a.m4a", { type: "audio/mp4" })] },
  });

  fireEvent.click(
    screen.getByRole("button", { name: /이번 작업만 다른 설정/ }),
  );
  // Radix Select는 jsdom에서 pointer 이벤트를 못 받아 mousedown으로 열리지
  // 않는다. 트리거에 포커스 후 ArrowDown(키보드)으로 열고 옵션을 클릭한다.
  const presetTrigger = screen.getByLabelText("이번 작업 프리셋");
  presetTrigger.focus();
  fireEvent.keyDown(presetTrigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: /가볍게/ }));

  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const form = post.mock.calls[0][1] as FormData;
  expect(form.get("processing")).toBe(JSON.stringify({ preset: "light" }));
});

test("화자 수를 입력하면 multipart에 speakers JSON이 실린다", async () => {
  const post = renderWithFile();
  fireEvent.change(screen.getByLabelText("최소 화자 수"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("최대 화자 수"), {
    target: { value: "4" },
  });
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const form = post.mock.calls[0][1] as FormData;
  expect(form.get("speakers")).toBe(JSON.stringify({ min: 2, max: 4 }));
});

test("화자 수 범위가 뒤집히면 업로드 버튼이 막힌다", () => {
  renderWithFile();
  fireEvent.change(screen.getByLabelText("최소 화자 수"), {
    target: { value: "5" },
  });
  fireEvent.change(screen.getByLabelText("최대 화자 수"), {
    target: { value: "2" },
  });
  expect(
    (screen.getByRole("button", { name: "업로드 시작" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

test("후속 처리는 기본이 자동 실행 — defer 필드가 실리지 않는다", async () => {
  const post = renderWithFile();
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const form = post.mock.calls[0][1] as FormData;
  expect(form.get("defer_lens")).toBeNull();
  expect(form.get("defer_summary")).toBeNull();
});

test("나중에 실행을 고르면 해당 후속만 defer로 실린다", async () => {
  const post = renderWithFile();
  fireEvent.click(screen.getByRole("radio", { name: "요약 나중에 실행" }));
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const form = post.mock.calls[0][1] as FormData;
  expect(form.get("defer_summary")).toBe("true");
  expect(form.get("defer_lens")).toBeNull();
});

test("녹음 일시를 비웠을 때 어떻게 되는지 알려준다", () => {
  renderWithFile();
  expect(
    screen.getByText("비우면 업로드 시각으로 기록됩니다."),
  ).toBeInTheDocument();
});

function selectSource(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

test("탭을 오가도 파일과 공통 설정을 보존하고 선택만으로 요청하지 않는다", async () => {
  const post = renderWithFile();
  fireEvent.change(screen.getByLabelText("제목 (선택)"), {
    target: { value: "기획 회의" },
  });
  fireEvent.change(screen.getByLabelText("최소 화자 수"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "요약 나중에 실행" }));
  selectSource("실시간 녹음");
  expect(screen.getByLabelText("제목 (선택)")).toHaveValue("기획 회의");
  expect(screen.getByLabelText("최소 화자 수")).toHaveValue(2);
  expect(screen.getByRole("radio", { name: "요약 나중에 실행" })).toBeChecked();
  expect(screen.queryByText("녹음 일시 (선택)")).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  selectSource("오디오 파일");
  expect(screen.getByText(/a.m4a/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  const form = post.mock.calls[0][1] as FormData;
  expect(form.get("title")).toBe("기획 회의");
  expect(form.get("audio")).toBeInstanceOf(File);
  expect(form.get("defer_summary")).toBe("true");
});

test("새로 마운트해도 마지막 탭을 기억한다", () => {
  renderWithFile();
  selectSource("실시간 녹음");
  cleanup();
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("tab", { name: "실시간 녹음" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByLabelText("제목 (선택)")).toHaveValue("");
});

test("요청 중에는 탭 전환과 닫기를 막아 중복 실행을 방지한다", async () => {
  const onOpenChange = vi.fn();
  const post = renderWithFile(onOpenChange);
  post.mockImplementation(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() =>
    expect(screen.getByRole("tab", { name: "실시간 녹음" })).toBeDisabled(),
  );
  expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "업로드 시작" })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onOpenChange).not.toHaveBeenCalled();
});

test("같은 모달을 닫고 다시 열면 입력은 비우고 선택한 탭은 유지한다", async () => {
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button onClick={() => setOpen(true)}>다시 열기</button>
        <NewMeetingDialog
          open={open}
          onOpenChange={setOpen}
          onCreated={() => {}}
        />
      </>
    );
  }
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <Harness />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("제목 (선택)"), {
    target: { value: "초안" },
  });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["a"], "a.m4a", { type: "audio/mp4" })] },
  });
  await pickLanguage("영어");
  selectSource("실시간 녹음");
  fireEvent.click(screen.getByRole("button", { name: "취소" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "다시 열기" }));
  expect(screen.getByRole("tab", { name: "실시간 녹음" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByLabelText("제목 (선택)")).toHaveValue("");
  expect(screen.getByLabelText("전사 언어")).not.toHaveTextContent("영어");
  selectSource("오디오 파일");
  expect(screen.getByText("선택된 파일이 없어요")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "업로드 시작" })).toBeDisabled();
});

test("업로드가 507(디스크 부족)로 실패하면 사유가 토스트에 뜬다 — client.ts의 diskFullMessage가 화면까지 닿는지 확인", async () => {
  const diskFullError = new ApiError(
    507,
    "디스크 공간이 부족해요 — 남은 용량 1.2 GB. 다른 파일을 정리해 공간을 만든 뒤 다시 올려 주세요.",
    "DISK_FULL",
  );
  vi.spyOn(apiClient, "post").mockRejectedValue(diskFullError);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Toaster />
      <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />
    </QueryClientProvider>,
  );
  const fileInput = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(fileInput, {
    target: { files: [new File(["a"], "a.m4a", { type: "audio/mp4" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));

  expect(
    await screen.findByText(
      "디스크 공간이 부족해요 — 남은 용량 1.2 GB. 다른 파일을 정리해 공간을 만든 뒤 다시 올려 주세요.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("업로드 실패")).toBeInTheDocument();
});

const FOLDERS = [
  { id: "fld_1", name: "기본 폴더", is_default: true, created_at: "" },
  { id: "fld_2", name: "기획팀", is_default: false, created_at: "" },
  { id: "fld_3", name: "고객사", is_default: false, created_at: "" },
];

function renderWithFolders(defaultFolderId?: string) {
  vi.spyOn(apiClient, "get").mockImplementation(async (url: string) =>
    url === "/folders" ? ({ data: FOLDERS } as never) : ({ data: {} } as never),
  );
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ data: WIRE_MEETING } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NewMeetingDialog
        open
        onOpenChange={() => {}}
        onCreated={() => {}}
        defaultFolderId={defaultFolderId}
      />
    </QueryClientProvider>,
  );
  const fileInput = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(fileInput, {
    target: { files: [new File(["a"], "a.m4a", { type: "audio/mp4" })] },
  });
  return post;
}

test("폴더 선택의 초기값은 좌측에서 보던 폴더이고, 업로드에 folder_id로 실린다", async () => {
  const post = renderWithFolders("fld_2");
  expect(await screen.findByLabelText("폴더")).toHaveTextContent("기획팀");

  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect((post.mock.calls[0][1] as FormData).get("folder_id")).toBe("fld_2");
});

test("보던 폴더가 없으면 기본 폴더로 시작하고, 고른 폴더가 실린다", async () => {
  const post = renderWithFolders();
  const trigger = await screen.findByLabelText("폴더");
  expect(trigger).toHaveTextContent("기본 폴더");

  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "고객사" }));

  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect((post.mock.calls[0][1] as FormData).get("folder_id")).toBe("fld_3");
});

test("폴더 목록을 못 받으면 선택을 숨기고 folder_id를 보내지 않는다", async () => {
  vi.spyOn(apiClient, "get").mockRejectedValue(new ApiError(500, "boom"));
  const post = renderWithFile();
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(screen.queryByLabelText("폴더")).not.toBeInTheDocument();
  expect((post.mock.calls[0][1] as FormData).has("folder_id")).toBe(false);
});

async function pick(label: string, option: string | RegExp) {
  const trigger = screen.getByLabelText(label);
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

const pickLanguage = (name: string) => pick("전사 언어", name);

/** 전역 설정(한국어)이 도착한 업로드 폼. */
async function renderWithSettings() {
  vi.spyOn(apiClient, "get").mockImplementation(async (url: string) =>
    url === "/folders"
      ? ({ data: FOLDERS } as never)
      : ({
          data: {
            preset: "standard",
            preset_revision: null,
            language: "ko",
            whisper_model: "large-v3-turbo",
            summary_model: "mlx-community/Qwen3.5-9B-8bit",
            devices: { diarization: "gpu", stt: "gpu" },
          },
        } as never),
  );
  const post = renderWithFile();
  await waitFor(() =>
    expect(screen.getByLabelText("전사 언어")).toHaveTextContent("한국어"),
  );
  return post;
}

async function submittedProcessing(post: { mock: { calls: unknown[][] } }) {
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(post.mock.calls).toHaveLength(1));
  return (post.mock.calls[0][1] as FormData).get("processing");
}

test("전사 언어를 건드리지 않으면 processing이 실리지 않는다", async () => {
  const post = await renderWithSettings();
  expect(await submittedProcessing(post)).toBeNull();
});

test("고른 전사 언어는 프리셋 오버라이드와 함께 실린다", async () => {
  const post = await renderWithSettings();
  await pickLanguage("영어");
  fireEvent.click(
    screen.getByRole("button", { name: /이번 작업만 다른 설정/ }),
  );
  await pick("이번 작업 프리셋", /가볍게/);
  expect(await submittedProcessing(post)).toBe(
    JSON.stringify({ preset: "light", language: "en" }),
  );
});

test("이번 작업만 다른 설정을 접어도 고른 전사 언어는 남는다", async () => {
  const post = await renderWithSettings();
  await pickLanguage("영어");
  const toggle = screen.getByRole("button", { name: /이번 작업만 다른 설정/ });
  fireEvent.click(toggle);
  await pick("이번 작업 프리셋", /가볍게/);
  fireEvent.click(toggle);
  expect(await submittedProcessing(post)).toBe(
    JSON.stringify({ language: "en" }),
  );
});
