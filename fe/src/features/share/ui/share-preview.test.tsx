import { cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import "@damwha/share-view/styles.css";
import type { Meeting } from "@/features/meeting/model/types";
import { apiClient } from "@/shared/api/client";
import { ShareDialog } from "./share-dialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// 뷰어 스타일은 시스템 설정으로 밝기를 정한다. 앱에서는 앱 토큰이 그 색을 모두 덮어야 앱 테마를 따른다(이슈 312).
test("미리보기의 색은 모두 앱 토큰에서 온다", async () => {
  vi.spyOn(apiClient, "post").mockResolvedValue({
    data: {
      payload: {
        v: 1,
        created_at: "2026-10-09T00:00:00.000Z",
        ui_language: "ko",
        meeting: {
          title: "주간 회의",
          recorded_at: "2026-10-08T01:00:00.000Z",
          duration_ms: 60000,
        },
        speakers: [],
      },
      expires_at_estimate: "2026-10-16T00:00:00.000Z",
    },
  } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ShareDialog
        meeting={
          { id: "mtg_1", title: "주간 회의", summaryStatus: "done" } as Meeting
        }
        current={null}
        open
        onOpenChange={() => {}}
      />
    </QueryClientProvider>,
  );
  const root = await vi.waitFor(() => {
    const el = document.querySelector(".sv-root");
    if (!el) throw new Error("미리보기가 아직 없다");
    return el;
  });
  const roles = new Set(
    [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .flatMap((rule) => rule.cssText.match(/--sv-[\w-]+(?=\s*:)/g) ?? []),
  );
  expect(roles.size).toBeGreaterThan(0);
  const style = getComputedStyle(root);
  for (const role of roles) {
    expect(style.getPropertyValue(role).trim(), role).toMatch(/^var\(--/);
  }
});
