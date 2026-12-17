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

test("⌥U는 파일 선택 창을 연다", () => {
  const click = setup();
  optionU();
  expect(click).toHaveBeenCalledTimes(1);
});

test("입력 중이면 ⌥U를 가로채지 않는다", () => {
  const click = setup();
  const input = document.createElement("input");
  document.body.appendChild(input);
  optionU(input);
  expect(click).not.toHaveBeenCalled();
});

test("모달이 열려 있으면 ⌥U를 가로채지 않는다", () => {
  const click = setup();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("data-state", "open");
  document.body.appendChild(dialog);
  optionU();
  expect(click).not.toHaveBeenCalled();
});
