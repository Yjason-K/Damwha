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

import { apiClient } from "@/shared/api/client";
import { NewMeetingDialog } from "./new-meeting-dialog";

/**
 * 새 회의 모달이 워커 준비 힌트(#327, `api/worker-preparation.ts`)를 언제 보내고 거두는가.
 * 보내는 순서와 상한은 그 모듈의 테스트가 맡고, 여기는 모달의 수명과의 배선만 본다.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const PATH = "/system/worker-preparation";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Hint = { action: string; token: string };

function stubApi() {
  vi.spyOn(apiClient, "get").mockResolvedValue({ data: {} } as never);
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ data: {} } as never);
  const hints = () =>
    post.mock.calls
      .filter(([url]) => url === PATH)
      .map(([, body]) => body as Hint);
  return { post, hints };
}

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function selectSource(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

test("열린 모달만 힌트를 보내고, 탭을 바꾸거나 닫으면 같은 토큰으로 거둔다", async () => {
  const { post, hints } = stubApi();
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>열기</button>
        {/* 사이드바와 회의 목록이 모달을 하나씩 마운트해 둔다 — 열리지 않은 쪽은 조용해야 한다. */}
        <NewMeetingDialog
          open={false}
          onOpenChange={() => {}}
          onCreated={() => {}}
        />
        <NewMeetingDialog
          open={open}
          onOpenChange={setOpen}
          onCreated={() => {}}
        />
      </>
    );
  }
  renderWithClient(<Harness />);
  expect(post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "열기" }));
  await waitFor(() => expect(hints()).toHaveLength(1));
  const [upload] = hints();
  expect(upload).toStrictEqual({
    action: "upload",
    token: expect.stringMatching(UUID),
  });

  selectSource("실시간 녹음");
  await waitFor(() => expect(hints()).toHaveLength(3));
  const [, cancelUpload, live] = hints();
  expect(cancelUpload).toStrictEqual({ action: "cancel", token: upload.token });
  expect(live).toStrictEqual({
    action: "live",
    token: expect.stringMatching(UUID),
  });
  expect(live.token).not.toBe(upload.token);

  fireEvent.click(screen.getByRole("button", { name: "취소" }));
  await waitFor(() => expect(hints()).toHaveLength(4));
  expect(hints()[3]).toStrictEqual({ action: "cancel", token: live.token });
});

test("열린 채 언마운트되면 보낸 힌트를 거둔다", async () => {
  const { hints } = stubApi();
  const { unmount } = renderWithClient(
    <NewMeetingDialog open onOpenChange={() => {}} onCreated={() => {}} />,
  );
  await waitFor(() => expect(hints()).toHaveLength(1));

  unmount();
  await waitFor(() => expect(hints()).toHaveLength(2));
  expect(hints()[1]).toStrictEqual({
    action: "cancel",
    token: hints()[0].token,
  });
});

// 회의 목록의 "녹음" 버튼은 저장된 탭(파일)과 다른 탭으로 모달을 연다. 열리는 순간의 탭 전환을
// 소스 변경으로 세면 upload 힌트를 보냈다가 곧바로 거두게 된다.
test("다른 탭을 골라 열어도 그 탭의 힌트 하나만 보낸다", async () => {
  const { hints } = stubApi();
  function Harness() {
    const [source, setSource] = useState<"live" | null>(null);
    return (
      <>
        <button onClick={() => setSource("live")}>녹음으로 열기</button>
        <NewMeetingDialog
          open={source !== null}
          onOpenChange={() => setSource(null)}
          onCreated={() => {}}
          initialSource={source ?? undefined}
        />
      </>
    );
  }
  renderWithClient(<Harness />);

  fireEvent.click(screen.getByRole("button", { name: "녹음으로 열기" }));
  await waitFor(() => expect(hints()).toHaveLength(1));
  expect(hints().map((h) => h.action)).toEqual(["live"]);
});
