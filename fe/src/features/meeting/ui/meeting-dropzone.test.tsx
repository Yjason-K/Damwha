import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { MeetingDropzone } from "./meeting-dropzone";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function setup() {
  const click = vi
    .spyOn(HTMLInputElement.prototype, "click")
    .mockImplementation(() => {});
  render(<MeetingDropzone compact onFile={() => {}} onRecord={() => {}} />);
  return click;
}

const optionU = (target: Element | Window = window) =>
  fireEvent.keyDown(target, { code: "KeyU", altKey: true });

test("⌥U는 드롭존의 파일 입력으로 선택 창을 연다", () => {
  const click = setup();
  expect(optionU()).toBe(false); // preventDefault
  expect(click).toHaveBeenCalledTimes(1);
  const input = click.mock.contexts[0] as HTMLInputElement;
  expect(input.type).toBe("file");
  expect(input.isConnected).toBe(true);
});

test("입력 중이면 ⌥U를 가로채지 않는다", () => {
  const click = setup();
  const editable = document.createElement("div");
  editable.contentEditable = "true";
  // jsdom은 isContentEditable을 구현하지 않는다
  Object.defineProperty(editable, "isContentEditable", { value: true });
  for (const el of [
    document.createElement("input"),
    document.createElement("textarea"),
    document.createElement("select"),
    editable,
  ]) {
    document.body.appendChild(el);
    expect(optionU(el), el.tagName).toBe(true); // 이벤트를 입력란에 남긴다
  }
  expect(click).not.toHaveBeenCalled();
});

test("모달이 열려 있으면 ⌥U를 가로채지 않는다", () => {
  const click = setup();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("data-state", "open");
  document.body.appendChild(dialog);
  expect(optionU()).toBe(true);
  expect(click).not.toHaveBeenCalled();
});
