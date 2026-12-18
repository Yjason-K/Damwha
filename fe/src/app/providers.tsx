import { Suspense, lazy, useEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { router } from "@/app/router";
import { installDemoTour } from "@/features/demo/api/demo-tour-interceptor";
import { readTourState } from "@/features/demo/model/tour-state";
import { connectDesktopBridge } from "@/features/meeting/lib/desktop-bridge";
import { simulationView } from "@/features/demo/model/upload-simulation";
import { apiClient } from "@/shared/api/client";
import { onApiBaseChange } from "@/shared/api/api-base";
import { ReconnectBanner } from "@/shared/ui/reconnect-banner";
import { createQueryClient } from "@/shared/api/query-client";
import { env } from "@/shared/config/env";
import { Toaster } from "@/shared/ui/toaster";

// 데모 빌드에서만 청크가 로드된다 — 개발/셀프호스팅 번들에는 안 들어간다.
const DemoNoticeDialog = lazy(() =>
  import("@/features/demo/ui/demo-notice-dialog").then((m) => ({
    default: m.DemoNoticeDialog,
  })),
);

// 데모 투어의 응답 가공(`docs/superpowers/specs/2026-09-04-demo-guided-tour-design.md` §2.7). 회의 id가 없으면(§5) 투어는 업로드 단계 없이 돈다.
if (env.demoTour) {
  installDemoTour(apiClient, {
    tourMeetingId: env.demoTour.meetingId,
    isUploaded: () => readTourState().uploaded,
    view: simulationView,
  });
}

export function AppProviders() {
  const [queryClient] = useState(createQueryClient);

  // 데스크톱 다리가 라우터·쿼리 캐시를 쓰게 꽂는다. 라우터는 lib가 아니라 여기서 넘긴다.
  useEffect(() => {
    connectDesktopBridge({
      navigate: (path) => void router.navigate(path),
      invalidateMeetings: () =>
        void queryClient.invalidateQueries({ queryKey: ["meetings"] }),
    });
  }, [queryClient]);

  // 데스크톱: API가 재시작해 base·instance가 바뀌면 화면 전체를 새 API로 다시 받는다(이슈 122).
  useEffect(
    () =>
      env.desktopApi
        ? onApiBaseChange(() => void queryClient.invalidateQueries())
        : undefined,
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
      {env.desktopApi ? <ReconnectBanner /> : null}
      {env.demoMode ? (
        <Suspense fallback={null}>
          <DemoNoticeDialog />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  );
}
