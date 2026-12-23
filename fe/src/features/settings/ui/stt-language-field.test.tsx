import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";
import type { SttLanguage } from "../api/types";
import { SttLanguageField } from "./stt-language-field";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 전역 설정이 도착한 필드를 띄우고, 부모가 받은 값을 기록하는 스파이를 돌려준다. */
async function setup(saved: string, savedLabel: string) {
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: { language: saved },
  } as never);
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = React.useState<SttLanguage | undefined>();
    return (
      <SttLanguageField
        value={value}
        onChange={(v) => {
          onChange(v);
          setValue(v);
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Host />
    </QueryClientProvider>,
  );
  await screen.findByText(savedLabel);
  return onChange;
}

// Radix Select는 jsdom에서 pointer로 열리지 않아 키보드로 연다.
async function pick(name: string) {
  const trigger = screen.getByLabelText("전사 언어");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

test("전역 설정의 언어로 시작하고, 다른 언어를 고르면 그 값을 올려보낸다", async () => {
  const onChange = await setup("ko", "한국어");
  await pick("영어");
  expect(onChange).toHaveBeenLastCalledWith("en");
  expect(screen.getByLabelText("전사 언어")).toHaveTextContent("영어");
});

test("전역과 같은 언어로 되돌리면 오버라이드가 없어진다", async () => {
  const onChange = await setup("ko", "한국어");
  await pick("영어");
  await pick("한국어");
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

test("카탈로그에 없는 저장값도 보여 주고, 다시 골라도 서버로 보내지 않는다", async () => {
  const onChange = await setup("fr", "fr — 목록에 없는 값");
  await pick("영어");
  await pick("fr — 목록에 없는 값");
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});
